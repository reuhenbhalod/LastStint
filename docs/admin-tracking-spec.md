# Admin: player tracking and the new layout

**Status:** decided by the owner (Dec 2, 2026). Built on the `admin-tracking` branch from
`origin/main` (d281695), tested on localhost. Ships as one PR; the owner merges, then deploys
with migration 0034 on the production database in the same deploy.

The game is published, and the admin page only knows about people who finished something the
server stores (a daily run, a Gauntlet run, an Eras attempt). Anyone who opens the site and
leaves, starts a race and quits, plays the tutorial, or plays without signing in and never
submits is invisible. The owner shares the link personally and wants to see who comes, from
where, and how far they get.

This spec adds a small anonymous event ping from the web app, an **Overview** landing page that
counts players (with or without an account), and a cleaner admin page with grouped tabs and one
set of shared components.

## Goals

1. **Count everyone who plays**, signed in or not, today, over 7 days and over 30 days.
2. **See the funnel:** site opened → race started → race reached the flag, per mode.
3. **See where players come from:** country, device class and the referring site's domain.
4. **Keep history:** numbers from before tracking still come from the stored runs.
5. **A cleaner admin page:** an Overview first, tabs in three groups, the same cards, tables,
   headings and spacing on every page, usable at phone width.
6. **Never break the game:** the ping is fire-and-forget; the game behaves the same if it fails.

## Decisions (owner, final)

- **D1. Tracking = plays + visits + funnel.** The web app sends three events:
  - `visit`: the site was opened (once per page load, not on `/admin`).
  - `start`: a race started, with its mode.
  - `finish`: a race reached the flag, with its mode.

  Modes: `daily`, `gauntlet`, `eras`, `versus`, `practice`, `tutorial`. Each event stores the
  browser's anonId, the UTC time and day, the country from Cloudflare (`request.cf.country`), a
  device class (phone, tablet or desktop) and, on a visit, the referrer's **domain only** (for
  example `instagram.com`, `t.co`, or none). An anonId is resolved to its account through
  `player_ids` when it's linked. **Never stored:** IP addresses, user agents, full URLs. The
  browser keeps working if the ping fails. Visits are deduped (one per page load), and the
  server caps events per anonId per day. New migration **0034**.
- **D2. Admin layout:** a new **Overview** landing page and grouped tabs:
  - **Players:** Overview, Players, Runs, Versus, Stats.
  - **Content:** Today, Schedule, Eras.
  - **Support:** Tickets, Log.

  Old admin URLs keep working. Every admin page uses the same cards, tables, headings and
  spacing, and works at phone width. (Where Stats goes is this spec's call: see T7.)
- **D3. Overview shows:**
  - unique players today, 7 days and 30 days, with and without an account
  - visitors
  - new and returning players
  - the funnel (visit → start → finish) per mode
  - per-mode usage
  - a daily trend for the last 30 days
  - countries, devices and referrers
  - a list of recent players (anonymous or account), each with a short ID or display name,
    first seen, last seen and plays per mode

  Players who never signed in are counted and listed. Numbers from before tracking still come
  from `runs`, `survivor_runs`, `era_attempts` and `versus_matches`. The page says the date
  visit and funnel tracking starts from.
- **D4. Ships as a PR and a deploy** once every check passes. The owner merges; the branch is
  not pushed by the build agents.
- **Daily and Gauntlet stay frozen.** No race file, golden or grade changes. Tracking only reads
  the game's state; it never changes it.
- **Everything admin is checked on the server**, through `requireAdmin` as today. The ingest
  endpoint is public and needs no sign-in.

---

## T1. Data model: migration 0034

`apps/worker/migrations/0034_events.sql`. It only adds a table and indexes; no existing row
changes.

```sql
-- Player tracking (docs/admin-tracking-spec.md T1): what the web app reports. A visit (the site
-- opened), a race start and a race finish, per mode. Anonymous: the browser's random anonId
-- (resolved to an account through player_ids when the admin page reads it), never an IP
-- address, user agent or URL. Additive only.
CREATE TABLE events (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       TEXT NOT NULL,             -- ISO time (UTC), set by the Worker
  day      TEXT NOT NULL,             -- YYYY-MM-DD (UTC), substr(at, 1, 10)
  anon_id  TEXT NOT NULL,             -- the browser's anonId (a UUID)
  kind     TEXT NOT NULL,             -- visit / start / finish
  mode     TEXT,                      -- daily / gauntlet / eras / versus / practice / tutorial;
                                      -- NULL on a visit
  page     TEXT,                      -- a visit's landing page: daily / gauntlet / eras / versus /
                                      -- tutorial / privacy / terms / credits; NULL otherwise
  country  TEXT,                      -- Cloudflare's 2-letter country (or XX / T1), NULL if none
  device   TEXT NOT NULL,             -- phone / tablet / desktop
  referrer TEXT                       -- a visit's referring domain ("instagram.com"), NULL if none
);

CREATE INDEX events_day ON events (day, kind, mode);
CREATE INDEX events_anon ON events (anon_id, day);

-- Events stored per UTC day, kept by a trigger, so the global daily cap (T2) is one primary-key
-- read instead of a COUNT over the day's rows.
CREATE TABLE event_days (
  day  TEXT PRIMARY KEY,
  n    INTEGER NOT NULL
);

CREATE TRIGGER events_count AFTER INSERT ON events BEGIN
  INSERT INTO event_days (day, n) VALUES (NEW.day, 1)
    ON CONFLICT (day) DO UPDATE SET n = n + 1;
END;
```

- **No player column.** An anonId is resolved when the admin page reads it, not when the event
  is written. A browser that signs in later then counts as the account for its earlier events
  too, the same way `runs` work today.
- **`page`, not a URL:** only the name `routeOf` already gives a path (`apps/web/src/App.tsx`).
- **Retention (production only):** the nightly cron (`scheduled` in `apps/worker/src/index.ts`)
  deletes events older than `EVENTS_KEEP_DAYS = 395` days (about 13 months;
  `DELETE FROM events WHERE day < ?`, and the same for `event_days`).
  - One constant in `apps/worker/src/events.ts`, used by the cron and its test. The privacy copy
    (T6) says "about 13 months"; a worker test reads `Legal.tsx` (`?raw`) and checks the copy
    still says it, and that 395 days is within 13 months ± 1 week.
  - The delete runs in its own `try/catch` inside `ctx.waitUntil`, next to `checkQueue`, so a
    failure is logged and never stops the queue check.
  - Staging has no cron (`"crons": []`), so retention only runs in production.

## T2. The ingest endpoint

`POST /api/events` in a new `apps/worker/src/events.ts` (`registerEvents(app)`), registered in
`index.ts` next to the other public routes.

- **Body:** at most 1 KB of JSON, read with `c.req.text()` (the browser sends it as
  `text/plain`, see T3), then `JSON.parse`:

  ```ts
  interface EventPing {
    anonId: string;              // isAnonId (UUID)
    kind: 'visit' | 'start' | 'finish';
    mode?: Mode;                 // required for start/finish, absent on a visit
    page?: VisitPage;            // visits only
    device: 'phone' | 'tablet' | 'desktop';
    ref?: string;                // visits only: a domain
  }
  ```

- **Order:** the rate limiter is checked first, before the body is read (as `RUNS_LIMITER` is
  on `/api/runs`), then the body size, then the JSON, then the fields.
- **Validation (400 `bad-request` on any failure, nothing stored):**
  - The body must parse to a JSON object (not an array, string, number or null).
  - The anonId must pass `isAnonId`, and `kind`, `mode`, `page` and `device` must be strings of
    at most 20 characters and in their lists.
  - A start or finish has a mode; a visit has none.
  - `ref` must be lower-case `^[a-z0-9-]+(\.[a-z0-9-]+)+$` and at most 100 characters (so a path,
    port or query can never be stored). Otherwise it's dropped (stored NULL), and the event is
    still kept. A `ref` that is one of the site's own hosts (the hosts of `WEB_ORIGIN`, with a
    leading `www.` removed) is also stored NULL: the custom domain and the `workers.dev` address
    would otherwise refer each other.
  - Unknown fields are ignored.
  - **Origin:** the Worker doesn't enforce CORS on the server (a request from an origin that
    isn't allowed still runs; the browser just can't read the answer). An event from such an
    origin is stored like any other; the caps below bound it.
