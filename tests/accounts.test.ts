import assert from 'node:assert/strict';
import test from 'node:test';
import { handleApi } from '../lib/api.ts';
import type { Category, GameResponse } from '../lib/types.ts';
import { testDatabase } from './sqlite.ts';

const origin = 'https://deep-cut-baseball.condronkyle.workers.dev';
const issuedAccounts = new Map<string, string>();
const category: Category = {
  id: 'fixture', title: 'Fixture hits', description: 'Account ownership test',
  entries: Array.from({ length: 10 }, (_, i) => ({ playerId: String(i + 1), name: `Ballplayer ${i + 1}`, value: 10 - i, rank: i + 1 })),
  source: { label: 'Fixture', urls: [], asOf: '2026-12-29' },
  validation: { status: 'test', checkedPlayers: 0, notes: [] },
};

async function api<T>(db: D1Database, path: string, options: { body?: unknown; cookie?: string; token?: string; from?: string; expectedAccount?: string } = {}) {
  const { body, cookie, token, from, expectedAccount } = options;
  const headers = new Headers();
  if (body !== undefined) {
    headers.set('origin', from ?? origin);
    headers.set('content-type', 'application/json');
  }
  if (cookie) headers.set('cookie', cookie);
  if (token) headers.set('authorization', `Bearer ${token}`);
  const accountId = expectedAccount ?? (cookie && issuedAccounts.get(cookie));
  if (accountId) headers.set('x-deepcut-account', accountId);
  const response = await handleApi(new Request(origin + '/api' + path, {
    method: body === undefined ? 'GET' : 'POST', headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }), db, { categories: [category] });
  return { status: response.status, body: await response.json() as T, headers: response.headers };
}

async function signedIn(db: D1Database, name: string, seconds = 3600) {
  const user = crypto.randomUUID();
  const key = crypto.randomUUID();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hash = Buffer.from(digest).toString('hex');
  await db.prepare('INSERT INTO accounts (id, name) VALUES (?, ?)').bind(user, name).run();
  await db.prepare('INSERT INTO account_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)')
    .bind(hash, user, Math.floor(Date.now() / 1000) + seconds).run();
  const cookie = `__Host-deepcut-session=${key}`;
  issuedAccounts.set(cookie, user);
  return cookie;
}

test('account status stays optional and My Games requires a valid session', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const anon = await api(db, '/account');
  assert.equal(anon.status, 200);
  assert.deepEqual(anon.body, { account: null, emailSignIn: false, passwordSignIn: false });
  assert.equal((await api(db, '/account/games')).status, 401);
  const expired = await signedIn(db, 'Expired', -1);
  assert.equal((await api(db, '/account/games', { cookie: expired })).status, 401);
  const cookie = await signedIn(db, 'Host');
  const logout = await api(db, '/account/logout', { cookie, body: {} });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie') ?? '', /HttpOnly.*Secure.*SameSite=Lax.*Max-Age=0/i);
  assert.equal((await api(db, '/account/games', { cookie })).status, 401);
});

test('a passkey challenge requires the issuing browser and can only be used once', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const start = await api<{ options: { rpId: string; userVerification: string } }>(
    db, '/account/login/options', { body: {} },
  );
  assert.equal(start.status, 200);
  assert.equal(start.body.options.rpId, new URL(origin).hostname);
  assert.equal(start.body.options.userVerification, 'required');
  const cookie = start.headers.get('set-cookie')?.split(';')[0];
  assert(cookie);
  const body = { credential: { id: 'unregistered-credential' } };
  const missing = await api<{ code: string }>(db, '/account/login/verify', { body });
  assert.equal(missing.body.code, 'passkey_expired');
  const bad = await api<{ code: string }>(db, '/account/login/verify', { body, cookie });
  assert.equal(bad.body.code, 'invalid_passkey');
  const retry = await api<{ code: string }>(db, '/account/login/verify', { body, cookie });
  assert.equal(retry.body.code, 'passkey_expired');
});

test('adding a new passkey requires a recent passkey sign-in', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const oldSession = await signedIn(db, 'Host');
  const options = await api<{ code: string }>(db, '/account/register/options', { body: {}, cookie: oldSession });
  assert.equal(options.status, 403);
  assert.equal(options.body.code, 'passkey_sign_in_required');
});

