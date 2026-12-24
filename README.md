# Deep Cut Baseball

A baseball ranking game for two to four players. Create a room, share its URL, and take turns. An independent game inspired by Pinpoint; not affiliated with Jomboy Media or MLB.

## Play

Choose a ready leaderboard, use Random pick, describe a supported MLB category, or import a CSV. Select the number of seats and the scoring cutoff. Each person can join from a separate browser. The host can also add local seats for pass-and-play.

An answer inside the scoring cutoff earns its statistical rank in points. A rank of 98 earns 98 points. Equal values share a competition rank. A miss earns one strike. Three strikes eliminate that player. Duplicate guesses do not use a turn. The last active player continues until everyone is out or all scoring answers are found. Highest score wins; equal high scores share the win.

The host can skip a stalled turn with a visible strike, or end a game early. Finished games reveal the full list and provide a rematch. Keep the same browser to retain your seat. The share URL never contains a seat token.

## Categories and evidence

Twelve ready 500-player lists cover regular-season MLB totals from 2000 through 2026. Each list has three recorded player-total checks through a separate MLB annual-statistics path. See `data/validation-evidence.json`. This checks two paths in MLB's data; it is not an external-publisher audit.

The natural-language query compiler supports counting batting and pitching stats, explicit year ranges, stats earned for a team, and rate stats with an explicit playing-time minimum. Examples include `Yankees hits since 2000` and `Lowest ERA since 2000 with at least 1000 innings`. It shows the exact scope and source. It rejects unsupported conditions such as WAR, postseason, birthplace, and after-leaving-team filters. It does not call an AI model or require an API key.

New source requests are bounded and checked before publication. If fewer than 500 qualify, the count is shown without padding; a game needs at least ten entries. Fixed 500-row lists can split the final statistical tie, as stated in their validation notes. Lists are frozen for each game. Source links and sampled answer names stay hidden during play.

CSV imports support 10–500 players in rank order with `name` (or `player`) and `value` or `rank`. Use `mlb_player_id` for names shared by two players. The prior home-run CSV schema is supported. Imports are labeled user-supplied; historical IDs outside the ready directory are not independently verified.

## Hosting and state

Vinext and React run on a Cloudflare Worker through Sites. Cloudflare D1 stores rooms and immutable lists. Conditional revision updates enforce one accepted turn, even when two requests arrive together. Request IDs make retries idempotent. Secret seat tokens stay in browser storage and private server records. Public room responses omit seat tokens and unrevealed answers.

GitHub Pages alone cannot run this backend. Sites provides the host name, TLS, server, and database without a custom domain. Source is mirrored in `condronkyle/deep-cut-baseball`. Production publication uses the Sites source helper and `.openai/hosting.json`; database schema changes are ordered SQL files in `drizzle/`.

This workspace currently blocks public Sites publishing. The public deployment target is a personal Cloudflare Workers account, with a `workers.dev` URL and D1. After account authorization, create a D1 database named `deep-cut-baseball`, run `scripts/configure-cloudflare.mjs` with its public account/database IDs, build, apply the D1 migrations with `wrangler.d1.json`, and deploy `dist/server/wrangler.json`. Credentials stay in Wrangler's OAuth store, outside this repository. No public deployment is claimed until its URL is verified.

## Development and tests

Use Node.js 22.13 or later. Install with `npm ci`, then use `npm run dev`. Build with `npm run build`. Apply `drizzle/0000_game.sql` to the local D1 binding before creating rooms. The Sites deployment applies hosted migrations.

Run `npm test` for rule, data, CSV, recovery, API, and SQLite race tests. Run `npm run typecheck` for TypeScript. Run `npm run test:e2e` with a local server on port 4173, or set `BASE_URL` to a deployed origin. Local browser tests use installed Chrome; CI installs Playwright Chromium and starts the built server. Browser tests use separate contexts for remote players and include mobile, refresh, lost join responses, and unsupported queries.