- **Country:** `countryOf(c.req.raw)` reads `request.cf?.country`. It keeps the value only if it
  matches `^[A-Z0-9]{2}$`, else NULL (local dev and tests have no `cf`).
- **Time:** `at` and `day` come from `Date.now()` on the Worker (the flows' test clock applies);
  the client sends no time.
- **Caps:**
  - at most **50 visits** and **300 events of any kind** per anonId per UTC day (counted with
    `events_anon`)
  - at most **`EVENTS_PER_DAY = 20000` events in all** per UTC day (read from `event_days`, one
    primary-key row). 20,000 is far above today's traffic and bounds the table at about 8 million
    rows over the retention period.
  - The caps and the insert are **one statement**, so concurrent pings can't overshoot:
    `INSERT INTO events (...) SELECT ?, ?, ... WHERE COALESCE((SELECT n FROM event_days WHERE
    day = ?), 0) < ? AND (SELECT COUNT(*) FROM events WHERE anon_id = ? AND day = ?) < 300 AND
    (? <> 'visit' OR (SELECT COUNT(*) FROM events WHERE anon_id = ? AND day = ? AND kind =
    'visit') < 50)`. `meta.changes` says whether it was stored.
  - over a cap: answer **204** without storing (a spammer learns nothing). Reaching the global cap
    logs one `console.error` per isolate per day ("events: daily cap reached").
- **The numbers are approximate and can be spoofed.** The endpoint is public and needs no
  sign-in, so anyone can post made-up events with random anonIds (any UUID passes `isAnonId`,
  so the per-anonId caps only stop a careless client). The per-IP limiter and the global daily
  cap bound the damage; they don't make the numbers trustworthy. The Overview says so in its
  footnote.
- **Rate limit:** an optional `EVENTS_LIMITER` (`RateLimit`) binding, keyed by
  `cf-connecting-ip` like `RUNS_LIMITER`, allows 60 a minute. It's checked before the body is
  read.
  - Over the limit: 429 `rate-limited`.
  - The IP is used by the limiter for that moment only and is never written by the app.
  - Set in `wrangler.jsonc` top-level `ratelimits` with a namespace of its own,
    `namespace_id` `"4103"` (`"4101"` is `RUNS_LIMITER`; `"4102"` is kept for the staging
    `RUNS_LIMITER` example in the staging comment). Staging keeps `ratelimits: []`, and the code
    skips the limiter when it's unbound. The worker tests run with the binding (they read
    `wrangler.jsonc`), so they send each request from its own IP.
- **Success:** 204, empty body.
- **CORS:** the existing `/api/*` CORS middleware applies unchanged. A `text/plain` POST is a
  simple request, so `fetch` needs no preflight, and the response is never read. `fetch` is
  sent with `credentials: 'omit'`, so the response needs no `Access-Control-Allow-Credentials`
  (T3).
- **Never fails the app:** the client ignores every answer (T3). The Worker wraps the insert so
  a database error is logged (`console.error`) and answered 204, never 500. The page doesn't
  care either way.

## T3. What the web app sends, and from where

**New file `apps/web/src/data/track.ts`** (pure helpers plus one sender). It imports `apiUrl`
from `apps/web/src/api.ts` and `anonId` from `apps/web/src/data/player.ts`.
- `deviceClass(nav, screen)`:
  - **tablet:** an iPad, Android without "Mobile", or a Mac with `maxTouchPoints > 1` (iPadOS
    reports as a Mac).
  - **phone:** `Mobi`, iPhone or Android Mobile.
  - **desktop:** anything else.
  - It reads the user agent in the browser only; the UA is never sent.
- `referrerDomain(referrer, ownHost)`:
  - the hostname of `document.referrer`, lower case, a leading `www.` removed
  - null when there's no referrer, it can't be parsed, or it's this site (`location.hostname`)
- `send(ping)`:
  - primary: `fetch(apiUrl('/api/events'), { method: 'POST', body, keepalive: true,
    credentials: 'omit', mode: 'cors', headers: { 'Content-Type': 'text/plain' } }).catch(() => {})`.
    Production web and API are on different origins, and `sendBeacon` always sends credentials,
    so a beacon would log a CORS error on every ping (the response has no
    `Access-Control-Allow-Credentials`).
  - fallback: `navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' }))`, only when
    `fetch` is missing or throws synchronously.
  - the whole thing in `try/catch`, and deferred with `queueMicrotask` (or a timeout when that's
    missing): it **never throws, never blocks** rendering or a click, and is never awaited.
  - **Skipped in a dev build pointed at a remote API** (`import.meta.env.DEV` and
    `VITE_API_BASE` set, i.e. `pnpm dev:live`): `localhost:5173` is always in the Worker's CORS
    list, so the owner's local play against production would count as real players. Plain
    `pnpm dev` (proxy to the local Worker) still sends, so S3's local check can see the events
    (see "Review notes" for why the reviewer's blanket `DEV` skip isn't used).