test('a tab showing one account cannot act on a different account signed into its browser', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const visible = await signedIn(db, 'Visible');
  const actual = await signedIn(db, 'Actual', 30 * 24 * 60 * 60);
  const shown = await api<{ account: { id: string } }>(db, '/account', { cookie: visible });
  const created = await api<GameResponse>(db, '/games', { body: { name: 'Guest host', capacity: 2, categoryId: 'fixture' } });
  assert(created.body.token);
  assert(shown.body.account.id);
  const switched = { cookie: actual, expectedAccount: shown.body.account.id };
  for (const [path, body] of [
    ['/account/games', undefined],
    ['/account/claim', { seats: [{ gameId: created.body.game.id, token: created.body.token }] }],
    ['/account/register/options', {}],
    ['/account/logout', {}],
  ] as const) {
    const response = await api<{ code: string }>(db, path, { ...switched, body });
    assert.equal(response.status, 409);
    assert.equal(response.body.code, 'account_changed');
  }
  const signup = await api<{ code: string }>(db, '/account/register/options', { cookie: actual, body: { name: 'New account' } });
  assert.equal(signup.status, 409);
  assert.equal(signup.body.code, 'account_changed');
  assert.equal((await api<GameResponse>(db, '/games/' + created.body.game.id, { token: created.body.token })).body.you?.isHost, true);
});

test('accounts resume only their own seats without receiving or supplying a game token', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const host = await signedIn(db, 'Host');
  const guest = await signedIn(db, 'Guest');
  const created = await api<GameResponse>(db, '/games', { cookie: host, body: { name: 'Host', capacity: 2, categoryId: 'fixture' } });
  assert.equal(created.status, 201);
  const { id } = created.body.game;
  assert.equal(created.body.token, undefined);
  const path = '/games/' + id;
  const join = (requestId: string) => api<GameResponse>(db, path + '/join', { cookie: guest, body: { name: 'Guest', requestId } });
  const joined = await Promise.all([join(crypto.randomUUID()), join(crypto.randomUUID())]);
  assert(joined.every(result => result.status === 200 && result.body.you?.playerId === 'player-2' && result.body.token === undefined));
  const other = await signedIn(db, 'Other');
  assert.deepEqual((await api(db, '/account/games', { cookie: other })).body, { games: [], nextOffset: null });
  const history = await api<{ games: { id: string; title: string }[] }>(db, '/account/games', { cookie: host });
  assert.deepEqual(history.body.games.map(game => [game.id, game.title]), [[id, 'Fixture hits']]);
  assert.doesNotMatch(JSON.stringify(history.body), /token|answers|entries/);
  const freshDevice = await api<GameResponse>(db, path, { cookie: host });
  assert.equal(freshDevice.body.you?.isHost, true);
  assert.equal(freshDevice.body.game.answers, undefined);
  assert.equal((await api<GameResponse>(db, path, { cookie: other })).body.you, null);
  assert.equal((await api<GameResponse>(db, path)).body.you, null);
  const action = { type: 'start', expectedRevision: freshDevice.body.game.revision, requestId: crypto.randomUUID() };
  assert.equal((await api(db, path + '/actions', { body: action, cookie: other })).status, 401);
  assert.equal((await api(db, path + '/actions', { body: action, cookie: host, from: 'https://other.test' })).status, 403);
  assert.equal((await api(db, path + '/actions', { body: action, cookie: host })).status, 200);
});

test('claiming an old guest seat requires its actual token and only one account can claim it', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const created = await api<GameResponse>(db, '/games', { body: { name: 'Host', capacity: 2, categoryId: 'fixture' } });
  const { game, token } = created.body;
  assert(token);
  const path = '/games/' + game.id;
  const guest = await api<GameResponse>(db, path + '/join', { body: { name: 'Guest', requestId: crypto.randomUUID() } });
  assert(guest.body.token);
  const accounts = await Promise.all([signedIn(db, 'First'), signedIn(db, 'Second')]);
  const claim = (cookie: string, key: string) => api<{ saved: number }>(db, '/account/claim', { cookie, body: { seats: [{ gameId: game.id, token: key }] } });
  assert.deepEqual((await claim(accounts[0], crypto.randomUUID())).body, { saved: 0 });
  const attempts = await Promise.all(accounts.map(cookie => claim(cookie, token)));
  assert.deepEqual(attempts.map(x => x.body.saved).sort(), [0, 1]);
  const owner = accounts[attempts.findIndex(x => x.body.saved === 1)];
  assert.equal((await api<GameResponse>(db, path, { cookie: owner })).body.you?.isHost, true);
  assert.equal((await api<GameResponse>(db, path, { token })).body.you, null);
  assert.equal((await api<GameResponse>(db, path, { token: guest.body.token })).body.you?.playerId, 'player-2');
  assert.equal((await claim(owner, guest.body.token)).body.saved, 0);
});
