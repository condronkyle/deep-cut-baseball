CREATE TABLE games (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  state TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  prompt TEXT,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX categories_prompt ON categories(prompt);
--> statement-breakpoint
CREATE TABLE request_limits (
  key TEXT PRIMARY KEY,
  window INTEGER NOT NULL,
  hits INTEGER NOT NULL
);