- `trackVisit(page)`:
  - once per page load (a module flag), skipped for `page === 'admin'`
  - sends `{ anonId: anonId(), kind: 'visit', page, device, ref }`
- `trackRace(kind, mode)`: sends a start or finish with `anonId()` and the device.

**Where it's called:**

| Event | Where | Rule |
|---|---|---|
| visit | `apps/web/src/main.tsx`, before `render` | `trackVisit(routeOf(location.pathname).page)`. Outside React, so StrictMode can't double it |
| start / finish: Daily and practice | `Game` in `App.tsx` | `useRaceTracking(mode, game.state?.phase)`; mode is `'daily'` when the race's `source` is `'live'`, else `'practice'` (the no-daily fallback and `?race=` practice) |
| start / finish: Gauntlet | `screens/Survivor.tsx` | `useRaceTracking('gauntlet', phase)` |
| start / finish: Eras | `eras/EraRace.tsx` | `useRaceTracking('eras', phase)` |
| start / finish: tutorial | `screens/Tutorial.tsx` | `useRaceTracking('tutorial', phase)` |
| start / finish: Versus | `screens/Versus.tsx` | `useVersusTracking(view.room?.phase)` |

**New file `apps/web/src/game/useRaceTracking.ts`** (imports `Phase` from
`apps/web/src/state/machine.ts`: `intro | planning | racing | decision | finished | submitting |
results`, and `RoomPhase` from `@laststint/sim`):
- The hooks send from a `useEffect` after the phase change has rendered, never during render.
- **A start is a transition seen on this page load.** A reload mid-race sends nothing; a
  reload on the intro, or "New attempt" in the same page load, then racing again, sends a second
  start. Starts therefore count race starts per page load, not distinct races.
- `raceEvent(prev, next)` (pure) returns:
  - `'start'` when the phase goes from `intro` or `planning` into `racing`
  - `'finish'` when it goes from `racing` or `decision` into `finished`
  - else null
- The hook keeps the previous phase in a ref and sends on a transition it sees. A race restored
  mid-way after a reload starts in `racing` or `results` with no previous phase, so it sends
  nothing (no double counting).
- `versusEvent(prev, next)`: `'start'` from `pick` into `race`, `'finish'` from `race` into
  `grading` or `done`.

## T4. The admin API

`GET /api/admin/overview` in a new `apps/worker/src/adminOverview.ts`, behind `requireAdmin`,
with every query in one `db.batch`. Days are UTC.

**Who counts:**
- **A player key** is the account's player ID when the anonId is linked (`player_ids`), else the
  anonId:

  ```sql
  COALESCE((SELECT player_id FROM player_ids WHERE anon_id = x), x)
  ```

  An account's own ID is linked to itself, so a signed-in browser resolves the same way. The
  lookup is on `player_ids`' primary key (`anon_id`), one index probe per row.
- **`era_attempts.player_id`** is already an account ID or an anonId (Eras keys by player). It
  goes through the same `COALESCE` lookup, so it keys the same way as `runs` and `events`.
- **A player** is a key with any play activity (a start or a finish) in the window.
- **With an account:** the key is in `players`. **Anonymous:** it isn't.
- **Hidden accounts** (`players.hidden = 1`) are counted and listed like any other, with a
  "Hidden" tag in the recent list: hiding only keeps a name off the leaderboards, the person
  still plays.
- **A visitor** is a key with a visit event in the window.
- **What a key is, and isn't** (said on the page in a note under the player tiles):
  - One person on two browsers or devices that aren't signed in counts as two players until they
    sign in on both. Clearing site data makes a new anonId, so a new player.
  - Keys resolve when the page is read. When an anonymous browser signs in later, its earlier
    plays move from "without an account" to "with an account" in past windows too, so past
    numbers can shift.
  - **Distinct-player counts use the union** of the stored tables and the events (below). A
    per-mode "players" figure for Daily, for example, mixes `runs` finishers (all history) with
    event starters (since tracking), while that mode's start and finish counts each come from one
    source. A player count and a play count can therefore come from different sources.

**Play activity (history merged)** is one CTE, `activity(anon, at, mode, kind)`:

| Source | Rows |
|---|---|
| `runs` | `anon_id, created_at, 'daily', 'finish'` |
| `survivor_runs` | `anon_id, started_at, 'gauntlet', 'start'` |
| `survivor_rounds` joined to `survivor_runs` | `anon_id, submitted_at, 'gauntlet', 'finish'` (submitted rounds) |
| `era_attempts` | `player_id, created_at, 'eras', 'start'`, and `player_id, submitted_at, 'eras', 'finish'` when submitted |
| `events` | `anon_id, at, mode, kind` where kind is start or finish |

Then `keyed` adds the player key and the day (`substr(at, 1, 10)`).
- **Distinct counts** (players, new or returning) use the union. An event and a stored row for
  the same play are the same key on the same day, so they don't double count.
- **Play counts** take each mode's authoritative source only, so nothing counts twice:

  | Mode | Starts from | Finishes from |
  |---|---|---|
  | Daily | events | `runs` |
  | Gauntlet | `survivor_runs` | submitted `survivor_rounds` |
  | Eras | `era_attempts.created_at` | `era_attempts.submitted_at` |
  | Versus, practice, tutorial | events | events |

  The Versus row also shows `versus_matches` (matches stored, no player IDs: they count matches,
  never players).
