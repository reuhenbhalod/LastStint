// The admin page's Overview (docs/admin-tracking-spec.md T4): who plays, from where and how far
// they get. Play history comes from the stored tables (runs, survivor_runs and _rounds,
// era_attempts) merged with the event ping (events.ts); visits and the funnel come from events
// only. Days are UTC.
//
//   GET /api/admin/overview   AdminOverview
//
// A player key is the account's player ID when the anonId is linked (player_ids), else the
// anonId. Keys resolve when this is read, so a browser that signs in later moves its earlier
// plays to the account. One person on two browsers that aren't signed in is two keys.

import type { Hono } from 'hono';
import { requireAdmin } from './admin.js';
import { addDays, todayUtc } from './dates.js';
import { MODES, type Mode } from './events.js';
import type { Env } from './index.js';
import { displayName } from './names.js';

export type { Mode };

/** The recent-player list's length. */
export const RECENT_LIMIT = 200;
/** Countries and referrers: the top ones, then "other". */
export const TOP_LIMIT = 12;
export const TREND_DAYS = 30;
/** The Campaigns table's length (the codes with the most finishers, then visitors). */
export const CAMPAIGN_LIMIT = 50;
/**
 * Play time: a player's timestamps (every event, plus stored runs and rounds) are split into
 * sessions wherever two in a row are more than SESSION_GAP_MS apart; the time is the sum of the
 * sessions' lengths. An estimate: a lone visit counts nothing, and before call pings (Dec 2026)
 * a race had only its start and finish, so older play reads short.
 */
export const SESSION_GAP_MS = 30 * 60_000;

/** Estimated minutes played from one player's timestamps (ISO strings, any order). */
export function playMinutes(times: string[]): number {
  const t = times
    .map((x) => Date.parse(x))
    .filter((x) => Number.isFinite(x))
    .sort((a, b) => a - b);
  let ms = 0;
  for (let i = 1; i < t.length; i++) {
    const gap = (t[i] as number) - (t[i - 1] as number);
    if (gap <= SESSION_GAP_MS) ms += gap;
  }
  return Math.round(ms / 60_000);
}

export interface OverviewWindow {
  days: 1 | 7 | 30;
  from: string;
  players: number;
  withAccount: number;
  anonymous: number;
  /** First play activity ever falls in the window / earlier. */
  newPlayers: number;
  returning: number;
  visitors: number;
}

export interface AdminOverview {
  today: string;
  /** MIN(day) over events: the oldest event kept. null: none yet. */
  trackingFrom: string | null;
  windows: OverviewWindow[];
  /** Events only, the last 30 days, as a cohort of visitors (no share passes 100%). */
  funnel: {
    from: string;
    visitors: number;
    starters: number;
    finishers: number;
    modes: Array<{ mode: Mode; starters: number; finishers: number }>;
  };
  modes: Array<{
    mode: Mode;
    players1: number;
    players7: number;
    players30: number;
    playersAll: number;
    /** null: not known for the period (daily starts before tracking). */
    starts30: number | null;
    finishes30: number;
    matches30?: number;
  }>;
  trend: Array<{
    date: string;
    players: number;
    withAccount: number;
    /** Events only: null before trackingFrom ("not tracked"). */
    visitors: number | null;
    starts: number | null;
    finishes: number | null;
  }>;
  countries: Array<{ key: string; visitors: number }>;
  devices: Array<{ key: string; visitors: number }>;
  referrers: Array<{ key: string; visitors: number }>;
  /**
   * Visits that came from a marketing link (?c=, events.campaign), the last 30 days, as a cohort
   * per code like the funnel: visitors with that code, then those of them with a start, then
   * those with a start and a finish (any mode, in the window). Sorted by finishers, visitors,
   * code; the top CAMPAIGN_LIMIT.
   */
  campaigns: Array<{ code: string; visitors: number; starters: number; finishers: number }>;
  recent: Array<{
    key: string;
    account: boolean;
    /** An account's display name, else its sign-in name; '' when anonymous. */
    name: string;
    /** The generated leaderboard name (names.ts) for an anonymous key. */
    alias: string;
    hidden: boolean;
    firstSeen: string;
    lastSeen: string;
    plays: Record<Mode, number>;
    /** Decisions made in races (call events; tracked from Dec 2026). */
    calls: number;
    /** Estimated minutes played (playMinutes). */
    minutes: number;
    country: string | null;
    device: string | null;
  }>;
}

