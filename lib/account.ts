import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { accountSeatToken, linkGuestSeat } from './game.ts';
import { readGame, saveGame } from './store.ts';
import { emailCodeLifetime, emailCookieName, issueEmailCode, verifyEmailCode, type EmailSignIn } from './email-login.ts';
import { findPasswordAccount, passwordInput, setPasswordAccount, type HashPassword } from './password.ts';

const sessionCookie = '__Host-deepcut-session';
const challengeCookie = '__Host-deepcut-challenge';
const sessionLifetime = 30 * 24 * 60 * 60;
const challengeLifetime = 5 * 60;
const publicHost = 'deep-cut-baseball.condronkyle.workers.dev';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const roomId = /^[a-zA-Z0-9-]{1,64}$/;

type Account = { id: string; name: string; email?: string | null; username?: string | null };
type SessionAccount = Account & { sessionHash: string; expiresAt: number };
type Challenge = { challenge: string; account_id: string | null; session_hash: string | null; name: string | null };
type Passkey = { id: string; account_id: string; public_key: string; counter: number };
type ParseBody = (request: Request, max?: number) => Promise<Record<string, unknown>>;

class AccountError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function now() {
  return Math.floor(Date.now() / 1000);
}

function cookieValue(request: Request, name: string) {
  const value = request.headers.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(name + '='))?.slice(name.length + 1);
  return value && uuid.test(value) ? value : undefined;
}

function setCookie(name: string, value: string, age: number) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
}

function reply(body: unknown, cookies: string[] = []) {
  const headers = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return Response.json(body, { headers });
}

function profile({ id, name, email, username }: Account) {
  return { id, name, ...(email ? { email } : {}), ...(username ? { username } : {}) };
}

async function hashSession(key: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function currentAccount(request: Request, db: D1Database) {
  const token = cookieValue(request, sessionCookie);
  if (!token) return null;
  return db.prepare(`SELECT accounts.id, accounts.name, account_emails.email, account_passwords.username,
      token_hash AS sessionHash, expires_at AS expiresAt FROM account_sessions
    JOIN accounts ON accounts.id = account_sessions.account_id
    LEFT JOIN account_emails ON account_emails.account_id = accounts.id
    LEFT JOIN account_passwords ON account_passwords.account_id = accounts.id
    WHERE token_hash = ? AND expires_at > ?`).bind(await hashSession(token), now()).first<SessionAccount>();
}

function accountChanged() {
  return new AccountError(409, 'account_changed', 'Your signed-in account changed. Refresh to continue.');
}

function requireAccount(request: Request, account: SessionAccount | null): SessionAccount {
  if (!account) throw new AccountError(401, 'sign_in_required', 'Sign in to see your games.');
  if (request.headers.get('x-deepcut-account') !== account.id) throw accountChanged();
  return account;
}

function relyingParty(url: URL) {
  const local = url.hostname === 'localhost';
  if (!local && (url.protocol !== 'https:' || url.host !== publicHost)) {
    throw new AccountError(400, 'passkey_origin', 'Open the main Deep Cut Baseball site to use your passkey.');
  }
  return url.hostname;
}

function badPasskey() {
  return new AccountError(400, 'invalid_passkey', 'The passkey could not be verified. Try again.');
}

function authResponse<T>(value: unknown): T {
  if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string') {
    throw badPasskey();
  }
  return value as T;
}