- **The funnel** uses events only, over the last 30 days (from `trackingFrom` when that's
  later), as a **cohort**:
  - visitors: the keys with a visit in the window
  - starters: those visitors with a start (any mode, or the row's mode) in the window
  - finishers: those starters who also have a finish (of the same mode, per row) in the window
  - So every step is a subset of the one before, and no share passes 100%. A key that started
    but whose visit fell outside the window (or was capped) isn't in the funnel; it still counts
    as a player.
  - Per mode: starters and finishers of that mode among the visitors. **Finish rate** =
    finishers ÷ starters of the same row (— when there are no starters).
- **Cost:** every aggregate is computed in SQL once per request (no cache: the page is
  admin-only and opened by hand). New/returning needs each active key's first activity ever,
  which reads the stored tables and `events` once; `events` reads keep the `kind IN ('start',
  'finish')` filter so visits aren't scanned for play activity. `recent` **selects the 200
  keys first** (by last seen), then aggregates plays per mode for those keys only.

**Response:**

```ts
type Mode = 'daily' | 'gauntlet' | 'eras' | 'versus' | 'practice' | 'tutorial';

interface AdminOverview {
  today: string;                       // UTC date
  /** MIN(day) over events: the oldest event kept. Visit and funnel numbers start here (it
   * moves forward once retention deletes old events). null: none yet. */
  trackingFrom: string | null;
  /** Today, 7 days (today and the 6 before) and 30 days. */
  windows: Array<{
    days: 1 | 7 | 30;
    from: string;
    players: number;
    withAccount: number;
    anonymous: number;
    /** First play activity ever falls in the window / earlier. */
    newPlayers: number;
    returning: number;
    visitors: number;
  }>;
  /** Events only, the last 30 days (or since trackingFrom), distinct keys. */
  funnel: {
    from: string;
    visitors: number;
    starters: number;   // any mode
    finishers: number;  // any mode
    modes: Array<{ mode: Mode; starters: number; finishers: number }>;
  };
  /** Per mode, from the authoritative sources above. */
  modes: Array<{
    mode: Mode;
    players7: number;
    players30: number;
    playersAll: number;
    starts30: number | null;    // null: not known for the period (daily starts before tracking)
    finishes30: number;
    matches30?: number;         // versus only
  }>;
  /** The last 30 days, oldest first, every day present. Players come from the stored tables
   * too, so they're zero-filled on every day. Visitors, starts and finishes are events only:
   * null ("not tracked") before trackingFrom, zero-filled from it. */
  trend: Array<{
    date: string;
    players: number;
    withAccount: number;
    visitors: number | null;
    starts: number | null;
    finishes: number | null;
  }>;
  /** Distinct visitors in the last 30 days, top 12 plus "other" (the rest summed). */
  countries: Array<{ key: string; visitors: number }>;   // 'XX'/'T1'/null -> 'unknown'
  devices: Array<{ key: 'phone' | 'tablet' | 'desktop'; visitors: number }>;
  referrers: Array<{ key: string; visitors: number }>;   // null -> 'direct'
  /** The 200 most recently seen players (by any activity, visits included). */
  recent: Array<{
    key: string;
    account: boolean;
    /** Account: display name, else sign-in name; anonymous: '' (the page shows the short ID). */
    name: string;
    /** The generated leaderboard name (names.ts displayName) for an anonymous key. */
    alias: string;
    hidden: boolean;     // an account hidden from the leaderboards
    firstSeen: string;   // ISO, earliest of any activity or visit
    lastSeen: string;
    plays: Record<Mode, number>;   // all time, authoritative sources
    country: string | null;        // latest visit's
    device: string | null;         // latest visit's
  }>;
}
```

- Each part's numbers are computed in SQL. The trend and the zero filling are done in TS.
  `recent` limits to 200 in SQL.
- Leave the Stats endpoint (`GET /api/admin/stats`) as it is (the Stats page stays, see T7).
- **Account Stats' "signed in share":** stays on the Stats page; the Overview's withAccount and
  anonymous are its broader replacement.

## T5. The admin UI

### Grouped tab nav (AdminPage.tsx)

`TABS` gets a `group` and becomes:

| Group | Tab | URL | Page |
|---|---|---|---|
| Players | Overview | `/admin` | `OverviewPage.tsx` (new) |
| Players | Players | `/admin/players` | `PlayersPage.tsx` |
| Players | Runs | `/admin/runs` | `RunsPage.tsx` |
| Players | Versus | `/admin/versus` | `VersusAdminPage.tsx` |
| Players | Stats | `/admin/stats` | `StatsPage.tsx` |
| Content | Today | `/admin/today` | `TodayPage.tsx` |
| Content | Schedule | `/admin/schedule` | in `AdminPage.tsx` (moved to `SchedulePage.tsx`) |
| Content | Eras | `/admin/eras` | `ErasAdminPage.tsx` |
| Support | Tickets | `/admin/tickets` | `TicketsPage.tsx` |
| Support | Log | `/admin/log` | `LogPage.tsx` |

**Old URLs:**
- every `/admin/<tab>` keeps its page, and `/admin/stats` stays
- `/admin` was Today and is now the Overview; Today is one click away, and the Overview's health
  card (below) keeps its warnings in view
- `/admin/overview` is an alias: `history.replaceState` to `/admin`, run in a `useEffect` in
  `AdminPage` (never during render)
- an unknown `/admin/<x>` opens the Overview (was Today)
- `adminTab()` handles all of this and is unit tested. Today it is
  `/^\/admin\/([a-z]+)\/?$/` with `t.id !== 'today'` excluded and `/admin` or an unknown path
  mapping to `'today'`. It changes: `/admin/today` becomes a real tab (the `today` exclusion
  goes), `/admin`, `/admin/`, `/admin/overview` and unknown paths map to `'overview'`.
- The Today entry in `TABS` changes its `href` from `/admin` to `/admin/today`; Overview takes
  `href="/admin"`.
- **Other links to `/admin`** (grepped): `components/AccountBar.tsx` (the Admin link and menu
  item, and their tests in `AccountBar.test.tsx` and `e2e/flows/account.spec.ts`) stay
  `/admin`, which now lands on the Overview. The e2e specs that open `/admin` meaning Today
  (`admin-today`, `admin-audit`, `shots`, `e2e/admin.spec.ts`, `e2e/admin-tabs.spec.ts`,
  `flows/admin.spec.ts`) move to `/admin/today`. The Worker's queue-alert text
  (`apps/worker/src/ops.ts`) and the tickets code have no admin link; `docs/api.md` mentions
  the `/admin` page only by name.

**The nav:**
- One `<nav aria-label="Admin">` (the e2e specs find it by that name).
- Each group is a `<div role="group" aria-labelledby>` with a small eyebrow label ("Players",
  "Content", "Support") and its tab links (`aria-current="page"` on the open one, as today).
- **Desktop (`sm` and up):** one row, the groups separated by a thin rule, scrolling sideways
  if it must (the existing keep-in-view effect stays).
- **Phone:** one row per group: the label on the left, its links wrapping beside it. Every tab
  stays in view; no sideways scroll.
- The group labels aren't links or buttons (no new controls for the coverage guard).

### Shared components (new `apps/web/src/admin/kit.tsx`, plus `ui.ts`)

`Notice.tsx`'s `ErrorLine`, `NoteLine` and `useAction` stay where they are. `Tile` and
`Heading` move to `kit.tsx`, and `Notice.tsx` re-exports them so imports keep working.

- **`PageHeader({ title, sub?, right? })`:**
  - the page's only `<h1>` (`disp text-[22px]`), an optional muted line under it, and actions
    on the right (Refresh)
  - every page starts with it
  - the h1 text stays the page's current heading (Today, Daily schedule, Eras, Runs, Players,
    Versus, Stats, Tickets, Log), so the e2e heading checks keep passing
