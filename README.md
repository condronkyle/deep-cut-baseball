# Deep Cut Baseball

A baseball ranking game for two to four players. Create a room, share its URL, and take turns. An independent game inspired by Pinpoint; not affiliated with Jomboy Media or MLB.

## Play

Open [Deep Cut Baseball](https://deep-cut-baseball.condronkyle.workers.dev). No account or app install is required.

Choose a ready leaderboard, use Random pick, describe a supported MLB category, or import a CSV. Select the number of seats and the scoring cutoff. Each person can join from a separate browser. The host can also add local seats for pass-and-play.

An answer inside the scoring cutoff earns its statistical rank in points. A rank of 98 earns 98 points. Equal values share a competition rank. A miss earns one strike. Three strikes eliminate that player. Duplicate guesses do not use a turn. The last active player continues until everyone is out or all scoring answers are found. Highest score wins; equal high scores share the win.

The host can skip a stalled turn with a visible strike, or end a game early. Finished games reveal the full list and provide a rematch. Keep the same browser to retain your seat. The share URL never contains a seat token.

## Categories and evidence

Four additional ready lists contain 500 entries each. The 2026 non-playoff category sums Baseball-Reference position-player and pitching WAR for team stints with the 18 clubs that missed the playoffs. [Baseball-Reference WAR exports](https://www.baseball-reference.com/data/).

The Free 90 Club adds walks, hit-by-pitches, and stolen bases in the 2017–2026 regular seasons. Top 500 total fWAR seasons uses FanGraphs combined WAR for 1871–2026 and accepts a player and year. The career category subtracts 0.1 point per home run from position-player WAR. It uses Baseball-Reference WAR through 2026, SABR Lahman home runs through 2025, and MLB home runs for 2026. Position-player WAR includes batting, baserunning, and fielding. Pitching WAR is excluded.

Twelve ready 500-player lists cover regular-season MLB totals from 2000 through 2026. Each list has three recorded player-total checks through a separate MLB annual-statistics path. See `data/validation-evidence.json`. This checks two paths in MLB's data; it is not an external-publisher audit.

The natural-language query compiler supports counting batting and pitching stats, explicit year ranges, stats earned for a team, and rate stats with an explicit playing-time minimum. It also supports all-time batting counting records and official career OPS, including `Highest OPS, minimum 1000 PAs, of all time`. All-time OPS includes MLB-recognized historical leagues and uses MLB’s published career precision. Players with no recorded OPS are excluded with a count in List details; missing historical HBP or sacrifice-fly values are never invented as zero.

For intervals from 2000 onward, combine up to six counting stats from the same group with plus, minus, and decimal multipliers. For example, request `Most stolen bases minus 0.3 times caught stealing plus 0.1 times hit-by-pitches in 2024`. Team and playing-time filters apply to every component. The generator compares each component of sampled scores with MLB year-by-year totals and uses exact decimal arithmetic to rank the full eligible pool.

Dated examples include `Yankees hits since 2000` and `Lowest ERA since 2000 with at least 1000 innings`. Unsupported conditions, unverified historical rate formulas, and unfiltered year ranges overlapping 1920–1948 are rejected explicitly. MLB’s date-range aggregation omits recognized historical leagues in that interval. Use the all-time career source for supported historical requests. The compiler does not call an AI model or require an API key.

New source requests are bounded and checked before publication. If fewer than 500 qualify, the count is shown without padding; a game needs at least ten entries. Fixed 500-row lists can split the final statistical tie, as stated in their validation notes. Lists are frozen for each game. Source links and sampled answer names stay hidden during play.

CSV imports support 10–500 players in rank order with `name` (or `player`) and `value` or `rank`. Use `mlb_player_id` for names shared by two players. The prior home-run CSV schema is supported. Imports are labeled user-supplied; historical IDs outside the neutral player directory are not independently verified.

## Hosting and state

Vinext and React run on a personal Cloudflare Worker at `deep-cut-baseball.condronkyle.workers.dev`. Cloudflare D1 stores rooms and immutable lists. Conditional revision updates enforce one accepted turn, even when two requests arrive together. Request IDs make retries idempotent. Secret seat tokens stay in browser storage and private server records. Public room responses omit seat tokens and unrevealed answers.

GitHub Pages alone cannot run this backend. Workers supplies the public host name and TLS without a custom domain. Source is in `condronkyle/deep-cut-baseball`. Sites public publishing was disabled by workspace policy, so the app uses direct Cloudflare deployment.

`wrangler.d1.json` contains public account/database IDs, not credentials. Credentials stay in Wrangler's OAuth store outside the repository. To deploy from this checkout after login:

```sh
npm ci
npm run build
npx wrangler d1 migrations apply DB --remote --config wrangler.d1.json
npx wrangler deploy --config dist/server/wrangler.json
```

Database schema changes are ordered SQL files in `drizzle/`. Apply migrations before deploying code that needs them. For another Cloudflare account, create a D1 database and run `node scripts/configure-cloudflare.mjs <account-id> <database-id>` before building. The database configuration is read during the build.

## Development and tests

Use Node.js 22.13 or later. Install with `npm ci`, then use `npm run dev`. Build with `npm run build`. Apply `drizzle/0000_game.sql` to the local D1 binding before creating rooms. Apply hosted migrations explicitly before deployment.

Run `npm test` for rule, data, CSV, recovery, API, and SQLite race tests. Run `npm run typecheck` for TypeScript. Run `npm run test:e2e` with a local server on port 4173, or set `BASE_URL` to a deployed origin. Local browser tests use installed Chrome; CI installs Playwright Chromium and starts the built server. Browser tests use separate contexts for remote players and include mobile, refresh, lost join responses, and unsupported queries.

The optional live browser test calls MLB through the full category form and creates a room from the result. Set `LIVE_MLB=1` to include it. Set `LIVE_UNCACHED=1` and a fresh supported doubles query in `LIVE_PROMPT` to require a source request rather than a cached category. The normal suite skips this external-network test.

The default screens keep examples, CSV format, rules, and evidence behind optional controls. Historical and modern namesakes use the same neutral player search; results never depend on the active answer list.

All-time pitching is not enabled: the source’s career pitching pagination can repeat an identity and leave coverage unproved. Modern dated pitching requests remain available.

`node scripts/update-player-directory.mjs` refreshes neutral player identities and namesake birth years from MLB. `data/directory-sources.json` records source counts, identity gaps, and the pitching-pagination limitation. No active category is read when building the directory.
