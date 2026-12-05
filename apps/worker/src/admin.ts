// Admin controls (races batch 1): for the people running the game, signed in with Google and
// listed in ADMIN_EMAILS (wrangler.jsonc vars, comma-separated). Every request carries the
// Google ID token as a Bearer token; the email must be on the list and verified by Google.
//
//   GET  /api/admin/me                 who you are: an admin (role owner), or the marketing
//                                      browser run's account (role run, MARKETING_RUN_EMAILS)
//   GET  /api/admin/races              the playable races (with decision moments) and hashes
//   GET  /api/admin/schedule           the scheduled days around today, with run counts and
//                                      whether each still pins the race file's current hash
//   POST /api/admin/schedule           { from, days, raceId? }: schedule days, shuffling the
//                                      playable races (or one race); scheduled days are kept
//   POST /api/admin/day                { date, raceId }: set one day's race (no runs on it yet)
//   POST /api/admin/repin              re-pin today's and later days to their race file's
//                                      current hash (days that have runs are left alone)
//   POST /api/admin/runs/clear         { date }: delete your own run(s) on a day, to replay it
//   GET  /api/admin/players            every signed-up account, newest first (adminPlayers.ts)
//
// Admin page v2 (docs/admin-v2-spec.md) adds the Today, Eras, Runs, Players, Versus, Stats and
// Log tabs' endpoints in adminToday.ts, adminEras.ts, adminRuns.ts, adminPlayers.ts,
// adminVersus.ts, adminStats.ts, adminLog.ts and announcements.ts. Every change made here is
// written to the audit log (adminLog.ts).
//
// Player tracking (docs/admin-tracking-spec.md) adds the Overview's endpoint in
// adminOverview.ts (GET /api/admin/overview), fed by the public event ping in events.ts.
//
// Marketing (laststint-marketing docs/spec.md §11) adds the Marketing tab's proxy to the
// marketing Worker in adminMarketing.ts (/api/admin/marketing/*).

import type { Context } from 'hono';
import { logAdmin } from './adminLog.js';
import { listPlayers } from './adminPlayers.js';
import { authConfigured, verifyCredential } from './auth.js';
import { addDays, isDate, todayUtc } from './dates.js';
import type { Env } from './index.js';
import { DAILY_POOL } from './pools.js';
import { getRace } from './races.js';
import { ApiError } from './runs.js';
import { pickRaces } from './shuffle.js';

type Ctx = Context<{ Bindings: Env }>;