- **`Section({ title, right?, children })`:** a `card` with an `<h2>` (`text-[16px]
  font-semibold`) and a 12 px gap. Each block of a page is one section.
- **`StatGrid` + `Tile`:** `dl` with `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3`. A tile
  keeps the `div > dt + dd` shape (the e2e `tile()` helper reads `dl > div … dd`), with an
  optional `sub` line (for example "4 with an account · 9 without").
- **`DataTable({ head, rows, text?, empty? })`:** StatsPage's `Table` moved here unchanged
  (left-aligned first and text columns, right-aligned tabular numbers, scrolls sideways inside
  its rounded border on a phone), plus an `empty` text (default "None yet.").
- **`Loading` and `Empty`:** the muted 14 px lines every page writes by hand today.
- **`Bars({ data, series })`:** a small CSS bar chart (no new library) for the trend.
  - One bar a day, stacked by series, each bar's `title` giving the day and its numbers.
  - It sits above a `<details><summary>Show as a table</summary>` with the same numbers in a
    `DataTable`, so the numbers can be read and checked.
  - Colours come from `var(--you)` and a muted mix.
- **Spacing:** `main` keeps `max-w-6xl px-4 sm:px-6`. Every page is
  `flex flex-col gap-5` → PageHeader → Sections, with 16 px text minimum on inputs (already in
  `ui.ts`).

**Every page is moved onto the kit** (same data, same controls, same labels): Today, Schedule,
Eras, Runs, Players, Versus, Stats, Tickets, Log. That means:
- the hand-written headings, error boxes and tiles are replaced
- PlayersPage's inline summary tiles become `Tile`s
- the Schedule block in `AdminPage.tsx` moves to `SchedulePage.tsx`

No control is added, removed or renamed on those pages, so their e2e specs keep working
(updated only where a heading level or wrapper changes a locator).

### The Overview (/admin)

From top to bottom:

1. **PageHeader** "Overview", with Refresh. The sub line reads:
   - with tracking: "UTC days. Visits and the funnel are counted from <trackingFrom>; plays
     before then come from stored runs."
   - without (`trackingFrom` null): "UTC days. Visits and the funnel start with the first
     visit after this update; plays come from stored runs."
2. **Health card:** from `GET /api/admin/today`, which already exists.
   - today's race (#number and name)
   - days queued (warning under 7, as on Today)
   - stale days, if any
   - an "Open Today" link (`/admin/today`)

   If that call fails, the card shows the error line and the rest of the page still loads.
3. **Players:** three `StatGrid` rows, "Today (UTC)", "7 days" and "30 days". Each has:
   - Players (sub: "N with an account · M without")
   - Visitors (sub "since <trackingFrom>" when the window starts earlier)
   - New
   - Returning

   A muted note under the rows: "A player is one browser. Someone on two devices who hasn't
   signed in on both counts twice, and an earlier anonymous browser moves to 'with an account'
   once it signs in. Events are sent by the browser, so they're approximate."
4. **Daily trend (30 days):** `Bars` of players per day, stacked with an account and without,
   with the table fallback (date, players, with an account, visitors, starts, finishes). Days
   before `trackingFrom` show "not tracked" ("—") for visitors, starts and finishes.
5. **Funnel (30 days, events):**
   - three tiles: Visitors → Started a race → Reached the flag, each step with its share of
     the step before (the cohort in T4, so never over 100%), labelled "of visitors" and "of
     starters"
   - then a `DataTable`: mode, started, finished, finish rate
6. **Modes:** a `DataTable` with mode, players today, 7 days, 30 days, all time, starts (30
   days), finishes (30 days).
   - An unknown start count shows "—", with a footnote: "Daily starts are counted from
     <trackingFrom>."
   - Versus shows "N matches" in the finishes cell's note.
7. **Where from (30 days):** three `DataTable`s side by side on desktop, stacked on a phone.
   - **Countries:** the name from `Intl.DisplayNames` with its code; `unknown` as "Unknown".
   - **Devices.**
   - **Referrers:** `direct` as "Direct or unknown".
8. **Recent players:** filter buttons All, With an account and Anonymous
   (`aria-pressed`), then a `DataTable`:
   - **Player:**
     - an account shows its name and a small "Account" tag
     - an anonymous player shows its alias and its short ID (the first 8 characters, mono),
       with an "Anonymous" tag
   - **First seen and last seen:** `shortDate`.
   - **Daily, Gauntlet, Eras, Versus, Practice, Tutorial:** play counts.
   - **Country, Device.**

   Opening a player and paging:
   - An account's name is a button that opens the existing `PlayerPanel` (as on Players). Its
     accessible name is "Open <name>" (`aria-label`); since the name changes with the data,
     `coverage-exceptions.json` gets a `group` entry (route `/admin`, role button, name
     `open .+`), and the spec presses one. Anonymous rows have no button.
   - 50 rows show, with "Show more" for the rest of the 200.

   **Accessible names the e2e spec presses** (all on `/admin`): the filter buttons "All",
   "With an account", "Anonymous"; "Show more"; "Refresh"; the link "Open Today"; the summary
   "Show as a table"; an account's "Open <name>"; and `PlayerPanel`'s close button (the same
   name `admin-players.spec.ts` presses).

The Versus row, column and filter show whatever the data says: Versus is held back in
production, so its numbers are zero there.

## T6. Privacy

Update `apps/web/src/screens/Legal.tsx`: the constant `UPDATED = '6 November 2026'` becomes
`'2 December 2026'` (the ship date, later if it ships later), and the e2e
`apps/web/e2e/screens/pages.spec.ts` assertion on the privacy page's "Last updated" date
changes from `6 November 2026` to the same date.
- **The intro:** "no ads, no tracking scripts" becomes "no ads, no third-party tracking scripts".
- **"What we keep", a new item after "Your runs":**

  > **Visits and plays:** when the site opens, and when a race starts or reaches the flag, the
  > game notes your random player ID, the mode, the time, your country (worked out by
  > Cloudflare from your connection; the game never writes down your IP address), whether
  > you're on a phone, tablet or computer, and the website that sent you here (its name only,
  > such as instagram.com). This counts how many people play. It isn't shared, and it's deleted
  > after about 13 months.

