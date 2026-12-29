import assert from 'node:assert/strict';
import test from 'node:test';
import { handleApi } from '../lib/api.ts';
import { testDatabase } from './sqlite.ts';

const origin = 'https://deep-cut-baseball.condronkyle.workers.dev';
const email = 'player@example.com';
const key = 'test-only-key-for-email-verification-in-local-tests';
const day = 86400;

class Browser {
  private cookies = new Map<string, string>();
  private db: D1Database;
  private mail?: Mailbox;
  accountId?: string;

  constructor(db: D1Database, mail?: Mailbox) {
    this.db = db;
    this.mail = mail;
  }

  async api(path: string, body?: object, ip = '192.0.2.1') {
    const headers = new Headers({ 'cf-connecting-ip': ip });
    if (this.accountId) headers.set('X-DeepCut-Account', this.accountId);
    if (this.cookies.size) headers.set('Cookie', Array.from(this.cookies.entries(), ([k, v]) => k + '=' + v).join('; '));
    if (body) {
      headers.set('Origin', origin);
      headers.set('Content-Type', 'application/json');
    }
    const endpoint = path.startsWith('/api/') ? path : '/api/account' + path;
    const response = await handleApi(new Request(origin + endpoint, {
      method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body),
    }), this.db, this.mail && { emailSignIn: this.mail.transport });
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(';')[0];
      const at = pair.indexOf('=');
      if (at >= 0) this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return { status: response.status, body: await response.json() as Record<string, any>, headers: response.headers };
  }

  async attachPasskeySession() {
    const accountId = crypto.randomUUID();
    const token = crypto.randomUUID();
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('hex');
    await this.db.prepare('INSERT INTO accounts (id,name) VALUES (?,?)').bind(accountId,'Legacy player').run();
    await this.db.prepare('INSERT INTO account_sessions (token_hash,account_id,expires_at) VALUES (?,?,?)')
      .bind(hash, accountId, Math.floor(Date.now()/1000) + 30 * day).run();
    this.cookies.set('__Host-deepcut-session', token);
    this.accountId = accountId;
    return accountId;
  }
}

class Mailbox {
  messages: { email: string; code: string }[] = [];
  unavailable = false;
  transport = { secret: key, send: async (to: string, code: string) => {
    if (this.unavailable) throw new Error('Test transport failed');
    this.messages.push({email:to,code});
  } };

  lastCode() {
    const message = this.messages.at(-1);
    assert(message);
    assert.match(message.code, /^\d{6}$/);
    return message.code;
  }
}

test('email sign-in is hidden when the Worker has no email transport', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const browser = new Browser(db);
  assert.deepEqual((await browser.api('')).body, { account: null, emailSignIn: false, passwordSignIn: false });
  const blocked = await browser.api('/email/request', { email });
  assert.equal(blocked.status, 503);
  assert.equal(blocked.body.code, 'email_unavailable');
});

test('email proof signs in the same account on a second browser without exposing the code', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const inbox = new Mailbox();
  const first = new Browser(db, inbox);
  const second = new Browser(db, inbox);
  const requested = await first.api('/email/request', { email: ' Player@Example.COM ' });
  assert.equal(requested.status, 200);
  assert.deepEqual(requested.body, { sent: true });
  assert.equal(inbox.messages[0].email, email);
  const code = inbox.lastCode();
  assert.equal((await second.api('/email/verify', { code })).status, 400);
  const competing = await Promise.all([first.api('/email/verify', { code }), first.api('/email/verify', { code })]);
  assert.deepEqual(competing.map(result => result.status).sort(), [200,400]);
  const verified = competing.find(result => result.status === 200)!;
  assert.equal(verified.status, 200);
  const account = verified.body.account;
  assert.equal(account.email, email);
  assert.equal((await first.api('/email/verify', { code })).status, 409);
  assert.equal((await first.api('')).body.account.id, account.id);
  await second.api('/email/request', { email }, '192.0.2.2');
  const next = await second.api('/email/verify', { code: inbox.lastCode() });
  assert.equal(next.status, 200);
  assert.deepEqual(next.body.account, account);
});

test('a verified email attaches to the existing passkey account and cannot be claimed by another', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const inbox = new Mailbox();
  const existing = new Browser(db, inbox);
  const existingId = await existing.attachPasskeySession();
  const ready = await existing.api('/api/catalog');
  const hosted = await existing.api('/api/games', { categoryId: ready.body.categories[0].id, name: 'Host', capacity: 2 });
  assert.equal(hosted.status, 201);
  const gameId = hosted.body.game.id;
  assert.equal((await existing.api('/email/request', { email })).status, 200);
  const linked = await existing.api('/email/verify', { code: inbox.lastCode() });
  assert.deepEqual(linked.body.account, { id: existingId, name: 'Legacy player', email });
  const other = new Browser(db, inbox);
  const otherId = await other.attachPasskeySession();
  assert.equal((await other.api('/email/request', { email }, '192.0.2.3')).status, 200);
  const collision = await other.api('/email/verify', { code: inbox.lastCode() });
  assert.equal(collision.status, 409);
  assert.equal(collision.body.code, 'email_already_linked');
  assert.deepEqual((await other.api('')).body.account, { id: otherId, name: 'Legacy player' });
  assert.equal((await existing.api('')).body.account.id, existingId);
  const newDevice = new Browser(db, inbox);
  await newDevice.api('/email/request', { email }, '192.0.2.4');
  assert.equal((await newDevice.api('/email/verify', { code: inbox.lastCode() })).body.account.id, existingId);
  assert.equal((await newDevice.api('/api/games/' + gameId)).body.you.isHost, true);
});

test('a code expires and five wrong guesses invalidate it', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const inbox = new Mailbox();
  const browser = new Browser(db, inbox);
  await browser.api('/email/request', { email });
  const code = inbox.lastCode();
  const wrong = code === '000000' ? '000001' : '000000';
  for (let attempt=0; attempt<5; attempt++) {
    assert.equal((await browser.api('/email/verify', { code: wrong })).status, 400);
  }
  assert.equal((await browser.api('/email/verify', { code })).status, 400);
  await browser.api('/email/request', { email });
  await db.prepare('UPDATE account_email_challenges SET expires_at = 0').run();
  assert.equal((await browser.api('/email/verify', { code: inbox.lastCode() })).status, 400);
});

test('email sends are limited per normalized email address across browsers', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const inbox = new Mailbox();
  for (let i=0; i<6; i++) {
    const browser = new Browser(db, inbox);
    const result = await browser.api('/email/request', { email: i % 2 ? ' Player@Example.com ' : email }, '192.0.2.' + (i+10));
    assert.equal(result.status, i<5 ? 200 : 429);
  }
  assert.equal(inbox.messages.length, 5);
});

test('a failed resend leaves the previously delivered code usable', async t => {
  const { db, close } = testDatabase();
  t.after(close);
  const inbox = new Mailbox();
  const browser = new Browser(db, inbox);
  assert.equal((await browser.api('/email/request', { email })).status, 200);
  const original = inbox.lastCode();
  inbox.unavailable = true;
  assert.equal((await browser.api('/email/request', { email })).status, 503);
  assert.equal((await browser.api('/email/verify', { code: original })).status, 200);
});