/** SQL: the player key for an anonId (or Eras player ID) column, through player_ids' PK. */
const KEY = (col: string) =>
  `COALESCE((SELECT l.player_id FROM player_ids l WHERE l.anon_id = ${col}), ${col})`;

/**
 * SQL CTEs: every play (a start or a finish) from the stored tables (src 't') and the events
 * (src 'e'), then each with its player key and UTC day. `filter` limits the raw IDs read (the
 * recent list's keys).
 */
// D1 limits a compound SELECT to a few terms, so the six sources are two CTEs of three.
const activity = (filter = '') => `
  stored(anon, at, mode, kind, src) AS (
    SELECT anon_id, created_at, 'daily', 'finish', 't' FROM runs WHERE 1 ${filter && `AND anon_id IN ${filter}`}
    UNION ALL
    SELECT anon_id, started_at, 'gauntlet', 'start', 't' FROM survivor_runs WHERE 1 ${filter && `AND anon_id IN ${filter}`}
    UNION ALL
    SELECT r.anon_id, s.submitted_at, 'gauntlet', 'finish', 't'
      FROM survivor_rounds s JOIN survivor_runs r ON r.id = s.run_id
      WHERE s.submitted_at IS NOT NULL ${filter && `AND r.anon_id IN ${filter}`}
  ),
  stored2(anon, at, mode, kind, src) AS (
    SELECT player_id, created_at, 'eras', 'start', 't' FROM era_attempts WHERE 1 ${filter && `AND player_id IN ${filter}`}
    UNION ALL
    SELECT player_id, submitted_at, 'eras', 'finish', 't' FROM era_attempts
      WHERE submitted_at IS NOT NULL ${filter && `AND player_id IN ${filter}`}
    UNION ALL
    SELECT anon_id, at, mode, kind, 'e' FROM events
      WHERE kind IN ('start', 'finish') ${filter && `AND anon_id IN ${filter}`}
  ),
  activity AS (SELECT * FROM stored UNION ALL SELECT * FROM stored2),
  keyed AS (
    SELECT ${KEY('a.anon')} AS k, substr(a.at, 1, 10) AS day, a.at AS at, a.mode AS mode,
           a.kind AS kind, a.src AS src
    FROM activity a
  )`;

/** SQL: the events with their player key. */
const EVENTS_KEYED = `ev AS (SELECT ${KEY('e.anon_id')} AS k, e.* FROM events e WHERE e.day >= ?1)`;

const ACCOUNT = 'k IN (SELECT id FROM players)';
const UNKNOWN_COUNTRY = `CASE WHEN country IS NULL OR country IN ('XX', 'T1') THEN 'unknown' ELSE country END`;

/** The top `n` rows, then the rest summed as "other". */
export function topWithOther(
  rows: Array<{ key: string; visitors: number }>,
  n = TOP_LIMIT,
): Array<{ key: string; visitors: number }> {
  const sorted = [...rows].sort((a, b) => b.visitors - a.visitors || a.key.localeCompare(b.key));
  if (sorted.length <= n) return sorted;
  const rest = sorted.slice(n).reduce((t, r) => t + r.visitors, 0);
  return [...sorted.slice(0, n), { key: 'other', visitors: rest }];
}

const zeroPlays = (): Record<Mode, number> =>
  Object.fromEntries(MODES.map((m) => [m, 0])) as Record<Mode, number>;