- **The IP item:** "used for a moment to limit how often runs can be sent" becomes "used for a
  moment to limit how often runs and visit notes can be sent". (The IP is read by the rate
  limiters only; the app never writes it.)
- **"Removing your data":** the copy is unchanged (by email, removed by hand). There's no admin
  deletion tool, so removing a player's events is a **manual step**: the runbook in
  `docs/admin-tracking-runbook.md` gives the SQL (`DELETE FROM events WHERE anon_id IN (SELECT
  anon_id FROM player_ids WHERE player_id = ?) OR anon_id = ?`), run with the runs' removal.

## T7. Where Stats goes

Stats **stays a tab** (`/admin/stats`) in the Players group, restyled on the kit with every
table and tile it has today.
- The Overview holds the headline numbers: players, visitors, the funnel, modes and the trend.
- Stats keeps the detail per mode: daily players and finish share, the most-missed calls,
  Gauntlet rounds and best run, Eras per era, Versus per day, sign-ups per day and the
  signed-in share.
- Nothing is removed, the URL stays, and the e2e Stats checks stay valid. The Overview's Modes
  section links to it ("More per mode on Stats").

## Privacy notes (for the build)

- **Never stored:** an IP, a user agent, a URL or path beyond the `page` enum, or a query string.
- The referrer is a validated domain only; the country is a 2-character code.
- `PRAGMA table_info(events)` is checked in a test to have exactly the T1 columns.
- Console logs in `events.ts` never print the body or the IP.
- The admin Overview shows anonymous players by alias and an 8-character ID only.
- No third-party script or cookie is added. The anonId already exists in `localStorage`.

## Tests

**Worker (`apps/worker/test`):**
- **`events.test.ts`:**
  - a valid visit, start and finish are stored with `day`, `device`, `page` and `referrer`
  - a `text/plain` body is accepted
  - each bad field returns 400 and stores nothing: anonId, kind, mode on a visit, a missing
    mode on a start, page, device, a body over 1 KB, bad JSON
  - a referrer with `/`, `:` or `?`, or upper case, is stored NULL
  - `countryOf` keeps `GB`, and drops `gb`, `GBR` and a missing `cf`
  - the visit cap (the 51st visit of the day: 204, not stored) and the 300 total cap; the next
    UTC day counts again
  - the global daily cap (seeded `event_days.n` at the cap: 204, not stored, one
    `console.error`), and `event_days` counts stored rows only
  - a body that's JSON but not an object (array, string, null) and an over-long field: 400
  - a `ref` equal to a `WEB_ORIGIN` host is stored NULL
  - `EVENTS_LIMITER` saying no returns 429, before the body is read
  - a forced insert error returns 204
  - the `PRAGMA` column check
  - the cron, through the real `scheduled` handler: deletes events older than
    `EVENTS_KEEP_DAYS` and keeps newer ones; a failing delete still runs `checkQueue`
  - the retention copy: `Legal.tsx` says "about 13 months" and `EVENTS_KEEP_DAYS` is within a
    week of 13 months
- **`admin-overview.test.ts`:** seeds runs, Gauntlet runs and rounds, Eras attempts and events
  across days, and covers:
  - an anonId with events and later linked to an account counts once, as the account
  - a never-signed-in player is counted and listed (`account: false`, alias set)
  - windows 1, 7 and 30 days; new and returning
  - visitors only from visit events
  - the funnel per mode, and the cohort: a key with starts but no visit in the window (starters
    would exceed visitors) isn't in the funnel, so no share passes 100%
  - play counts don't double count a Gauntlet start that's both a `survivor_runs` row and an
    event
  - daily `starts30` is null when tracking started inside the window
  - `trackingFrom` is null with no events
  - the trend has 30 days: players zero-filled; visitors, starts and finishes null before
    `trackingFrom` and zero-filled after
  - an Eras attempt by an anonId later linked counts as the account
  - a hidden account is counted and listed with `hidden: true`
  - countries, devices and referrers, with `other`, `unknown` and `direct`
  - `recent` is sorted by last seen and capped at 200
- **`contract.test.ts`:**
  - add `GET /api/admin/overview` to `ADMIN_ROUTES` (29 admin) and `POST /api/events` to the
    public routes (27), so the count reads "all 56 routes: 29 admin, 27 public"
  - the overview is added to the 200 check with `/today`, `/versus` and `/stats`

**Web unit (`apps/web/src`):**
- **`data/track.test.ts`:**
  - `deviceClass`: an iPhone, Android phone and tablet, an iPad, iPadOS as a Mac, desktop
  - `referrerDomain`: none, own host, `www.` removed, a bad URL
  - `trackVisit` sends once per load and never on admin
  - `send` uses `fetch` (POST, `keepalive`, `credentials: 'omit'`, `text/plain`), falls back to
    `sendBeacon` with a `text/plain` blob when `fetch` is missing or throws, doesn't throw when
    both throw, and doesn't send before the current task ends (deferred)
- **`game/useRaceTracking.test.tsx`** (jsdom, the real hooks with `renderHook`):
  - `raceEvent` and `versusEvent` for every transition
  - the hook mounted on a restored `racing` phase, then `finished`... sends nothing for the
    restore (the `EraRace.reload.test.tsx` pattern), and a later `racing` → `finished` sends
    one finish
  - `dailyMode(source)`: `'live'` → `'daily'`, anything else → `'practice'`
- **Caller wiring (e2e):** each site posts a `start` and a `finish` with its mode, checked on
  the mocked `/api/events` in an existing playthrough: Daily (`daily-race.spec.ts`, mode
  `daily`), practice (the same spec family on `?race=` or the no-daily fallback, mode
  `practice`), Gauntlet (`gauntlet.spec.ts`), Eras (`eras-race.spec.ts`), Tutorial (a
  `pages.spec.ts` or tutorial check, if the tutorial race can reach the flag in a spec) and
  Versus (`Versus.tsx`: start and finish asserted through `versusEvent` unit tests plus one
  check on the existing Versus e2e if it plays to the end). Where a playthrough can't reach the
  flag in a reasonable time, the start is asserted and the finish is left to the unit test; the
  report says which.
