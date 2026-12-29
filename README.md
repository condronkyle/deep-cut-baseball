# Deep Cut Baseball

A baseball ranking game for two to four players. Create a room, share its URL, and take turns. An independent game inspired by Pinpoint; not affiliated with Jomboy Media or MLB.

## Play

Open [Deep Cut Baseball](https://deep-cut-baseball.condronkyle.workers.dev). No account or app install is required.

Choose a ready leaderboard, use Random pick, describe a supported MLB category, or import a CSV. Select the number of seats and the scoring cutoff. Each person can join from a separate browser. The host can also add local seats for pass-and-play.

An answer inside the scoring cutoff earns its statistical rank in points. A rank of 98 earns 98 points. Equal values share a competition rank. A miss earns one strike. Three strikes eliminate that player. Duplicate guesses do not use a turn. The last active player continues until everyone is out or all scoring answers are found. Highest score wins; equal high scores share the win.

The host can skip a stalled turn with a visible strike, or end a game early. Finished games reveal the full list and provide a rematch. Keep the same browser to retain your seat. The share URL never contains a seat token.

## Categories and evidence

The 2026 playoff and non-playoff categories sum Baseball-Reference position-player and pitching WAR earned during regular-season stints with eligible clubs. The playoff list has 100 players from 12 qualifying clubs. The non-playoff list has 500 players from the other 18 clubs. Retrosheet game records identify the playoff teams. Top 500 bWAR Seasons combines position-player and pitching WAR by player and season. It accepts a player and year. [Baseball-Reference WAR exports](https://www.baseball-reference.com/data/).

The Free 90 Club adds walks, hit-by-pitches, and stolen bases in the 2017–2026 regular seasons. The career category subtracts 0.1 point per home run from Baseball-Reference position-player WAR through 2026. It uses Retrosheet for recent home runs and the credited SABR Lahman database for earlier coverage. [SABR Lahman Baseball Database](https://sabr.org/lahman-database/).

The ready counting lists and category builder use Retrosheet regular-season records from 2000 through 2026. The builder supports batting and pitching totals, date ranges, one team, and rates with a playing-time minimum. For example, request `Highest Yankees OPS from 2000 to 2026 with at least 100 plate appearances`. Broad historical requests need a date range within the available seasons. [Retrosheet CSV files](https://www.retrosheet.org/downloads/csvdownloads.html).

Combine up to six counting stats from the same group with plus, minus, and decimal multipliers. For example, request `Most stolen bases minus 0.3 times caught stealing plus 0.1 times hit-by-pitches in 2026`. The team and playing-time filters apply to the full formula. The generator uses exact arithmetic to rank the eligible players.

Lists include up to 500 eligible players, with a minimum of ten. Fixed-size lists can split the final statistical tie, as stated in their validation notes. Each room keeps the category as it was at creation. A rematch from a retired category opens the current catalog.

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

Use Node.js 22.13 or later. Install with `npm ci`. Apply the local migrations, then use `npm run dev` or build with `npm run build`. Apply hosted migrations before deployment.

```sh
npx wrangler d1 migrations apply DB --local --config wrangler.d1.json --persist-to .wrangler/state
```

Run `npm test` for rule, data, CSV, recovery, API, and SQLite race tests. Run `npm run typecheck` for TypeScript. Run `npm run test:e2e` with a local server on port 4173, or set `BASE_URL` to a deployed origin. Local browser tests use installed Chrome; CI installs Playwright Chromium and starts the built server. Browser tests use separate contexts for remote players and include mobile, refresh, lost join responses, and unsupported queries.

The browser suite verifies Retrosheet generation, a weighted category's cutoff, a dated OPS request, bWAR gameplay, answer privacy, and data credits. It uses the app's bundled season data.

The default screens keep examples, CSV format, rules, and category evidence behind optional controls. Historical and modern namesakes use the neutral player search. Retrosheet supplies player records and the Chadwick Register supplies identifier crosswalks. [Chadwick Register](https://github.com/chadwickbureau/register).

Create an account with a username and password to see your hosted and joined games under My Games from another device. Save the password in a password manager. There is no email reset for a password-only account. An existing passkey can still sign in and add a username and password in My Games while retaining the same games.

To move a guest game to your account, sign in on the browser where you played and use **Save games from this browser**. Guest play remains available from invite links.

The Worker uses an internal SQLite-backed Durable Object to run scrypt within the Workers Free plan. The D1 database stores the salted password verifier and the existing account and game records. The **PasswordHasher** class migration in Wrangler and the D1 migrations are both required. [Cloudflare Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/).

Passkeys are scoped to the public `deep-cut-baseball.condronkyle.workers.dev` hostname or `localhost` in development. Keep access to a registered passkey or add a second one after signing in. Plan passkey re-enrollment before changing the public hostname.

### Email sign-in

When a sender is configured, the sign-in dialog emails a six-digit code that expires in ten minutes. Players with an existing passkey should use it to sign in and select **Add email sign-in** in My Games. Verifying the address there keeps their original account and rooms.

For public delivery, onboard a verified sender on a Cloudflare-managed domain and use Workers Paid. The game URL can stay on `workers.dev`. The `workers.dev` sending address is for verified test destinations. [Cloudflare Email Service setup](https://developers.cloudflare.com/email-service/get-started/send-emails/).

After sender onboarding, add the sender configuration to `wrangler.d1.json`, rebuild, and store a randomly generated `EMAIL_CODE_SECRET` of at least 32 characters as a Worker secret. Apply the D1 migrations before deploying. Verify delivery and sign-in from a real inbox before sharing email sign-in publicly.

```json
{
  "vars": { "EMAIL_FROM": "signin@example.com" },
  "send_email": [{ "name": "EMAIL", "allowed_sender_addresses": ["signin@example.com"] }]
}
```