export function adminEmails(env: Env): string[] {
  return (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * The marketing browser run's own sign-in accounts (MARKETING_RUN_EMAILS, comma-separated). Such
 * an account reaches only /api/admin/marketing/* (as role 'run', which the marketing Worker
 * keeps away from approve, settings and the other owner actions), never the rest of the admin
 * API, even if it is also on ADMIN_EMAILS.
 */
export function marketingRunEmails(env: Env): string[] {
  return (env.MARKETING_RUN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/** The verified Google/Auth0 sign-in of the request (401 none or bad, 503 auth off). */
async function signedInUser(c: Ctx): Promise<{ email: string; sub: string; verified: boolean }> {
  if (!authConfigured(c.env)) throw new ApiError(503, 'auth-off', 'sign-in is not set up');
  const token = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '')?.[1];
  if (!token || token.length > 8192) throw new ApiError(401, 'sign-in-required');
  const who = await verifyCredential(c.env, token, Date.now());
  if (!who) throw new ApiError(401, 'bad-credential');
  return { email: who.email.toLowerCase(), sub: who.sub, verified: who.emailVerified };
}

/** The signed-in admin, or an ApiError (401 no or bad token, 403 not an admin). */
export async function requireAdmin(c: Ctx): Promise<{ email: string; sub: string }> {
  const who = await signedInUser(c);
  if (
    !who.verified ||
    !adminEmails(c.env).includes(who.email) ||
    marketingRunEmails(c.env).includes(who.email)
  ) {
    throw new ApiError(403, 'not-admin', `${who.email || 'this account'} is not an admin`);
  }
  return { email: who.email, sub: who.sub };
}

/**
 * Who may use the Marketing tab: an admin (role 'owner') or the browser run's own account (role
 * 'run'); a run account is never the owner. 403 not-admin for anyone else.
 */
export async function requireMarketingUser(
  c: Ctx,
): Promise<{ email: string; sub: string; role: 'owner' | 'run' }> {
  const who = await signedInUser(c);
  if (who.verified && marketingRunEmails(c.env).includes(who.email)) {
    return { email: who.email, sub: who.sub, role: 'run' };
  }
  if (who.verified && adminEmails(c.env).includes(who.email)) {
    return { email: who.email, sub: who.sub, role: 'owner' };
  }
  throw new ApiError(403, 'not-admin', `${who.email || 'this account'} is not an admin`);
}

/** Races that can be played as a daily: the daily pool's (data/pools.json), with moments. */
export async function playableRaces() {
  const out = [];
  for (const id of [...DAILY_POOL].sort()) {
    const race = await getRace(id);
    if (!race || race.model.decisionMoments.length === 0) continue;
    const m = race.model;
    out.push({
      id,
      name: m.race.name ?? id,
      userSide: m.userSide,
      rival: m.rival,
      moments: m.decisionMoments.length,
      seed: m.race.seed,
      hash: race.hash,
    });
  }
  return out;
}

interface DayRow {
  date: string;
  number: number;
  race_id: string;
  model_hash: string;
  runs: number;
}

export async function schedule(db: D1Database, from: string, to: string) {
  const { results } = await db
    .prepare(
      `SELECT d.date, d.number, d.race_id, d.model_hash,
              (SELECT COUNT(*) FROM runs r WHERE r.date = d.date) AS runs
       FROM daily d WHERE d.date BETWEEN ? AND ? ORDER BY d.date`,
    )
    .bind(from, to)
    .all<DayRow>();
  const days = [];
  for (const r of results) {
    const race = await getRace(r.race_id);
    days.push({
      date: r.date,
      number: r.number,
      raceId: r.race_id,
      name: race?.model.race.name ?? r.race_id,
      runs: r.runs,
      current: !!race && race.hash === r.model_hash,
    });
  }
  return days;
}

/** A race the Daily can use: in the daily pool (not Gauntlet's, survivor spec D3), with calls. */
async function dailyRace(raceId: string) {
  const race = DAILY_POOL.includes(raceId) ? await getRace(raceId) : undefined;
  if (!race || race.model.decisionMoments.length === 0) {
    throw new ApiError(400, 'bad-race', `${raceId} is not a playable race`);
  }
  return race;
}

async function insertDay(db: D1Database, date: string, raceId: string, number: number) {
  const race = await dailyRace(raceId);
  await db
    .prepare(
      `INSERT INTO daily (date, race_id, seed, side, published_at, number, model_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      date,
      raceId,
      race.model.race.seed,
      race.model.userSide,
      new Date().toISOString(),
      number,
      race.hash,
    )
    .run();
}

async function maxNumber(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT MAX(number) AS n FROM daily').first<{ n: number | null }>();
  return row?.n ?? 0;
}

/** Schedule `days` days from `from` in a shuffled order (src/shuffle.ts), or always `raceId`. */
export async function scheduleDays(db: D1Database, from: string, days: number, raceId?: string) {
  const playable = await playableRaces();
  const pool = raceId
    ? [playable.find((r) => r.id === raceId) ?? { id: raceId }]
    : playable.map((r) => ({ id: r.id, userSide: r.userSide, rival: r.rival }));
  if (pool.length === 0) throw new ApiError(400, 'no-races');
  const { results: taken } = await db
    .prepare('SELECT date, race_id FROM daily ORDER BY number')
    .all<{ date: string; race_id: string }>();
  const existing = taken.map((r) => ({ date: r.date, raceId: r.race_id }));
  const scheduled = new Set(taken.map((r) => r.date));
  const open = Array.from({ length: days }, (_, i) => addDays(from, i)).filter(
    (d) => !scheduled.has(d),
  );
  let number = await maxNumber(db);
  const added: Array<{ date: string; raceId: string; number: number }> = [];
  for (const { date, raceId: id } of pickRaces(pool, existing, open)) {
    number++;
    await insertDay(db, date, id, number);
    added.push({ date, raceId: id, number });
  }
  return added;
}

/** Set one day's race: a new day, or one nobody has played yet. */
export async function setDay(db: D1Database, date: string, raceId: string) {
  const row = await db
    .prepare(
      'SELECT number, (SELECT COUNT(*) FROM runs r WHERE r.date = daily.date) AS runs FROM daily WHERE date = ?',
    )
    .bind(date)
    .first<{ number: number; runs: number }>();
  if (row && row.runs > 0) {
    throw new ApiError(409, 'day-has-runs', `${date} has ${row.runs} runs; clear them first`);
  }
  const number = row?.number ?? (await maxNumber(db)) + 1;
  // Checked before the old day goes, so a refused race leaves the day as it was.
  await dailyRace(raceId);
  if (row) await db.prepare('DELETE FROM daily WHERE date = ?').bind(date).run();
  await insertDay(db, date, raceId, number);
  return { date, raceId, number };
}

/** Re-pin today's and later days to the current race files (days with runs are skipped). */
export async function repin(db: D1Database, today: string) {
  const days = await schedule(db, today, addDays(today, 3650));
  const repinned: string[] = [];
  const skipped: string[] = [];
  for (const d of days) {
    if (d.current) continue;
    if (d.runs > 0) {
      skipped.push(d.date);
      continue;
    }
    const race = await getRace(d.raceId);
    if (!race) continue;
    await db
      .prepare('UPDATE daily SET model_hash = ?, seed = ?, side = ? WHERE date = ?')
      .bind(race.hash, race.model.race.seed, race.model.userSide, d.date)
      .run();
    repinned.push(d.date);
  }
  return { repinned, skipped };
}

/** Delete the admin's own runs on a day (every browser linked to their account). */
export async function clearOwnRuns(db: D1Database, sub: string, date: string) {
  const { results } = await db
    .prepare(
      `SELECT r.id FROM runs r JOIN player_ids p ON p.anon_id = r.anon_id
       JOIN players pl ON pl.id = p.player_id
       WHERE pl.account_sub = ? AND r.date = ?`,
    )
    .bind(sub, date)
    .all<{ id: string }>();
  for (const { id } of results) {
    await db.batch([
      db.prepare('DELETE FROM run_calls WHERE run_id = ?').bind(id),
      db.prepare('DELETE FROM runs WHERE id = ?').bind(id),
    ]);
  }
  return { cleared: results.length };
}

export function registerAdmin(app: import('hono').Hono<{ Bindings: Env }>) {
  const body = async (c: Ctx) =>
    ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

  // The browser run's account (MARKETING_RUN_EMAILS) is told so: the page then shows it only the
  // Marketing tab.
  app.get('/api/admin/me', async (c) => {
    const who = await requireMarketingUser(c);
    return c.json({ admin: who.role === 'owner', ...who });
  });

  app.get('/api/admin/races', async (c) => {
    await requireAdmin(c);
    return c.json({ races: await playableRaces() });
  });

  app.get('/api/admin/schedule', async (c) => {
    await requireAdmin(c);
    const today = todayUtc(Date.now());
    const from = c.req.query('from') ?? addDays(today, -7);
    const to = c.req.query('to') ?? addDays(today, 60);
    if (!isDate(from) || !isDate(to)) throw new ApiError(400, 'bad-request');
    return c.json({ today, days: await schedule(c.env.DB, from, to) });
  });

  app.post('/api/admin/schedule', async (c) => {
    const who = await requireAdmin(c);
    const b = await body(c);
    const from = typeof b.from === 'string' ? b.from : todayUtc(Date.now());
    const days = Number(b.days ?? 14);
    const raceId = typeof b.raceId === 'string' && b.raceId ? b.raceId : undefined;
    if (!isDate(from) || !Number.isInteger(days) || days < 1 || days > 366) {
      throw new ApiError(400, 'bad-request', 'from must be YYYY-MM-DD and days 1-366');
    }
    const added = await scheduleDays(c.env.DB, from, days, raceId);
    await logAdmin(c.env.DB, who.email, 'schedule', { from, days, raceId: raceId ?? null, added });
    return c.json({ added });
  });

  app.post('/api/admin/day', async (c) => {
    const who = await requireAdmin(c);
    const b = await body(c);
    if (!isDate(b.date) || typeof b.raceId !== 'string') throw new ApiError(400, 'bad-request');
    const day = await setDay(c.env.DB, b.date as string, b.raceId);
    await logAdmin(c.env.DB, who.email, 'day', day);
    return c.json(day);
  });

  app.post('/api/admin/repin', async (c) => {
    const who = await requireAdmin(c);
    const res = await repin(c.env.DB, todayUtc(Date.now()));
    await logAdmin(c.env.DB, who.email, 'repin', res);
    return c.json(res);
  });

  app.post('/api/admin/runs/clear', async (c) => {
    const who = await requireAdmin(c);
    const b = await body(c);
    if (!isDate(b.date)) throw new ApiError(400, 'bad-request');
    const res = await clearOwnRuns(c.env.DB, who.sub, b.date as string);
    await logAdmin(c.env.DB, who.email, 'clear-run', { date: b.date, ...res });
    return c.json(res);
  });

  app.get('/api/admin/players', async (c) => {
    await requireAdmin(c);
    return c.json(await listPlayers(c.env.DB));
  });
}