- **`admin/v2.test.ts` is edited either way** (it imports `TABS` and `adminTab` from
  `AdminPage.js` and asserts `/admin` → `'today'` and `/admin/nope` → `'today'`, which change):
  - `adminTab` for every URL in the T5 table, `/admin/overview`, an unknown path and a trailing
    slash (`/admin` → `'overview'`, `/admin/today` → `'today'`)
  - the tabs' labels and order, and each tab's group
- **`admin/overview.test.ts`:** the page's pure helpers:
  - the funnel shares (with a zero step)
  - a country name (and the fallback to the code)
  - the "since" sub line
  - the short ID and the recent-player filter
- **`App.test.ts`:** `routeOf('/admin/today')` and `routeOf('/admin/overview')` are admin.

**E2E (`apps/web/e2e`):**
- **`screens/adminApi.ts`:**
  - an `overview` state with a fixture: tracking from 2026-11-05, accounts and anonymous
    players, every mode, and countries, devices and referrers
  - `/api/admin/overview` answered
  - type import of `AdminOverview` from `src/admin/v2.ts` (where the web shapes live)
- **New `screens/admin-overview.spec.ts`:**
  - the tiles' numbers and sub lines
  - the tracking date line
  - the health card and "Open Today" followed
  - the trend's "Show as a table" opened, with its rows
  - the funnel and modes rows
  - the where-from tables
  - the recent players: every filter pressed, "Show more" pressed, an account opening
    `PlayerPanel` and closing it
  - Refresh
  - the health call failing shows its error and the rest loads
  - a phone-width check that the page has no horizontal scroll (`scrollWidth <= clientWidth`
    on `document.documentElement`)
- **Updated:**
  - `admin-nav.spec.ts`: `TABS` gets Overview (`/admin`, heading "Overview") and Today
    (`/admin/today`); "an unknown admin path opens the Overview"; new tests for `/admin/overview`
    going to `/admin`, `/admin/stats` still opening Stats, and the three group labels shown
  - `admin-today.spec.ts` and `admin-audit.spec.ts`: open `/admin/today`
  - `admin-access.spec.ts`: an admin lands on the Overview; a non-admin sees no Overview
    heading
  - `e2e/admin-tabs.spec.ts`, `e2e/admin.spec.ts` and the flows `flows/admin.spec.ts`: go to
    Today by its tab or `/admin/today` where they meant Today
  - `pages.spec.ts`: the privacy date
- **Game specs:** the game now posts `/api/events`. The game mocks answer unknown API calls
  404, which the ping ignores. Any spec that asserts the full list of API calls filters out
  `/api/events`. Add one check in `daily-intro.spec.ts` that a visit ping was posted with
  `kind: 'visit'` and no URL or user agent in its body.
- **Coverage guard (`pnpm --filter @laststint/web coverage:guard`):** every new control is
  pressed in a spec:
  - the filter buttons, Show more, Refresh, Open Today, an account row and the details summary
  - a disabled "Loading…" label that flickers gets an exception in `coverage-exceptions.json`
    with its reason, like Players' Refresh

**Screenshots (docs/test-suite-report.md "Screenshots (D6)"):**
- The nav changes on every admin screen, so the `admin-today` shot opens `/admin/today`.
- A new `admin-overview.png` shot (phone and desktop) uses the overview fixture.
- Both baselines are remade in the Playwright Docker image with the D6 command, checked twice
  without `--update-snapshots`, and only `shots.spec.ts-snapshots/*-linux.png` is committed.
- Never commit macOS baselines. **The S6 developer runs the Docker command** (Docker is on the
  build machine). If Docker isn't available or the image can't be pulled, S6 is **not done**:
  the developer stops, leaves the old baselines, and the report says so in "not done". It never
  silently skips, and never commits stale or Mac baselines.
- The D6 table gets the new shot.

**Docs:**
- `docs/api.md` documents `POST /api/events` (public: 204 stored or dropped by a cap, 400
  `bad-request`, 429 `rate-limited`) and `GET /api/admin/overview` (admin section).
- The header comments of `apps/worker/src/index.ts` and `admin.ts` list the new files.
- Any doc that gives the route count (`docs/test-suite-*.md`, CLAUDE.md) changes 54 → 56.
- `docs/admin-tracking-runbook.md`: removing one player's events by hand (T6), and checking the
  events table locally.

## Staged tasks

Each stage ends green on its own checks and is one commit (or a few) on `admin-tracking`.

**S1. Worker: events and the migration.**
- `0034_events.sql`
- `events.ts` (`registerEvents`, `countryOf`, the caps)
- `EVENTS_LIMITER` in `Env` and `wrangler.jsonc`
- the cron retention
- `events.test.ts`, and the contract test for the new public route

*Accepts when:* `pnpm --filter @laststint/worker test` passes, and `migrate:local` applies 0034
on a fresh local D1.

**S2. Worker: the Overview API.**
- `adminOverview.ts` and `registerAdminOverview`
- `admin-overview.test.ts`, and the contract test for the admin route (56 routes)
- `docs/api.md`

*Accepts when:* the worker tests pass, and the numbers in the seeded test match hand counts in
the test's comments.

**S3. Web: sending events.**
- `track.ts`, `useRaceTracking.ts`, and the calls in `main.tsx`, `App.tsx`, `Survivor.tsx`,
  `EraRace.tsx`, `Tutorial.tsx` and `Versus.tsx`
- the unit tests
- the privacy page

*Accepts when:*
- the web unit tests pass
- on localhost (`wrangler dev` with the local D1), opening the site and playing a daily to the
  flag leaves one visit, one start and one finish in `events` (`wrangler d1 execute pitwall-db
  --local`)
- with the Worker stopped, the game plays normally and the console shows no uncaught error

**S4. Web: the kit and the nav.**
- `kit.tsx`, the grouped nav, `adminTab`'s URL map and `SchedulePage.tsx`
- every page moved onto the kit
- `nav.test.ts`, and the e2e nav, today, audit, access and tabs specs updated

*Accepts when:*
- every existing admin e2e spec passes with only the locator updates T5 allows
- every admin page at 390 px wide has no horizontal page scroll

**S5. Web: the Overview page.**
- `OverviewPage.tsx`, its types and calls in `v2.ts`, and `overview.test.ts`
- the fake API's overview
- `admin-overview.spec.ts`

*Accepts when:* the spec passes on both projects, and the coverage guard passes.