async function saveChallenge(db: D1Database, kind: 'register' | 'login', challenge: string,
  accountId: string | null, name: string | null, sessionHash?: string) {
  const key = crypto.randomUUID();
  await db.batch([
    db.prepare('DELETE FROM account_challenges WHERE expires_at <= ?').bind(now()),
    db.prepare('INSERT INTO account_challenges (id, kind, challenge, account_id, name, session_hash, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(key, kind, challenge, accountId, name, sessionHash ?? null, now() + challengeLifetime),
  ]);
  return setCookie(challengeCookie, key, challengeLifetime);
}

async function takeChallenge(request: Request, db: D1Database, kind: 'register' | 'login') {
  const key = cookieValue(request, challengeCookie);
  const pending = key && await db.prepare(`DELETE FROM account_challenges
    WHERE id = ? AND kind = ? AND expires_at > ? RETURNING challenge, account_id, name, session_hash`)
    .bind(key, kind, now()).first<Challenge>();
  if (!pending) throw new AccountError(400, 'passkey_expired', 'Start the passkey request again.');
  return pending;
}

function requireRecentSignIn(account: SessionAccount | null, item = 'another passkey') {
  if (account && account.expiresAt - sessionLifetime + challengeLifetime <= now()) {
    throw new AccountError(403, 'passkey_sign_in_required', 'Sign out and sign in again before adding ' + item + '.');
  }
}

async function newSession(db: D1Database, accountId: string) {
  const key = crypto.randomUUID();
  return {
    cookie: setCookie(sessionCookie, key, sessionLifetime),
    statement: db.prepare('INSERT INTO account_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)')
      .bind(await hashSession(key), accountId, now() + sessionLifetime),
  };
}

function accountName(value: unknown) {
  const name = typeof value === 'string' ? value.normalize('NFKC').trim() : '';
  if (!name || [...name].length > 24 || /[\p{Cc}\p{Cf}]/u.test(name)) {
    throw new AccountError(400, 'invalid_account_name', 'Enter a name between 1 and 24 characters.');
  }
  return name;
}

async function gamesForAccount(db: D1Database, url: URL, account: Account) {
  const rawOffset = url.searchParams.get('offset') ?? '0';
  if (!/^\d{1,9}$/.test(rawOffset)) throw new AccountError(400, 'invalid_offset', 'Check the game list page.');
  const offset = Number(rawOffset);
  const { results: games } = await db.prepare(`SELECT games.id, games.updated_at AS updatedAt,
      games.state ->> '$.status' AS status, games.state ->> '$.category.title' AS title
    FROM account_games JOIN games ON games.id = account_games.game_id
    WHERE account_games.account_id = ?
    ORDER BY games.updated_at DESC, games.id DESC LIMIT 51 OFFSET ?`).bind(account.id, offset).all();
  return reply({ games: games.slice(0, 50), nextOffset: games.length > 50 ? offset + 50 : null });
}

async function claimSeats(db: D1Database, input: unknown, account: Account) {
  if (!Array.isArray(input) || input.length > 20 || !input.every(seat =>
    seat && typeof seat.gameId === 'string' && roomId.test(seat.gameId) &&
    typeof seat.token === 'string' && uuid.test(seat.token))) {
    throw new AccountError(400, 'invalid_seats', 'Send up to 20 saved games from this browser.');
  }
  let saved = 0;
  for (const { gameId, token } of input) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const game = await readGame(db, gameId);
      if (!game || accountSeatToken(game, account.id)) break;
      const linked = linkGuestSeat(game, token, account.id);
      if (!linked) break;
      if (await saveGame(db, game, linked)) {
        saved++;
        break;
      }
    }
  }
  return reply({ saved });
}

async function accountForEmail(db: D1Database, email: string) {
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare(`INSERT INTO accounts (id, name)
      SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM account_emails WHERE email = ?)`)
      .bind(id, email.split('@')[0].slice(0,24), email),
    db.prepare(`INSERT INTO account_emails (email, account_id)
      SELECT ?, id FROM accounts WHERE id = ?
      ON CONFLICT (email) DO NOTHING`).bind(email, id),
  ]);
  const owner = await db.prepare(`SELECT accounts.id, accounts.name, account_emails.email, account_passwords.username
    FROM account_emails JOIN accounts ON accounts.id = account_emails.account_id
    LEFT JOIN account_passwords ON account_passwords.account_id = accounts.id WHERE account_emails.email = ?`)
    .bind(email).first<Account>();
  if (!owner) throw new Error('Verified email account was not saved');
  return owner;
}

