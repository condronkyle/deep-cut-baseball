import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { consumeLimit } from './store.ts';

export type HashPassword = (password: string, salt: string) => Promise<string>;

export type PasswordHasherBinding = {
  getByName(name: string): { fetch(request: Request): Promise<Response> };
};

const scheme = 'scrypt-v1';
const usernamePattern = /^[a-z0-9][a-z0-9_-]{2,23}$/;
const saltPattern = /^[a-f0-9]{32}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const maxPasswordLength = 128;
const dummySalt = 'e5bd9b843af048889ea64662b31eb861';
const dummyDigest = '0'.repeat(64);

type Credentials = { username: string; password: string };
type AccountEmail = { id: string; name: string; email: string | null; username: string };
type StoredPassword = AccountEmail & { salt: string; digest: string };
type PasswordTarget = { id: string; sessionHash: string; minimumSessionSecondsRemaining: number };

class PasswordError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function derivePasswordHash(password: string, salt: string) {
  if (!saltPattern.test(salt) || [...password].length > maxPasswordLength) throw new Error('Invalid password hash input');
  return scryptSync(password, Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }).toString('hex');
}

export function passwordHasherFromBinding(binding?: PasswordHasherBinding): HashPassword | undefined {
  if (!binding) return undefined;
  return async (password, salt) => {
    const shard = crypto.getRandomValues(new Uint8Array(1))[0] % 4;
    const stub = binding.getByName('password-' + shard);
    const response = await stub.fetch(new Request('https://password.internal/hash', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, salt }),
    })).catch(() => null);
    if (!response?.ok) throw new PasswordError(503, 'password_unavailable', 'Password sign-in is unavailable. Try again.');
    const { digest } = await response.json() as { digest?: string };
    if (!digest || !digestPattern.test(digest)) throw new Error('Invalid password hash response');
    return digest;
  };
}

function invalidLogin() {
  return new PasswordError(401, 'invalid_credentials', 'The username or password is incorrect.');
}

export function passwordInput(body: Record<string, unknown>, signup: boolean): Credentials {
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password.normalize('NFC') : '';
  if (!usernamePattern.test(username)) {
    if (!signup) throw invalidLogin();
    throw new PasswordError(400, 'invalid_username', 'Use 3–24 letters, numbers, underscores or hyphens. Start with a letter or number.');
  }
  const length = [...password].length;
  if (length < 15 || length > maxPasswordLength) {
    if (!signup) throw invalidLogin();
    throw new PasswordError(400, 'invalid_password', 'Use a password that is 15–128 characters long.');
  }
  return { username, password };
}

function tooManyAttempts() {
  return new PasswordError(429, 'password_rate_limit', 'Too many sign-in attempts. Try again in a few minutes.');
}

export async function findPasswordAccount(db: D1Database, hash: HashPassword, input: Credentials, ip: string): Promise<AccountEmail> {
  const { username, password } = input;
  if (!await consumeLimit(db, 'password-login-ip:' + ip, 30, 600) ||
      !await consumeLimit(db, 'password-login-user:' + username, 8, 600)) {
    throw tooManyAttempts();
  }
  const stored = await db.prepare(`SELECT accounts.id, accounts.name, account_emails.email, username, salt, digest
    FROM account_passwords JOIN accounts ON accounts.id = account_passwords.account_id
    LEFT JOIN account_emails ON account_emails.account_id = accounts.id WHERE username = ? AND scheme = ?`)
    .bind(username, scheme).first<StoredPassword>();
  const computed = await hash(password, stored?.salt ?? dummySalt);
  const matches = timingSafeEqual(Buffer.from(computed, 'hex'), Buffer.from(stored?.digest ?? dummyDigest, 'hex'));
  if (!stored || !matches) throw invalidLogin();
  const { id, name, email } = stored;
  return { id, name, email, username };
}

export async function setPasswordAccount(db: D1Database, hash: HashPassword, input: Credentials, ip: string, target?: PasswordTarget) {
  if (!await consumeLimit(db, 'password-register-ip:' + ip, 8, 3600)) throw tooManyAttempts();
  const { username, password } = input;
  const salt = randomBytes(16).toString('hex');
  const digest = await hash(password, salt);
  const id = target?.id ?? crypto.randomUUID();

  if (target) {
    const expiry = Math.floor(Date.now() / 1000) + target.minimumSessionSecondsRemaining;
    const added = await db.prepare(`INSERT INTO account_passwords (username, account_id, scheme, salt, digest)
      SELECT ?, account_id, ?, ?, ? FROM account_sessions WHERE token_hash = ? AND account_id = ? AND expires_at > ?
      ON CONFLICT DO NOTHING RETURNING username`)
      .bind(username, scheme, salt, digest, target.sessionHash, id, expiry).first<{ username: string }>();
    if (!added) {
      const active = await db.prepare('SELECT 1 FROM account_sessions WHERE token_hash = ? AND account_id = ? AND expires_at > ?')
        .bind(target.sessionHash, id, expiry).first();
      if (!active) throw new PasswordError(401, 'sign_in_required', 'Sign in again before adding a username and password.');
      const exists = await db.prepare('SELECT 1 FROM account_passwords WHERE account_id = ?').bind(id).first();
      if (exists) throw new PasswordError(409, 'password_already_set', 'This account already has a username and password.');
      throw new PasswordError(409, 'username_taken', 'That username is already in use.');
    }
  } else {
    await db.batch([
      db.prepare(`INSERT INTO accounts (id, name)
        SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM account_passwords WHERE username = ?)`).bind(id, username, username),
      db.prepare(`INSERT INTO account_passwords (username, account_id, scheme, salt, digest)
        SELECT ?, id, ?, ?, ? FROM accounts WHERE id = ?`).bind(username, scheme, salt, digest, id),
    ]);
    const added = await db.prepare('SELECT 1 FROM account_passwords WHERE account_id = ?').bind(id).first();
    if (!added) throw new PasswordError(409, 'username_taken', 'That username is already in use.');
  }
  return { id, username };
}