**S6. Screenshots and the full checks.**
- the Linux baselines (D6), the report table, and the `pages.spec` date
- every check in CLAUDE.md: `pnpm test`, `pnpm typecheck`, `npx biome check apps packages`,
  and `CI=1 E2E_PORT=<free port> pnpm --filter @laststint/web e2e`, plus `e2e:flows`
- the pipeline and reachability checks run unchanged (nothing there changes)
- `git diff origin/main --stat -- data packages/sim` is empty

*Accepts when:* everything is green. The PR is opened by the owner's flow, not by the build
agents.

## Smaller decisions

- **Resolve anonIds to accounts at read time, not write time:** a later sign-in then claims
  earlier events, matching how `runs` already work.
- **`text/plain` body, `fetch` first:** a cross-origin `application/json` POST would need a
  preflight; `text/plain` is a simple request. `fetch` with `credentials: 'omit'` avoids the
  CORS error a credentialed beacon would log; `sendBeacon` is only the fallback.
- **The client works out the device class:** only the browser can tell iPadOS from a Mac (touch
  points), and the UA then never leaves the browser.
- **No visit on `/admin`:** admin visits would inflate the visitor counts.
- **Hidden accounts count:** hiding keeps a name off the leaderboards only; the person still
  plays, so they're counted and listed (tagged "Hidden").
- **Admin accounts' own plays still count:** there are only two admins, and excluding them
  would hide real test plays from the numbers the owner checks against.
- **A start is a transition into `racing` seen on this page load:** a reload mid-race doesn't
  count a second start.
- **The funnel uses events only, as a cohort of visitors; play counts use the authoritative
  tables:** like is compared with like, no share passes 100%, and no play is counted twice.
- **Daily starts before tracking show "—":** a stored run is a finish, and guessing starts
  would invent numbers.
- **Over a cap, answer 204:** a spammer gets no signal, and real players never reach 50 page
  loads a day.
- **An optional `EVENTS_LIMITER` (60 a minute per IP) plus a global daily cap:** the limiter
  matches `RUNS_LIMITER` and bounds one machine rotating anonIds; the global cap (20,000 a UTC
  day) bounds everything else. Neither makes the numbers trustworthy (see T2).
- **Keep events 395 days ("about 13 months" in the policy):** a year-on-year view is possible
  without keeping data forever, and the copy and the cron can't drift apart (one constant, one
  test).
- **Stats stays a tab in the Players group:** nothing is lost, `/admin/stats` keeps working,
  and the Overview stays one screen of headlines.
- **`/admin` becomes the Overview, with a health card:** the owner asked for an Overview
  landing page, and the card keeps Today's queue and stale-day warnings visible at landing.
- **`/admin/overview` is an alias of `/admin`:** links that guess the name still work.
- **CSS bars, not a chart library:** a 30-bar trend doesn't justify a dependency, and the table
  fallback keeps the numbers readable.
- **200 recent players from the server, 50 shown at first:** one fast query, and a page that
  stays light on a phone.
- **Country names from `Intl.DisplayNames`:** built into the browser, so no country list to
  maintain.
- **Versus stays in the nav and numbers:** it's already a tab, and in production its numbers
  are simply zero while the mode is held back.

## Review notes (spec review, Dec 2, 2026)

Applied: 1 (namespace 4103), 2 (global cap, one-statement insert, approximate/spoofable, limiter
first), 3 (fetch first, credentials omitted, deferred, never blocks), 4 (funnel cohort), 5
(identity notes on the page and in T4, hidden accounts, union sources, page-load starts), 6
(one pass per request, 200 keys first, PK lookup, `kind` filter), 7 (`adminTab` and
`v2.test.ts`, effect for `replaceState`, the `/admin` link list), 8 ("Open <name>" plus a group
exception, exact names), 9 (hook tests with the real hooks, caller e2e, `dailyMode`, import
paths), 10 (395 days, one constant, manual removal runbook, exact `pages.spec.ts` change, the IP
wording), 11 (cron try/catch, production only, test through `scheduled`), 12 (own-host `ref`,
object body, field lengths, Origin behaviour), 13 (`trackingFrom` = oldest kept, null before it,
"Today (UTC)"), 14 (Docker stop condition, api.md statuses, header comments, route counts).

Changed from the reviewer's suggestion, with the reason:
- **2, the global cap's count:** the reviewer suggested `COUNT(*)` on `events_day`. That reads
  every event of the day on every ping (D1 bills rows read, and it grows with the square of the
  day's traffic), so the count lives in `event_days`, kept by an `AFTER INSERT` trigger. The
  cap check and the insert are still one statement, as asked. The cap is 20,000 rather than "a
  few thousand": a few thousand would start dropping real events at a few hundred players a day,
  which a personally shared link could reach.
- **3, skipping pings in dev:** a blanket `import.meta.env.DEV` skip would make S3's own
  acceptance check (a local daily leaves a visit, a start and a finish in the local D1)
  impossible. The pollution the reviewer describes only happens when a dev build talks to a
  remote API (`dev:live` sets `VITE_API_BASE`), so the skip is `DEV && VITE_API_BASE`. Plain
  `pnpm dev` goes through the Vite proxy to the local Worker and keeps sending. The e2e suites
  use production builds, so they send too.

## Build notes (as built, Dec 2, 2026)

Where the build differs in detail from the text above:
- **Privacy date:** `Legal.tsx` keeps `UPDATED = '6 November 2026'` for the Terms page (its text
  didn't change) and adds `PRIVACY_UPDATED = '2 December 2026'` for the privacy policy only;
  `pages.spec.ts` changes the privacy row only.
- **Overview types** live in `apps/web/src/admin/overview.ts` (with the page's pure helpers),
  not `v2.ts`; `e2e/screens/adminApi.ts` imports them from there.
- **`modes[].players1`** (players today) is in the response, for the Modes table's "Players
  today" column.
- **Plays per mode in `recent`:** a play is a race started, from the source that knows starts:
  Gauntlet `survivor_runs`, Eras `era_attempts`, Versus/practice/tutorial start events; Daily is
  the larger of its start events and its stored runs (a stored run is a daily played even before
  tracking).
- **Race transitions:** `raceEvent` also accepts a skipped phase (intro/planning straight to
  `decision`; racing/decision straight to `submitting` or `results`), since a render can batch two
  phase changes.
- **Health card** is titled "The daily" (today's race, days queued, stale days, daily runs today).
- **D1 compound SELECT limit:** D1 refuses a UNION of six terms, so the activity union is two
  CTEs of three.
