import { randomInt } from 'node:crypto';
import { consumeLimit } from './store.ts';

export type EmailSignIn = {
  secret: string;
  send(email: string, code: string): Promise<void>;
};

export type EmailBinding = {
  send(message: { from: string; to: string; subject: string; text: string }): Promise<unknown>;
};

export function emailSignInFromEnv(env: { EMAIL?: EmailBinding; EMAIL_FROM?: string; EMAIL_CODE_SECRET?: string }): EmailSignIn | undefined {
  const { EMAIL, EMAIL_FROM, EMAIL_CODE_SECRET } = env;
  if (!EMAIL || !EMAIL_FROM || !EMAIL_CODE_SECRET || EMAIL_CODE_SECRET.length < 32) return undefined;
  return {
    secret: EMAIL_CODE_SECRET,
    async send(email, code) {
      await EMAIL.send({
        from: EMAIL_FROM,
        to: email,
        subject: 'Your Deep Cut Baseball sign-in code',
        text: `Your Deep Cut Baseball code is ${code}. It expires in 10 minutes. If you did not request a code, ignore this email.`,
      });
    },
  };
}

export class EmailLoginError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type EmailTarget = { id: string; sessionHash: string };
type ConsumedCode = { email: string; verified: number };

export const emailCookieName = '__Host-deepcut-email';
export const emailCodeLifetime = 10 * 60;

function currentTime() {
  return Math.floor(Date.now() / 1000);
}

function normalizedEmail(input: unknown) {
  const email = typeof input === 'string' ? input.trim().toLowerCase() : '';
  const [local, domain, extra] = email.split('@');
  if (!local || local.length > 64 || email.length > 254 || extra !== undefined ||
      !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
      !domain || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(domain)) {
    throw new EmailLoginError(400, 'invalid_email', 'Enter a valid email address.');
  }
  return email;
}

async function mac(secret: string, value: string) {
  const encode = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encode.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encode.encode(value)));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function badCode() {
  return new EmailLoginError(400, 'invalid_email_code', 'That code is incorrect or expired. Try again or request a new one.');
}

export async function issueEmailCode(db: D1Database, mail: EmailSignIn, input: unknown, ip: string,
  previous?: string, target?: EmailTarget) {
  const email = normalizedEmail(input);
  const recipientKey = await mac(mail.secret, 'email-rate:' + email);
  if (!await consumeLimit(db, 'email-ip:' + ip, 12, 3600) ||
      !await consumeLimit(db, 'email-recipient:' + recipientKey, 5, 3600) ||
      !await consumeLimit(db, 'email-global', 100, 86400)) {
    throw new EmailLoginError(429, 'email_rate_limit', 'Too many codes were requested. Try again later.');
  }

  const id = crypto.randomUUID();
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const codeMac = await mac(mail.secret, 'email-code:' + id + ':' + code);
  const expires = currentTime() + emailCodeLifetime;
  await db.batch([
    db.prepare('DELETE FROM account_email_challenges WHERE expires_at <= ?').bind(currentTime()),
    db.prepare(`INSERT INTO account_email_challenges
      (id, email, code_mac, account_id, session_hash, expires_at, attempts_left) VALUES (?, ?, ?, ?, ?, ?, 5)`)
      .bind(id, email, codeMac, target?.id ?? null, target?.sessionHash ?? null, expires),
  ]);
  try {
    await mail.send(email, code);
  } catch {
    await db.prepare('DELETE FROM account_email_challenges WHERE id = ?').bind(id).run();
    throw new EmailLoginError(503, 'email_delivery_failed', 'We could not send a code. Try again later.');
  }
  if (previous) {
    await db.prepare('DELETE FROM account_email_challenges WHERE id = ? AND account_id IS ? AND session_hash IS ?')
      .bind(previous, target?.id ?? null, target?.sessionHash ?? null).run();
  }
  return id;
}

export async function verifyEmailCode(db: D1Database, mail: EmailSignIn, id: string | undefined, code: unknown, target?: EmailTarget) {
  if (!id || typeof code !== 'string' || !/^\d{6}$/.test(code)) throw badCode();
  const codeMac = await mac(mail.secret, 'email-code:' + id + ':' + code);
  const result = await db.prepare(`UPDATE account_email_challenges
    SET attempts_left = CASE WHEN code_mac = ? THEN 0 ELSE attempts_left - 1 END
    WHERE id = ? AND expires_at > ? AND attempts_left > 0 AND account_id IS ? AND session_hash IS ?
    RETURNING email, code_mac = ? AS verified`)
    .bind(codeMac, id, currentTime(), target?.id ?? null, target?.sessionHash ?? null, codeMac)
    .first<ConsumedCode>();
  if (!result?.verified) throw badCode();
  return result.email;
}
