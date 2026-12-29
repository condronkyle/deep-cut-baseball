CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE account_passkeys (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_passkey_owner ON account_passkeys(account_id);
--> statement-breakpoint
CREATE TABLE account_sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_session_expiry ON account_sessions(expires_at);
--> statement-breakpoint
CREATE TABLE account_challenges (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  challenge TEXT NOT NULL,
  account_id TEXT,
  session_hash TEXT,
  name TEXT,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_challenge_expiry ON account_challenges(expires_at);
--> statement-breakpoint
CREATE TABLE account_games (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL,
  PRIMARY KEY (account_id, game_id),
  UNIQUE (game_id, player_id)
);
--> statement-breakpoint
CREATE TRIGGER account_games_insert AFTER INSERT ON games
BEGIN
  INSERT INTO account_games (account_id, game_id, player_id)
    SELECT value ->> '$.accountId', NEW.id, value ->> '$.playerId'
    FROM json_each(NEW.state, '$.seats')
    WHERE value ->> '$.accountId' IS NOT NULL;
END;
--> statement-breakpoint
CREATE TRIGGER account_games_update AFTER UPDATE OF state ON games
WHEN json_extract(OLD.state, '$.seats') != json_extract(NEW.state, '$.seats')
BEGIN
  INSERT INTO account_games (account_id, game_id, player_id)
    SELECT value ->> '$.accountId', NEW.id, value ->> '$.playerId'
    FROM json_each(NEW.state, '$.seats')
    WHERE value ->> '$.accountId' IS NOT NULL
    ON CONFLICT (account_id, game_id) DO NOTHING;
END;
