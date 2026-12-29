CREATE TABLE account_passwords (
  username TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  scheme TEXT NOT NULL CHECK (scheme = 'scrypt-v1'),
  salt TEXT NOT NULL,
  digest TEXT NOT NULL
);