export async function handleAccount(request: Request, db: D1Database, url: URL, path: string, readJson: ParseBody,
  { emailSignIn: mail, hashPassword }: { emailSignIn?: EmailSignIn; hashPassword?: HashPassword }) {
  const account = await currentAccount(request, db);
  const expectedAccount = request.headers.get('x-deepcut-account');
  if (account && expectedAccount && expectedAccount !== account.id) throw accountChanged();
  if (request.method === 'GET' && path === '/api/account') {
    return reply({ account: account && profile(account), emailSignIn: !!mail, passwordSignIn: !!hashPassword });
  }
  if (request.method === 'GET' && path === '/api/account/games') return gamesForAccount(db, url, requireAccount(request, account));
  if (request.method !== 'POST') return undefined;
  if (request.headers.get('origin') !== url.origin) {
    throw new AccountError(403, 'origin_rejected', 'Open the game on its own website to change your account.');
  }
  const body = await readJson(request, 32768);

  if (path === '/api/account/password/register' || path === '/api/account/password/login') {
    if (!hashPassword) throw new AccountError(503, 'password_unavailable', 'Password sign-in is not available yet.');
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
      throw new AccountError(403, 'secure_origin_required', 'Open the secure Deep Cut Baseball site to sign in.');
    }
    const signup = path.endsWith('/register');
    if ((!signup && account) || (expectedAccount && !account)) throw accountChanged();
    const target = account ? requireAccount(request, account) : undefined;
    if (target?.username) throw new AccountError(409, 'password_already_set', 'This account already has a username and password.');
    requireRecentSignIn(account, 'a username and password');
    const input = passwordInput(body, signup);
    const ip = request.headers.get('cf-connecting-ip') ?? 'local';
    let owner: Account;
    if (signup) {
      const saved = await setPasswordAccount(db, hashPassword, input, ip, target && {
        id: target.id, sessionHash: target.sessionHash, minimumSessionSecondsRemaining: sessionLifetime - challengeLifetime,
      });
      if (target) return reply({ account: profile({ ...target, username: saved.username }) });
      owner = { ...saved, name: saved.username };
    } else {
      owner = await findPasswordAccount(db, hashPassword, input, ip);
    }
    const session = await newSession(db, owner.id);
    await db.batch([db.prepare('DELETE FROM account_sessions WHERE expires_at <= ?').bind(now()), session.statement]);
    return reply({ account: profile(owner) }, [session.cookie]);
  }

  if (path === '/api/account/email/request' || path === '/api/account/email/verify') {
    if (!mail) throw new AccountError(503, 'email_unavailable', 'Email sign-in is not available yet.');
    relyingParty(url);
    if (expectedAccount && !account) throw accountChanged();
    const target = account ? requireAccount(request, account) : undefined;
    if (target?.email) throw new AccountError(409, 'email_already_set', 'This account already has an email address.');
    requireRecentSignIn(account, 'an email address');
    const previous = cookieValue(request, emailCookieName);
    if (path.endsWith('/request')) {
      const id = await issueEmailCode(db, mail, body.email, request.headers.get('cf-connecting-ip') ?? 'local', previous, target);
      return reply({ sent: true }, [setCookie(emailCookieName, id, emailCodeLifetime)]);
    }
    const email = await verifyEmailCode(db, mail, previous, body.code, target);
    const clearEmailCookie = setCookie(emailCookieName, '', 0);
    if (target) {
      const attached = await db.prepare('INSERT INTO account_emails (email, account_id) VALUES (?, ?) ON CONFLICT DO NOTHING RETURNING email')
        .bind(email, target.id).first<{email:string}>();
      if (!attached) throw new AccountError(409, 'email_already_linked', 'This email is already linked to an account.');
      return reply({ account: profile({ ...target, email }) }, [clearEmailCookie]);
    }
    const owner = await accountForEmail(db, email);
    const session = await newSession(db, owner.id);
    await db.batch([db.prepare('DELETE FROM account_sessions WHERE expires_at <= ?').bind(now()), session.statement]);
    return reply({ account: profile(owner) }, [clearEmailCookie, session.cookie]);
  }

  if (path === '/api/account/claim') return claimSeats(db, body.seats, requireAccount(request, account));
  if (path === '/api/account/logout') {
    if (account) requireAccount(request, account);
    const token = cookieValue(request, sessionCookie);
    if (token) await db.prepare('DELETE FROM account_sessions WHERE token_hash = ?').bind(await hashSession(token)).run();
    return reply({ account: null }, [setCookie(sessionCookie, '', 0), setCookie(challengeCookie, '', 0), setCookie(emailCookieName, '', 0)]);
  }

  const rpID = relyingParty(url);
  if (path === '/api/account/register/options') {
    const signup = Object.hasOwn(body, 'name');
    if (signup && account) throw accountChanged();
    if (signup && mail) throw new AccountError(409, 'email_sign_up', 'Enter your email address to create an account.');
    if (!signup) requireAccount(request, account);
    requireRecentSignIn(account);
    const accountId = account?.id ?? crypto.randomUUID();
    const name = account?.name ?? accountName(body.name);
    const keys = account ? await db.prepare('SELECT id FROM account_passkeys WHERE account_id = ?')
      .bind(accountId).all<{ id: string }>() : null;
    const options = await generateRegistrationOptions({
      rpName: 'Deep Cut Baseball',
      rpID,
      userID: new TextEncoder().encode(accountId),
      userName: name,
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      supportedAlgorithmIDs: [-7, -257],
      excludeCredentials: keys?.results,
      timeout: 120000,
    });
    return reply({ options }, [await saveChallenge(db, 'register', options.challenge, accountId, account ? null : name, account?.sessionHash)]);
  }

  if (path === '/api/account/register/verify') {
    requireRecentSignIn(account);
    const pending = await takeChallenge(request, db, 'register');
    const newAccount = pending.name !== null;
    const sameSession = account?.id === pending.account_id && account.sessionHash === pending.session_hash;
    if (newAccount && account) throw accountChanged();
    if (!pending.account_id || (!newAccount && (!sameSession || expectedAccount !== account?.id))) throw badPasskey();
    const credential = authResponse<RegistrationResponseJSON>(body.credential);
    const result = await verifyRegistrationResponse({
      response: credential, expectedChallenge: pending.challenge, expectedOrigin: url.origin,
      expectedRPID: rpID, requireUserVerification: true,
    }).catch(() => { throw badPasskey(); });
    if (!result.verified || !result.registrationInfo) throw badPasskey();
    const verified = result.registrationInfo.credential;
    const addKey = db.prepare('INSERT INTO account_passkeys (id, account_id, public_key, counter) VALUES (?, ?, ?, ?)')
      .bind(verified.id, pending.account_id, isoBase64URL.fromBuffer(verified.publicKey), verified.counter);
    const clearChallenge = setCookie(challengeCookie, '', 0);
    if (account) {
      await addKey.run();
      return reply({ account: profile(account) }, [clearChallenge]);
    }
    const session = await newSession(db, pending.account_id);
    await db.batch([
      db.prepare('INSERT INTO accounts (id, name) VALUES (?, ?)').bind(pending.account_id, pending.name),
      addKey,
      session.statement,
    ]);
    return reply({ account: { id: pending.account_id, name: pending.name } }, [clearChallenge, session.cookie]);
  }

  if (path === '/api/account/login/options') {
    if (account) throw accountChanged();
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'required', timeout: 120000 });
    return reply({ options }, [await saveChallenge(db, 'login', options.challenge, null, null)]);
  }

  if (path === '/api/account/login/verify') {
    if (account) throw accountChanged();
    const pending = await takeChallenge(request, db, 'login');
    const response = authResponse<AuthenticationResponseJSON>(body.credential);
    const key = await db.prepare('SELECT id, account_id, public_key, counter FROM account_passkeys WHERE id = ?')
      .bind(response.id).first<Passkey>();
    if (!key) throw badPasskey();
    const expectedHandle = isoBase64URL.fromBuffer(new TextEncoder().encode(key.account_id));
    if (response.response?.userHandle !== expectedHandle) throw badPasskey();
    const result = await verifyAuthenticationResponse({
      response, expectedChallenge: pending.challenge, expectedOrigin: url.origin, expectedRPID: rpID,
      requireUserVerification: true,
      credential: { id: key.id, publicKey: isoBase64URL.toBuffer(key.public_key), counter: key.counter },
    }).catch(() => { throw badPasskey(); });
    if (!result.verified) throw badPasskey();
    const update = await db.prepare('UPDATE account_passkeys SET counter = ? WHERE id = ? AND counter = ?')
      .bind(result.authenticationInfo.newCounter, key.id, key.counter).run();
    if (update.meta.changes !== 1) throw badPasskey();
    const owner = await db.prepare(`SELECT accounts.id, accounts.name, account_emails.email, account_passwords.username FROM accounts
      LEFT JOIN account_emails ON account_emails.account_id = accounts.id
      LEFT JOIN account_passwords ON account_passwords.account_id = accounts.id WHERE accounts.id = ?`)
      .bind(key.account_id).first<Account>();
    if (!owner) throw badPasskey();
    const session = await newSession(db, owner.id);
    await db.batch([db.prepare('DELETE FROM account_sessions WHERE expires_at <= ?').bind(now()), session.statement]);
    return reply({ account: profile(owner) }, [setCookie(challengeCookie, '', 0), session.cookie]);
  }

  return undefined;
}
