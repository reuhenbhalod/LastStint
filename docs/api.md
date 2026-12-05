# LastStint API

The game's backend: a Cloudflare Worker (`apps/worker`) with a D1 database. It serves the day's race and verifies every run by replaying it with the same sim the browser runs (`@laststint/sim`, see [sim-api.md](sim-api.md)). The client sends its calls, never a score.

- **Base URL.**
  - Production: the Worker's URL (set `VITE_API_BASE` in the web app).
  - Local dev: Vite proxies `/api` to `wrangler dev` on port 8787 (see [Local development](#local-development)).
- **Format.** JSON everywhere. Dates are `YYYY-MM-DD`.
- **Errors.** `{ error, detail? }` with:
  - `400` `bad-request`, or a verification code (see [Rejections](#rejections))
  - `404` `no-daily` / `no-run` / `no-race`
  - `409` `already-submitted`
  - `429` `rate-limited`
  - `503` `model-changed`

## The game's calls, in order

1. **Make a player ID once.** Store `crypto.randomUUID()` in `localStorage` as `anonId`; it is the player's only identity (no accounts).
2. **Get the daily.** `GET /api/daily?date=<the player's local date>`.
3. **Load the race.** `GET modelUrl` (immutable, so the browser caches it).
4. **Check for a run already played today.** `GET /api/runs/:date/:anonId`. A `200` means show the results screen; a `404` means play.
5. **Play.** Use `initRun(model, seed, { decisions: [] })`, then follow [sim-api.md](sim-api.md).
   - Pause and start grading **straight after** the lap before a moment.
   - At the pause, once the grade is ready and **before** answering, call `claimGrade(run, moment, grade)` and keep the result.
   - Answer each decision moment with `answerMoment()`.
6. **Submit.** `POST /api/runs` with `run.decisions` and the kept grades.
7. **Show the results.** Use the response, plus `GET .../stats` and `GET .../leaderboard` for the post-race screens.

## Endpoints

### `GET /api/daily?date=YYYY-MM-DD`

Today's race for the player's **local** date. A date is playable while it is "today" somewhere on Earth (UTC−12 to UTC+14), so every player gets a new race at their own midnight. A date that isn't playable yet returns `404 no-daily`.

```json
{
  "date": "2026-10-27",
  "number": 1,
  "raceId": "abu-dhabi-2021",
  "seed": 2128060267,
  "side": "HAM",
  "modelUrl": "https://…/api/races/abu-dhabi-2021?h=4d4b36be…",
  "modelHash": "4d4b36be…"
}
```

- `number` is the puzzle number for the share text ("Pit Wall #12").
- `side` is the driver the player runs. It is the same as `model.userSide`.
- `503 model-changed` means the race file was rebuilt after this day was scheduled. The day can't be played; this needs a fix on our side.

### `GET /api/races/:id`

A race model (schema v9). Requested through `modelUrl` (with `?h=<hash>`), it is cached for a year. Without the hash, it is cached for 5 minutes.

### `POST /api/runs`

```json
{
  "date": "2026-10-27",
  "anonId": "…uuid…",
  "decisions": [ …run.decisions… ],
  "grades": [ …one claimGrade() result per moment… ]
}
```

Each entry of `grades` is `{ momentId, probabilities, real? }`:
- `probabilities` are the moment's option chances, in the moment's option order.
- `real` is the real team's call's chance, present only when the real team took none of the options.

`claimGrade()` (from `@laststint/sim`) builds the entry; don't build it by hand.

**The race plan** (docs/strategy-planner-spec.md). A run that logged a plan at takeover (one `{ kind: "plan" }` call, made at the takeover lap) adds one more entry, `{ momentId: "plan", probabilities }`: each plan's chance, in the order graded (the engineer's plans a, b, c, then `own` if the player built and picked their own). `claimPlanGrade()` builds it. The plan counts as one more call in the score. A run without a plan has no plan entry and no plan grade.

**Before it responds, the server:**

1. Checks the call log.
2. Replays the race to the flag.
3. Checks the grades' shape: one per moment (and one for the plan, if the run has one), one chance per option, each a whole number of the 300 samples. The nightly re-grade also rebuilds the engineer's plans and checks a picked one matches.
4. Scores the run from them, stores it and ranks it.

**Why the game's grades.** Full grading takes about 100 ms, and Cloudflare's free plan allows 10 ms per request. So the server scores from the game's grades, and a nightly job re-grades every run with the full 300 samples. Grading is deterministic, so an honest run always matches. A run whose grades were edited gets its true score overnight, so its score, rank and bands can change the next day.

It returns `201`:

```json
{
  "runId": "…",
  "date": "2026-10-27",
  "number": 1,
  "raceId": "abu-dhabi-2021",
  "score": 70,
  "meanProbability": 0.41,
  "finishPosition": 2,
  "disqualified": false,
  "result": { "order": ["VER", "HAM", "…"], "finishers": ["…"], "disqualified": [], "gaps": { "HAM": 1.2 } },
  "calls": [
    {
      "momentId": "sc-53",
      "lap": 53,
      "chosen": "box-soft",
      "band": "yellow",
      "points": 70,
      "probability": 0.41,
      "best": "box-medium",
      "options": [{ "id": "stay-out", "probability": 0.2, "behindBest": 24, "band": "red" }],
      "real": { "optionId": "stay-out", "probability": 0.2, "band": "red" },
      "matchedReal": false
    }
  ],
  "plan": {
    "chosen": "b",
    "band": "green",
    "points": 100,
    "probability": 0.47,
    "best": "b",
    "options": [{ "id": "a", "probability": 0.16, "behindBest": 31, "band": "red" }]
  },
  "percentile": 63,
  "rank": 120,
  "total": 324
}
```

- **Show these numbers.** They are the server's, and they match what the game computed during the race when the client is honest.
- **`calls`** are in lap order.
  - `band` is the share card's coloured square: green, yellow, orange or red.
  - `real` is the real team's call, graded against the same best option.
- **`percentile`** is the share of the day's runs that scored strictly lower (0–100).
- **`rank`** orders by score, then `meanProbability`, then `finishPosition`, then the earliest submission.
- **`409 already-submitted`.** There is one run per `anonId` per date. Fetch it with `GET /api/runs/:date/:anonId`.
- **Grace period.** A run can be submitted for 6 hours after its date ends everywhere, so a race finished just after midnight still counts.
- **Rate limit.** 10 submissions per minute per IP, then `429`.

#### Rejections

A `400` with one of these codes means the client built the call log wrongly. The checks are listed in [sim-api.md](sim-api.md#server-verification).

| `error` | Usual cause in the UI |
|---|---|
| `invalid-calls` | Calls not made through `decide()` (no `at`), edited, or reordered |
| `missing-answer` | A moment answered without `answerMoment()`, or answered twice |
| `bad-grades` | `grades` missing, or not built with `claimGrade()` for every moment |
| `bad-answer` | A call queued for a moment's lap, or another call made at the pause before the answer |
| `bad-request` | Malformed body, date or `anonId` |

### `GET /api/runs/:date/:anonId`

The same body as the `POST` response, with the standing recomputed now. It is used after a refresh, or to show today's result on return. Returns `404 no-run` if the player hasn't submitted.

### `GET /api/daily/:date/stats`

How everyone played the day. It is cached for 60 seconds, and future dates return `404`.

```json
{
  "date": "2026-10-27",
  "runs": 324,
  "meanScore": 58.5,
  "scores": [{ "score": 0, "runs": 40 }, { "score": 70, "runs": 120 }, { "score": 100, "runs": 164 }],
  "moments": [
    {
      "id": "sc-53",
      "lap": 53,
      "realOptionId": "stay-out",
      "matchedReal": 0.31,
      "options": [{ "id": "stay-out", "label": "Stay out", "share": 0.31 }]
    }
  ]
}
```

- `scores` is the score distribution (one entry per distinct score).
- `matchedReal` is the share of players who made the real team's call.

### `GET /api/daily/:date/leaderboard`

The top 100, cached for 60 seconds.

- The response is `{ date, size, entries: [{ rank, name, score }] }`.
- A signed-in player with a display name shows by it. Everyone else gets a name generated from the player ID, such as "Late Braker 417". The same player always gets the same name, and the ID itself is never shown.
- To mark the player's own row, compare names with `displayName(anonId)`: it's 20 lines in `apps/worker/src/names.ts`, which you can copy.

### Sign-in and profile (docs/auth0-spec.md)

The credential is an ID token: Auth0's when `AUTH0_DOMAIN` and `AUTH0_CLIENT_ID` are set (wrangler vars), else Google's (`GOOGLE_CLIENT_ID`). A Google sign-in through Auth0 (`google-oauth2|<id>`) finds the account made with the old Google button.

| Endpoint | What it does |
|---|---|
| `POST /api/auth` `{ credential, anonId }` | Signs in. It links this browser's anonId to the account (made on first sign-in) and returns `{ playerId, name, email, displayName, favouriteTeam, needsProfile, created, admin }`. The browser adopts `playerId`. `/api/auth/google` is the old name. |
| `POST /api/profile` `{ credential, displayName, favouriteTeam }` | Sets the profile and returns `{ displayName, favouriteTeam }`. The name is 3–20 letters, digits, spaces, `_`, `-` or `.`, unique ignoring case. Errors: 400 `bad-name` / `bad-team`, 409 `name-taken`, 404 `no-account` (sign in first). |
| `GET /api/players/:anonId?today=YYYY-MM-DD` | `{ account, streak }`. `account` is null when signed out; it carries the profile fields above. |

### Versus (docs/versus-spec.md V5)

**Creating and finding a match.**
- `POST /api/versus` with `{ "track": "monza" }` creates a match and returns `201` with the room: `{ code, track, phase: "lobby", seats }`. The `code` is four letters, A–Z without I and O. The track must be one of `VERSUS_TRACKS` (monza, spa, bahrain, suzuka, hungaroring); any other gives `400 bad-track`.
- `GET /api/versus/:code` returns the room (`RoomView`), or `404`.

**Playing.**
- `GET /api/versus/:code/ws` is the match's WebSocket. It goes straight to the match's Durable Object (`VersusRoom`), with no CORS layer.
- The messages are typed in `packages/sim/src/versusProtocol.ts`.
- **Joining:** a player joins with `{ t: "join", name, key? }`. The `key` from `welcome` takes the seat back after a reload or a dropped connection.
- **The car pick:** starts when the second player joins and lasts 30 s. Picks are hidden until both are in.
- **The race:**
  - **Laps:** fixed at 8 s each. Every call reaches both players before the `run` message for the lap it acts on.
  - **Big calls:** they pause both players for up to 14 s. With no answer, the room answers "stay out" (or "hold" in the final laps).
  - **A dropped player:** the room waits 30 s for them, then their driver answers for them.
- **Leaving:** `{ t: "leave" }` mid-race forfeits.
- **The result:** at the flag the room grades both players' calls (`gradeVersus`) and sends `result`.
- **Storage:** a room's race lives in memory only. For the admin page the room keeps its row in `versus_rooms` (phase, players, lap; closed at the flag) and stores each finished match in `versus_matches` (migration 0030).

### `POST /api/events` (player tracking, docs/admin-tracking-spec.md T2)

The web app's anonymous ping, sent fire-and-forget (`fetch` with `keepalive`, `credentials: 'omit'`, `Content-Type: text/plain`; the browser ignores every answer). Body, at most 1 KB of JSON:

```json
{ "anonId": "<uuid>", "kind": "visit" | "start" | "finish", "mode": "daily" | "gauntlet" | "eras" | "versus" | "practice" | "tutorial", "page": "daily" | "gauntlet" | "eras" | "versus" | "tutorial" | "privacy" | "terms" | "credits", "device": "phone" | "tablet" | "desktop", "ref": "instagram.com", "campaign": "x-daily-34" }
```

A start or finish needs `mode`; a visit has none and may have `page` and `ref` (a lower-case domain; anything else, or the site's own host, is stored as none). A visit may also have `campaign`, the `?c=` tag of a link the game's marketing shared (migration 0035, laststint-marketing docs/spec.md §11): a platform prefix (`x`, `rd`, `em`, `dc`, `pr`, `tt`, `ig`), a hyphen, then lower-case words or numbers joined by single hyphens, at most 40 characters (`CAMPAIGN_RE` in `events.ts`). An invalid code is stored as none and the visit is still stored; a start or finish ignores it. The Worker adds the time and Cloudflare's 2-letter country. Never stored: the IP, the user agent, a URL.

| Status | When |
|---|---|
| `204` (empty) | Stored, or dropped by a cap (50 visits and 300 events per anonId per UTC day, 20,000 events in all per UTC day) or a database error |
| `400 bad-request` | Body too large, not JSON, not an object, or a bad field |
| `429 rate-limited` | Over 60 a minute from one IP (`EVENTS_LIMITER`, production only), checked before the body is read |

Events are kept 395 days (about 13 months; the nightly cron deletes older ones). The counts are approximate and can be spoofed: the endpoint is public.

### `GET /api/internal/overview` (the marketing Worker, laststint-marketing docs/spec.md §11.4)

A machine read for the marketing Worker's `laststint-data` MCP server: `Authorization: Bearer <INTERNAL_READ_KEY>` (a secret, `wrangler secret put INTERNAL_READ_KEY`; compared in constant time). Answers the admin Overview (`GET /api/admin/overview`) without `recent`.

| Status | When |
|---|---|
| `200` | The Overview, no recent players |
| `401 bad-key` | No `Authorization: Bearer`, or the wrong key |
| `429 rate-limited` | `RUNS_LIMITER` (key `internal:<ip>`), when bound |
| `503 internal-off` | `INTERNAL_READ_KEY` is not set |

### `GET /api/announcement`

`{ announcement: { id, text, tone, endsAt, createdAt } | null }`: the banner under the top bar (`tone` is `info` or `warning`; `endsAt` null means until cleared). One at a time; admins set it (below).

### `GET /api/health`

`{ ok, queueDays }`: how many consecutive days, from today (UTC), have a race scheduled.

## Admin

For the people running the game (`apps/worker/src/admin.ts`, the website's `/admin` page). Every request sends the admin's ID token (Auth0's, or Google's without Auth0 set up) as `Authorization: Bearer <token>`. The token must verify (the issuer's keys, our client ID, not expired), its email must be verified, and the email must be in `ADMIN_EMAILS` (`apps/worker/wrangler.jsonc` vars, comma-separated). Otherwise: 401 `sign-in-required` / `bad-credential`, or 403 `not-admin`.

| Endpoint | What it does |
|---|---|
| `GET /api/admin/me` | `{ admin: true, email, sub }` |
| `GET /api/admin/races` | The playable races (those with decision moments): id, name, userSide, rival, moments, seed, hash |
| `GET /api/admin/schedule?from&to` | Days from a week ago to 60 days ahead (default): date, number, raceId, runs, and `current` (the day still pins the race file's hash) |
| `POST /api/admin/schedule` `{ from, days, raceId? }` | Schedules the dates that aren't scheduled yet, rotating the playable races (or always `raceId`), numbered on from the last day |
| `POST /api/admin/day` `{ date, raceId }` | Sets a day's race (a new day, or one with no runs: 409 `day-has-runs` otherwise) |
| `POST /api/admin/repin` | Re-pins today's and later days to their race file's current hash; days with runs are left as they are |
| `POST /api/admin/runs/clear` `{ date }` | Deletes the admin's own runs on that day (every browser linked to their Google account), to play it again |

### Admin page v2 (docs/admin-v2-spec.md)

Same admin check. Every change is written to the audit log (`admin_log`, migration 0030), including the schedule, day, re-pin and clear-run calls above and ticket create, status change and delete.

| Endpoint | What it does |
|---|---|
| `GET /api/admin/today` | Today's and tomorrow's daily, `queue: { days, low, warnUnder }` (low under 7), the stale days (today on, pinned to an old race file), and today's runs: `{ total, verified, corrected, unverified }` (unverified: not checked yet, or the check couldn't grade it) |
| `POST /api/admin/announcement` `{ text, tone?, endsAt? }` | Sets the banner (1-280 characters; replaces the current one) |
| `POST /api/admin/announcement/clear` | Clears it |
| `GET /api/admin/eras` | Every era (play order) with `releasedAt`, `status` (`coming-soon`, `scheduled`, `released`), its published count and its races: position, published, attempts and players |
| `POST /api/admin/eras/race` `{ raceId, published }` | Publishes or unpublishes a race. 409 `era-released` when unpublishing a race of a released or scheduled era |
| `POST /api/admin/eras/release` `{ eraId, at, confirm? }` | `at`: `'now'`, a date (midnight UTC) or an ISO time. 409 `too-few-races` under 10 published races. `at: null` clears the release (back to Coming soon) and needs `confirm: true` (409 `confirm-needed`), as does moving a released era to a later date (it leaves players until then) |
| `GET /api/admin/runs?date&player&mode` | Runs newest first, 200 at most: daily runs, Gauntlet runs and submitted Eras attempts. `date` defaults to today unless `player` (a name, email, player ID or anonId) is given |
| `GET /api/admin/runs/:mode/:id` | One run with its calls and grades (a Gauntlet run: its rounds) |
| `POST /api/admin/runs/reverify` `{ mode, id }` or `{ date, mode? }` | Sets `verified = 0` on one run, or every run submitted that day (UTC) in every mode, or just `mode`, for the nightly check: `{ marked }` |
| `POST /api/admin/runs/delete` `{ id }` | Deletes a daily run and its calls |
| `GET /api/admin/players/:id` | A player's page: the account, linked browsers, streak (worked out from the days played), the days, and their runs |
| `POST /api/admin/players/:id/name` `{ displayName }` | Sets the leaderboard name, or `''` to clear it (400 `bad-name`, 409 `name-taken`) |
| `POST /api/admin/players/:id/hide` `{ hidden }` | Hides the player from (or shows them on) the daily, Gauntlet and Eras leaderboards. They still play and their runs count for them |
| `GET /api/admin/versus` | `{ matches, rooms }`: the last 100 finished matches, and the rooms open now (changed in the last 2 hours) |
| `GET /api/admin/stats` | Daily (players a day for 30 days, the share not disqualified, the mean score, the most-missed calls of the last 7 days), Gauntlet (started, rounds survived, best run), Eras (attempts, stars and players per era), Versus (matches a day) and accounts (sign-ups a day, the share of recent players signed in) |
| `GET /api/admin/overview` | The Overview (docs/admin-tracking-spec.md T4): unique players today, 7 and 30 days (with and without an account, new and returning, visitors), the visit → start → finish funnel per mode (a cohort of visitors, events only), per-mode players and plays, a 30-day trend (event numbers `null` before tracking began), countries, devices and referrers, the 200 most recently seen players, and `campaigns` (the last 30 days, per `?c=` code: visitors, those of them who started, those who also finished; top 50 by finishers then visitors). `trackingFrom` is the oldest event kept |
| `ANY /api/admin/marketing/*` | The Marketing tab (laststint-marketing docs/spec.md §11.7): after the admin check, forwarded to the marketing Worker's `/admin/*` (same path and query) over the `MARKETING` Service Binding with `X-Mkt-Proxy-Secret` (`MARKETING_PROXY_SECRET`) and `X-Mkt-Admin` (the admin's email); never the browser's `Authorization`. Its status and JSON come back as they are (an image from `/media/*` too). `503 marketing-off` without the binding or the secret, `400 bad-request` for a path outside `[A-Za-z0-9/_-]` or a body over 64 KB, `502 marketing-down` when it fails or answers something else. A POST, PATCH or DELETE that succeeds is logged as `marketing` (`{ method, path }`) |
| `GET /api/admin/log?action&before` | The audit log, newest first, 200 at a time (`before`: an id, for the next page) |

### Tickets

The game-change ticket tracker (`apps/worker/src/tickets.ts`, the admin page's Tickets tab at `/admin/tickets`), on the same admin check as above. A ticket is `{ id, title, description, category, status, notes, source, createdBy, assignee, createdAt, updatedAt, completedAt }`; times are Unix milliseconds. `assignee` is an admin's email (one of `ADMIN_EMAILS`, 400 otherwise) or `''` for unassigned; the page's Pick up sends `{ assignee: <you>, status: 'in_progress' }` for an open ticket.

| Endpoint | What it does |
|---|---|
| `GET /api/admin/tickets` | `{ tickets, admins, me }`: every ticket, newest first; the admins a ticket can be assigned to; the caller's email |
| `POST /api/admin/tickets` `{ title, category, description?, status?, notes?, source?, assignee? }` | `201 { ticket }`. `createdBy` is the admin's email |
| `PATCH /api/admin/tickets/:id` `{ any of those fields }` | `{ ticket }` |
| `DELETE /api/admin/tickets/:id` | `{ ok: true }` |

- **Fields.** `category` is `bug`, `feature`, `ui`, `content`, `question` or `other`; `status` is `open` (the default), `in_progress` or `done`. The title is trimmed and can't be empty. Lengths: title 200, description and notes 10,000, source 500 characters. Any other field is refused.
- **`completedAt`** is set when a ticket becomes `done` (kept while it stays done) and cleared when it leaves `done`.
- **Errors.** `400 invalid` (with a `detail`), `400 bad-json`, `400 bad-id` (the id must be a positive integer), `404 not-found`, `413 too-large` (over 64 KB), `415 bad-content-type` (send `application/json`). The admin check comes first, so a signed-out call always gets 401.

## Operations

| Task | Command (from the repo root) |
|---|---|
| Run the Worker locally | `pnpm --filter @laststint/worker dev` (port 8787; regenerates the race bundle first) |
| Create local tables | `pnpm --filter @laststint/worker migrate:local` |
| Schedule dailies | `pnpm --filter @laststint/worker schedule --local --days 7` (`--remote` for production; `--race <id>`, `--from <date>`, `--dry-run`) |
| Play a daily against a Worker | `pnpm --filter @laststint/worker smoke --url http://localhost:8787` |
| Test | `pnpm --filter @laststint/worker test` (runs in workerd with a local D1) |
| Seed the ticket tracker | `pnpm --filter @laststint/worker tickets:seed:local` (`tickets:seed:remote` for production), after `migrate:local` / `migrate:remote`. Loads `apps/worker/data/tickets.json`; tickets whose title is already there are skipped, so it's safe to run again |
| Rebundle races after `pipeline build` | `pnpm --filter @laststint/worker races` (CI fails if the bundle is stale) |

**Scheduling.**
- Only races that have approved decision moments **and** a G1 pass or borderline in `docs/g1-report.md` can be scheduled.
- Each date gets a random seed, the next puzzle number, and the race model's SHA-256.
- A rebuilt race file doesn't change days already scheduled: the Worker refuses to serve a day whose model hash no longer matches.

**Queue check.**
- A cron runs at 09:00 UTC and checks how many days are scheduled ahead.
- It logs a warning under 7 days and an error when tomorrow is missing.
- If the `ALERT_WEBHOOK` secret is set (`npx wrangler secret put ALERT_WEBHOOK`, a Discord or Slack webhook URL), it posts the same message there.

## Local development

```sh
pnpm --filter @laststint/worker migrate:local          # once
pnpm --filter @laststint/worker schedule --local --days 7
pnpm --filter @laststint/worker dev                    # Worker on :8787
pnpm --filter @laststint/web dev                       # Vite on :5173, proxies /api
```

Local D1 data lives in `apps/worker/.wrangler/` (git-ignored).
