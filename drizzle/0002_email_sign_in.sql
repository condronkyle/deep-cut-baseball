CREATE TABLE account_emails (
  email TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE account_email_challenges (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code_mac TEXT NOT NULL,
  account_id TEXT,
  session_hash TEXT,
  expires_at INTEGER NOT NULL,
  attempts_left INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_email_challenge_expiry ON account_email_challenges(expires_at);