export async function adminOverview(db: D1Database, now: number): Promise<AdminOverview> {
  const today = todayUtc(now);
  const from = { 1: today, 7: addDays(today, -6), 30: addDays(today, -(TREND_DAYS - 1)) };
  const at30 = `${from[30]}T00:00:00.000Z`;

  const rows = await db.batch([
    // 0: tracking start
    db.prepare('SELECT MIN(day) AS d FROM events'),
    // 1: players per window, with an account, new (first play in the window)
    db
      .prepare(
        `WITH ${activity()},
         per AS (SELECT k, MIN(day) AS first, MAX(day) AS last FROM keyed GROUP BY k)
         SELECT
           SUM(last >= ?1) AS p1, SUM(last >= ?1 AND ${ACCOUNT}) AS a1, SUM(first >= ?1) AS n1,
           SUM(last >= ?2) AS p7, SUM(last >= ?2 AND ${ACCOUNT}) AS a7, SUM(first >= ?2) AS n7,
           SUM(last >= ?3) AS p30, SUM(last >= ?3 AND ${ACCOUNT}) AS a30, SUM(first >= ?3) AS n30
         FROM per`,
      )
      .bind(from[1], from[7], from[30]),
    // 2: visitors per window
    db
      .prepare(
        `WITH ${EVENTS_KEYED}
         SELECT COUNT(DISTINCT CASE WHEN day >= ?2 THEN k END) AS v1,
                COUNT(DISTINCT CASE WHEN day >= ?3 THEN k END) AS v7,
                COUNT(DISTINCT k) AS v30
         FROM ev WHERE kind = 'visit'`,
      )
      .bind(from[30], from[1], from[7]),
    // 3: the funnel: visitors in the window, then those of them with a start, then with a
    // start and a finish (any mode: mode '*'; and per mode)
    db
      .prepare(
        `WITH ${EVENTS_KEYED},
         v AS (SELECT DISTINCT k FROM ev WHERE kind = 'visit'),
         s AS (SELECT DISTINCT k, mode FROM ev WHERE kind = 'start' AND k IN v),
         f AS (SELECT DISTINCT k, mode FROM ev WHERE kind = 'finish' AND k IN v)
         SELECT '*' AS mode, (SELECT COUNT(*) FROM v) AS visitors,
                (SELECT COUNT(DISTINCT k) FROM s) AS starters,
                (SELECT COUNT(DISTINCT f.k) FROM f WHERE f.k IN (SELECT k FROM s)) AS finishers
         UNION ALL
         SELECT s.mode, 0, COUNT(DISTINCT s.k),
                COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM f WHERE f.k = s.k AND f.mode = s.mode)
                                    THEN s.k END)
         FROM s GROUP BY s.mode`,
      )
      .bind(from[30]),
    // 4: players per mode (the union of tables and events)
    db
      .prepare(
        `WITH ${activity()}
         SELECT mode,
                COUNT(DISTINCT CASE WHEN day >= ?1 THEN k END) AS p1,
                COUNT(DISTINCT CASE WHEN day >= ?2 THEN k END) AS p7,
                COUNT(DISTINCT CASE WHEN day >= ?3 THEN k END) AS p30,
                COUNT(DISTINCT k) AS pall
         FROM keyed GROUP BY mode`,
      )
      .bind(from[1], from[7], from[30]),
    // 5: starts and finishes per mode and source, the last 30 days
    db
      .prepare(
        `WITH s1(mode, kind, src) AS (
           SELECT 'daily', 'finish', 't' FROM runs WHERE created_at >= ?1
           UNION ALL SELECT 'gauntlet', 'start', 't' FROM survivor_runs WHERE started_at >= ?1
           UNION ALL SELECT 'gauntlet', 'finish', 't' FROM survivor_rounds WHERE submitted_at >= ?1
         ),
         s2(mode, kind, src) AS (
           SELECT 'eras', 'start', 't' FROM era_attempts WHERE created_at >= ?1
           UNION ALL SELECT 'eras', 'finish', 't' FROM era_attempts WHERE submitted_at >= ?1
           UNION ALL SELECT mode, kind, 'e' FROM events
             WHERE day >= ?2 AND kind IN ('start', 'finish')
         )
         SELECT mode, kind, src, COUNT(*) AS n
         FROM (SELECT * FROM s1 UNION ALL SELECT * FROM s2)
         GROUP BY mode, kind, src`,
      )
      .bind(at30, from[30]),
    // 6: Versus matches stored, the last 30 days
    db
      .prepare('SELECT COUNT(*) AS n FROM versus_matches WHERE finished_at >= ?')
      .bind(at30),
    // 7: the trend's players per day
    db
      .prepare(
        `WITH ${activity()}
         SELECT day, COUNT(DISTINCT k) AS players,
                COUNT(DISTINCT CASE WHEN ${ACCOUNT} THEN k END) AS acct
         FROM keyed WHERE day >= ?1 GROUP BY day`,
      )
      .bind(from[30]),
    // 8: the trend's visitors, starts and finishes per day (events)
    db
      .prepare(
        `WITH ${EVENTS_KEYED}
         SELECT day, COUNT(DISTINCT CASE WHEN kind = 'visit' THEN k END) AS visitors,
                SUM(kind = 'start') AS starts, SUM(kind = 'finish') AS finishes
         FROM ev GROUP BY day`,
      )
      .bind(from[30]),
    // 9, 10, 11: where visitors come from (distinct keys, the last 30 days)
    db
      .prepare(
        `WITH ${EVENTS_KEYED}
         SELECT ${UNKNOWN_COUNTRY} AS key, COUNT(DISTINCT k) AS visitors
         FROM ev WHERE kind = 'visit' GROUP BY 1`,
      )
      .bind(from[30]),
    db
      .prepare(
        `WITH ${EVENTS_KEYED}
         SELECT device AS key, COUNT(DISTINCT k) AS visitors
         FROM ev WHERE kind = 'visit' GROUP BY 1`,
      )
      .bind(from[30]),
    db
      .prepare(
        `WITH ${EVENTS_KEYED}
         SELECT COALESCE(referrer, 'direct') AS key, COUNT(DISTINCT k) AS visitors
         FROM ev WHERE kind = 'visit' GROUP BY 1`,
      )
      .bind(from[30]),
    // 12: the recent players: the 200 keys seen last (plays and visits)
    db
      .prepare(
        `WITH ${activity()},
         seen AS (
           SELECT k, at FROM keyed
           UNION ALL SELECT ${KEY('e.anon_id')}, e.at FROM events e WHERE e.kind = 'visit'
         ),
         ks AS (SELECT k, MIN(at) AS first, MAX(at) AS last FROM seen GROUP BY k
                ORDER BY last DESC, k LIMIT ?1)
         SELECT ks.k, ks.first, ks.last, p.id AS account, p.display_name, p.name, p.hidden
         FROM ks LEFT JOIN players p ON p.id = ks.k
         ORDER BY ks.last DESC, ks.k`,
      )
      .bind(RECENT_LIMIT),
    // 13: campaigns, a cohort per code (the funnel's rules, query 3)
    db
      .prepare(
        `WITH ${EVENTS_KEYED},
         v AS (SELECT DISTINCT campaign AS code, k FROM ev
               WHERE kind = 'visit' AND campaign IS NOT NULL),
         s AS (SELECT DISTINCT k FROM ev WHERE kind = 'start'),
         f AS (SELECT DISTINCT k FROM ev WHERE kind = 'finish')
         SELECT code, COUNT(*) AS visitors, SUM(k IN s) AS starters,
                SUM(k IN s AND k IN f) AS finishers
         FROM v GROUP BY code
         ORDER BY finishers DESC, visitors DESC, code LIMIT ?2`,
      )
      .bind(from[30], CAMPAIGN_LIMIT),
  ]);
  const at = <T>(i: number) => (rows[i]?.results ?? []) as T[];
  const one = <T>(i: number) => at<T>(i)[0];

  const trackingFrom = one<{ d: string | null }>(0)?.d ?? null;

  // Windows.
  const w = one<Record<string, number | null>>(1) ?? {};
  const v = one<Record<string, number | null>>(2) ?? {};
  const windows: OverviewWindow[] = ([1, 7, 30] as const).map((d) => {
    const players = w[`p${d}`] ?? 0;
    const withAccount = w[`a${d}`] ?? 0;
    const newPlayers = w[`n${d}`] ?? 0;
    return {
      days: d,
      from: from[d],
      players,
      withAccount,
      anonymous: players - withAccount,
      newPlayers,
      returning: players - newPlayers,
      visitors: v[`v${d}`] ?? 0,
    };
  });

  // Funnel.
  const fRows = at<{ mode: string; visitors: number; starters: number; finishers: number }>(3);
  const fAll = fRows.find((r) => r.mode === '*');
  const funnel: AdminOverview['funnel'] = {
    from: trackingFrom && trackingFrom > from[30] ? trackingFrom : from[30],
    visitors: fAll?.visitors ?? 0,
    starters: fAll?.starters ?? 0,
    finishers: fAll?.finishers ?? 0,
    modes: MODES.map((mode) => {
      const r = fRows.find((x) => x.mode === mode);
      return { mode, starters: r?.starters ?? 0, finishers: r?.finishers ?? 0 };
    }),
  };

  // Modes.
  const players = at<{ mode: string; p1: number; p7: number; p30: number; pall: number }>(4);
  const counts = at<{ mode: string; kind: string; src: string; n: number }>(5);
  const count = (mode: Mode, kind: string, src: string) =>
    counts.find((c) => c.mode === mode && c.kind === kind && c.src === src)?.n ?? 0;
  /** Daily starts are known only when tracking covers the whole window. */
  const dailyStartsKnown = !!trackingFrom && trackingFrom <= from[30];
  const matches30 = one<{ n: number }>(6)?.n ?? 0;
  const modes: AdminOverview['modes'] = MODES.map((mode) => {
    const p = players.find((x) => x.mode === mode);
    const fromTables = mode === 'gauntlet' || mode === 'eras';
    const row: AdminOverview['modes'][number] = {
      mode,
      players1: p?.p1 ?? 0,
      players7: p?.p7 ?? 0,
      players30: p?.p30 ?? 0,
      playersAll: p?.pall ?? 0,
      starts30: fromTables
        ? count(mode, 'start', 't')
        : mode === 'daily' && !dailyStartsKnown
          ? null
          : count(mode, 'start', 'e'),
      finishes30: count(mode, 'finish', fromTables || mode === 'daily' ? 't' : 'e'),
    };
    if (mode === 'versus') row.matches30 = matches30;
    return row;
  });

  // Trend: players on every day; events from trackingFrom only.
  const tPlayers = at<{ day: string; players: number; acct: number }>(7);
  const tEvents = at<{ day: string; visitors: number; starts: number; finishes: number }>(8);
  const trend: AdminOverview['trend'] = Array.from({ length: TREND_DAYS }, (_, i) => {
    const date = addDays(from[30], i);
    const p = tPlayers.find((x) => x.day === date);
    const e = tEvents.find((x) => x.day === date);
    const tracked = !!trackingFrom && date >= trackingFrom;
    return {
      date,
      players: p?.players ?? 0,
      withAccount: p?.acct ?? 0,
      visitors: tracked ? (e?.visitors ?? 0) : null,
      starts: tracked ? (e?.starts ?? 0) : null,
      finishes: tracked ? (e?.finishes ?? 0) : null,
    };
  });

  // Recent players: plays per mode, the latest visit's country and device, for these keys only.
  const recentRows = at<{
    k: string;
    first: string;
    last: string;
    account: string | null;
    display_name: string | null;
    name: string | null;
    hidden: number | null;
  }>(12);
  const keys = recentRows.map((r) => r.k);
  const plays = new Map<string, Record<Mode, number>>();
  const lastVisit = new Map<string, { country: string | null; device: string }>();
  const callCount = new Map<string, number>();
  const minutesOf = new Map<string, number>();
  if (keys.length) {
    const json = JSON.stringify(keys);
    // The raw IDs behind these keys: the keys themselves and the anonIds linked to them.
    const ids = `(SELECT value FROM json_each(?1) UNION SELECT anon_id FROM player_ids
                  WHERE player_id IN (SELECT value FROM json_each(?1)))`;
    const [pr, vr, tr] = await db.batch([
      db
        .prepare(
          `WITH ${activity(ids)}
           SELECT k, mode, kind, src, COUNT(*) AS n FROM keyed GROUP BY k, mode, kind, src`,
        )
        .bind(json),
      db
        .prepare(
          `SELECT ${KEY('e.anon_id')} AS k, e.country, e.device, MAX(e.at) AS at
           FROM events e WHERE e.kind = 'visit' AND e.anon_id IN ${ids} GROUP BY 1`,
        )
        .bind(json),
      // Every timestamp per key, for calls and play time: the events of every kind (the
      // activity CTE has only starts and finishes from them) and the stored plays.
      db
        .prepare(
          `WITH ${activity(ids)}
           SELECT ${KEY('e.anon_id')} AS k, e.at, e.kind FROM events e WHERE e.anon_id IN ${ids}
           UNION ALL SELECT k, at, 'stored' FROM keyed WHERE src = 't' AND at IS NOT NULL`,
        )
        .bind(json),
    ]);
    const times = new Map<string, string[]>();
    for (const r of (tr?.results ?? []) as Array<{ k: string; at: string; kind: string }>) {
      const t = times.get(r.k) ?? [];
      t.push(r.at);
      times.set(r.k, t);
      if (r.kind === 'call') callCount.set(r.k, (callCount.get(r.k) ?? 0) + 1);
    }
    for (const [k, t] of times) minutesOf.set(k, playMinutes(t));
    const pc = (pr?.results ?? []) as Array<{
      k: string;
      mode: Mode;
      kind: string;
      src: string;
      n: number;
    }>;
    for (const k of keys) plays.set(k, zeroPlays());
    const get = (k: string, mode: Mode, kind: string, src: string) =>
      pc.find((r) => r.k === k && r.mode === mode && r.kind === kind && r.src === src)?.n ?? 0;
    for (const k of keys) {
      const p = plays.get(k) as Record<Mode, number>;
      // A play is a race started, from the source that knows starts; a stored daily run is a
      // daily played even before tracking (it has no start event).
      p.daily = Math.max(get(k, 'daily', 'start', 'e'), get(k, 'daily', 'finish', 't'));
      p.gauntlet = get(k, 'gauntlet', 'start', 't');
      p.eras = get(k, 'eras', 'start', 't');
      p.versus = get(k, 'versus', 'start', 'e');
      p.practice = get(k, 'practice', 'start', 'e');
      p.tutorial = get(k, 'tutorial', 'start', 'e');
    }
    for (const r of (vr?.results ?? []) as Array<{
      k: string;
      country: string | null;
      device: string;
    }>) {
      lastVisit.set(r.k, { country: r.country, device: r.device });
    }
  }

  return {
    today,
    trackingFrom,
    windows,
    funnel,
    modes,
    trend,
    countries: topWithOther(at<{ key: string; visitors: number }>(9)),
    devices: at<{ key: string; visitors: number }>(10).sort((a, b) => b.visitors - a.visitors),
    referrers: topWithOther(at<{ key: string; visitors: number }>(11)),
    campaigns: at<{ code: string; visitors: number; starters: number; finishers: number }>(13).map(
      (r) => ({
        code: r.code,
        visitors: r.visitors,
        starters: r.starters ?? 0,
        finishers: r.finishers ?? 0,
      }),
    ),
    recent: recentRows.map((r) => ({
      key: r.k,
      account: !!r.account,
      name: r.account ? r.display_name || r.name || '' : '',
      alias: r.account ? '' : displayName(r.k),
      hidden: !!r.hidden,
      firstSeen: r.first,
      lastSeen: r.last,
      plays: plays.get(r.k) ?? zeroPlays(),
      calls: callCount.get(r.k) ?? 0,
      minutes: minutesOf.get(r.k) ?? 0,
      country: lastVisit.get(r.k)?.country ?? null,
      device: lastVisit.get(r.k)?.device ?? null,
    })),
  };
}

export function registerAdminOverview(app: Hono<{ Bindings: Env }>) {
  app.get('/api/admin/overview', async (c) => {
    await requireAdmin(c);
    return c.json(await adminOverview(c.env.DB, Date.now()));
  });
}
