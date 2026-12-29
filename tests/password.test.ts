import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { handleApi } from '../lib/api.ts';
import { testDatabase } from './sqlite.ts';

const origin = 'https://deep-cut-baseball.condronkyle.workers.dev';
const password = '  personal dugout phrase  ';
const testHash = async (value: string, salt: string) => createHash('sha256').update(salt).update(value).digest('hex');

class Client {
  private cookie = '';
  private db: D1Database;
  private hashPassword?: typeof testHash;
  accountId?: string;

  constructor(db: D1Database, hashPassword?: typeof testHash) {
    this.db = db;
    this.hashPassword = hashPassword;
  }

  async call(path: string, body?: object, ip = '192.0.2.21') {
    const headers = new Headers({ 'cf-connecting-ip': ip });
    if (this.cookie) headers.set('Cookie', this.cookie);
    if (this.accountId) headers.set('X-DeepCut-Account', this.accountId);
    if (body) {
      headers.set('Origin', origin);
      headers.set('Content-Type', 'application/json');
    }
    const response = await handleApi(new Request(origin + '/api' + path, {
      method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body),
    }), this.db, { hashPassword: this.hashPassword });
    for (const header of response.headers.getSetCookie()) {
      if (header.startsWith('__Host-deepcut-session=')) this.cookie = header.split(';')[0];
    }
    return { status: response.status, body: await response.json() as Record<string, any> };
  }

  async legacySession(expiresInSeconds = 30 * 24 * 60 * 60) {
    const id = crypto.randomUUID();
    const token = crypto.randomUUID();
    const tokenHash = createHash('sha256').update(token).digest('hex');
    await this.db.prepare('INSERT INTO accounts (id,name) VALUES (?,?)').bind(id, 'Legacy coach').run();
    await this.db.prepare('INSERT INTO account_sessions (token_hash,account_id,expires_at) VALUES (?,?,?)')
      .bind(tokenHash, id, Math.floor(Date.now() / 1000) + expiresInSeconds).run();
    this.cookie = '__Host-deepcut-session=' + token;
    this.accountId = id;
    return id;
  }
}

test('password sign-in requires a configured hasher and accepts no partial registration', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const browser = new Client(db);
  assert.equal((await browser.call('/account')).body.passwordSignIn, false);
  const registration = await browser.call('/account/password/register', { username: 'Coach', password });
  assert.equal(registration.status, 503);
});

test('a username signs into the same My Games seat on another browser and preserves password whitespace', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const first = new Client(db, testHash);
  const second = new Client(db, testHash);
  assert.equal((await first.call('/account')).body.passwordSignIn, true);
  const registered = await first.call('/account/password/register', { username: ' Coach-25 ', password });
  assert.equal(registered.status, 200);
  const account = registered.body.account;
  assert.equal(account.username, 'coach-25');
  assert.doesNotMatch(JSON.stringify(account), /salt|hash|password/);
  const ready = await first.call('/catalog');
  const created = await first.call('/games', { categoryId: ready.body.categories[0].id, name: 'Coach', capacity: 2 });
  assert.equal(created.status, 201);
  const game = created.body.game.id;
  assert.equal(created.body.token, undefined);
  assert.equal((await second.call('/account/password/login', { username: 'COACH-25', password: password.trim() })).status, 401);
  const loggedIn = await second.call('/account/password/login', { username: 'COACH-25', password });
  assert.deepEqual(loggedIn.body.account, account);
  assert.equal((await second.call('/games/' + game)).body.you.isHost, true);
  second.accountId = account.id;
  assert.deepEqual((await second.call('/account/games')).body.games.map((room: {id:string}) => room.id), [game]);
});

test('password setup preserves the existing legacy account and rejects another user taking the same name', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const legacy = new Client(db, testHash);
  const legacyId = await legacy.legacySession();
  const setup = await legacy.call('/account/password/register', { username: 'oldcoach', password });
  assert.equal(setup.status, 200);
  assert.deepEqual(setup.body.account, { id: legacyId, name: 'Legacy coach', username: 'oldcoach' });
  const other = new Client(db, testHash);
  assert.equal((await other.call('/account/password/register', { username: 'OldCoach', password })).status, 409);
  const verified = await other.call('/account/password/login', { username: 'OldCoach', password });
  assert.equal(verified.body.account.id, legacyId);
  const expired = new Client(db, testHash);
  await expired.legacySession(600);
  assert.equal((await expired.call('/account/password/register', { username: 'anothercoach', password })).status, 403);
});

test('concurrent case-insensitive signups create one account and one username', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const names = ['lineup', 'LINEUP'];
  const responses = await Promise.all(names.map(username =>
    new Client(db, testHash).call('/account/password/register', { username, password })));
  assert.deepEqual(responses.map(result => result.status).sort(), [200,409]);
  assert.equal((await db.prepare('SELECT count(*) AS count FROM accounts').first<{count: number}>())?.count, 1);
});

test('signing out while a password is being hashed revokes the pending legacy setup', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const started = Promise.withResolvers<void>();
  const continueHashing = Promise.withResolvers<void>();
  const client = new Client(db, async (...input) => {
    started.resolve();
    await continueHashing.promise;
    return testHash(...input);
  });
  await client.legacySession();
  const setup = client.call('/account/password/register', { username: 'oldcoach', password });
  await started.promise;
  assert.equal((await client.call('/account/logout', {})).status, 200);
  continueHashing.resolve();
  assert.equal((await setup).status, 401);
  assert.equal((await db.prepare('SELECT count(*) AS count FROM account_passwords').first<{count: number}>())?.count, 0);
});

test('sign-in limits avoid invoking the expensive hasher for excessive attempts', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  let hashes = 0;
  const browser = new Client(db, async (...args) => { hashes++; return testHash(...args); });
  const registration = await browser.call('/account/password/register', { username: 'tiny', password: 'too short' });
  assert.equal(registration.status, 400);
  const bad = { username: 'unknown', password };
  for (let i=0; i<8; i++) {
    const attempt = await browser.call('/account/password/login', bad);
    assert.equal(attempt.status, 401);
    assert.equal(attempt.body.code, 'invalid_credentials');
  }
  assert.equal((await browser.call('/account/password/login', bad)).status, 429);
  assert.equal(hashes, 8);
});
