// The admin Overview (docs/admin-tracking-spec.md T4): players with and without an account,
// visitors, new and returning, the funnel cohort, modes from their authoritative sources, the
// trend, where visitors come from and the recent players. Hand counts are in the comments.

import { SELF, env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  type AdminOverview,
  CAMPAIGN_LIMIT,
  RECENT_LIMIT,
  playMinutes,
  topWithOther,
} from '../src/adminOverview.js';
import { addDays } from '../src/dates.js';
import { displayName } from '../src/names.js';
import { idToken, schedule, today } from './helpers.js';

const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

// Browsers and accounts.
const A = uuid(1); // a browser, later signed in as account P
const P = uuid(2); // account "Pilot": its own ID, and A linked to it
const B = uuid(3); // never signed in: a Gauntlet run (stored and as events)
const D = uuid(4); // never signed in: an old Eras attempt (T-40) and a practice start (T-1), no visit
const F = uuid(5); // a browser linked to the hidden account E: an Eras attempt today
const E = uuid(6); // hidden account
const G = uuid(7); // only visited (T-5): GB, desktop, from t.co
const H = uuid(8); // a tutorial start (T-3), no visit

let T = '';
const day = (n: number) => addDays(T, -n);
const ts = (n: number, time = '12:00:00') => `${day(n)}T${time}.000Z`;

async function event(
  anon: string,
  n: number,
  kind: string,
  mode: string | null,
  opts: {
    time?: string;
    country?: string | null;
    device?: string;
    referrer?: string | null;
    campaign?: string | null;
  } = {},
) {
  await env.DB.prepare(
    `INSERT INTO events (at, day, anon_id, kind, mode, page, country, device, referrer, campaign)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      ts(n, opts.time),
      day(n),
      anon,
      kind,
      mode,
      kind === 'visit' ? 'daily' : null,
      opts.country ?? null,
      opts.device ?? 'phone',
      opts.referrer ?? null,
      opts.campaign ?? null,
    )
    .run();
}

async function account(id: string, name: string, hidden = 0) {
  await env.DB.prepare(
    `INSERT INTO players (id, account_sub, email, name, created_at, display_name, hidden)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, `sub-${id}`, `${name}@example.com`, `${name} Sign-in`, ts(30), name, hidden)
    .run();
  await link(id, id);
}

const link = (anon: string, player: string) =>
  env.DB.prepare('INSERT INTO player_ids (anon_id, player_id, linked_at) VALUES (?, ?, ?)')
    .bind(anon, player, ts(0))
    .run();

async function seed() {
  // P: A's daily run at T-10 (stored before tracking), then today A visits, starts and finishes.
  await schedule(day(10));
  await env.DB.prepare(
    `INSERT INTO runs (id, date, anon_id, decisions, score, result, created_at)
     VALUES ('run-a', ?, ?, '[]', 80, '{}', ?)`,
  )
    .bind(day(10), A, ts(10))
    .run();
  await account(P, 'Pilot');
  await link(A, P);
  await event(A, 0, 'visit', null, { time: '10:00:00', country: 'US' });
  await event(A, 0, 'start', 'daily', { time: '10:05:00' });
  await event(A, 0, 'finish', 'daily', { time: '10:20:00' });

  // B: a Gauntlet run at T-2: stored (run + one submitted round) and a start event.
  await env.DB.prepare(
    `INSERT INTO survivor_runs (id, anon_id, status, rounds, started_at) VALUES ('sr-b', ?, 'over', 0, ?)`,
  )
    .bind(B, ts(2, '09:00:00'))
    .run();
  await env.DB.prepare(
    `INSERT INTO survivor_rounds (run_id, round, race_id, seed, model_hash, submitted_at)
     VALUES ('sr-b', 1, 'spain-2020', 1, 'h', ?)`,
  )
    .bind(ts(2, '09:30:00'))
    .run();
  await event(B, 2, 'visit', null, { time: '08:59:00' });
  await event(B, 2, 'start', 'gauntlet', { time: '09:00:00' });

  // D: an Eras attempt at T-40 (submitted), a practice start at T-1 without a visit.
  await env.DB.prepare(
    `INSERT INTO era_attempts (id, player_id, race_id, seed, created_at, submitted_at)
     VALUES ('ea-d', ?, 'hungary-2022', 1, ?, ?)`,
  )
    .bind(D, ts(40), ts(40, '12:30:00'))
    .run();
  await event(D, 1, 'start', 'practice');

  // E (hidden): F's Eras attempt today, F linked to E.
  await account(E, 'Shy', 1);
  await link(F, E);
  await env.DB.prepare(
    `INSERT INTO era_attempts (id, player_id, race_id, seed, created_at, submitted_at)
     VALUES ('ea-f', ?, 'hungary-2022', 1, ?, ?)`,
  )
    .bind(F, ts(0, '08:00:00'), ts(0, '08:10:00'))
    .run();

  // G: a visit only. H: a tutorial start, no visit.
  await event(G, 5, 'visit', null, { country: 'GB', device: 'desktop', referrer: 't.co' });
  await event(H, 3, 'start', 'tutorial');

  // A Versus match today.
  await env.DB.prepare(
    `INSERT INTO versus_matches (code, track, players, cars, battles, started_at, finished_at)
     VALUES ('ABCD', 'monza', '[]', '[]', 0, ?, ?)`,
  )
    .bind(ts(0), ts(0))
    .run();
}

async function overview(): Promise<AdminOverview> {
  const res = await SELF.fetch('https://api.test/api/admin/overview', {
    headers: { Authorization: `Bearer ${await idToken()}` },
  });
  expect(res.status).toBe(200);
  return (await res.json()) as AdminOverview;
}

beforeEach(() => {
  T = today();
});

describe('GET /api/admin/overview', () => {
  it('is empty with no data: trackingFrom null, 30 trend days, nothing tracked', async () => {
    const o = await overview();
    expect(o.today).toBe(T);
    expect(o.trackingFrom).toBeNull();
    expect(o.windows.map((w) => w.players)).toEqual([0, 0, 0]);
    expect(o.trend).toHaveLength(30);
    expect(o.trend[0]?.date).toBe(day(29));
    expect(o.trend[29]?.date).toBe(T);
    expect(o.trend.every((d) => d.players === 0 && d.visitors === null)).toBe(true);
    expect(o.recent).toEqual([]);
    expect(o.modes.find((m) => m.mode === 'daily')?.starts30).toBeNull();
  });

  it('counts players, visitors, new and returning per window', async () => {
    await seed();
    const o = await overview();
    expect(o.trackingFrom).toBe(day(5)); // G's visit is the oldest event
    const [d1, d7, d30] = o.windows;
    // Today: P (A's events today) and E (F's attempt). Both accounts. E is new (first play
    // today); P first played at T-10, so returning. Visitors: A (= P).
    expect(d1).toEqual({
      days: 1,
      from: T,
      players: 2,
      withAccount: 2,
      anonymous: 0,
      newPlayers: 1,
      returning: 1,
      visitors: 1,
    });
    // 7 days: P, B, D, E, H. Anonymous: B, D, H. New: B, E, H. Returning: P (T-10), D (T-40).
    // Visitors: P, B, G.
    expect(d7).toMatchObject({
      players: 5,
      withAccount: 2,
      anonymous: 3,
      newPlayers: 3,
      returning: 2,
      visitors: 3,
    });
    // 30 days: the same five; P's first play (T-10) is inside, so new. Returning: D only.
    expect(d30).toMatchObject({
      players: 5,
      withAccount: 2,
      anonymous: 3,
      newPlayers: 4,
      returning: 1,
      visitors: 3,
    });
  });

  it('the funnel is a cohort of visitors, so no step passes the one before', async () => {
    await seed();
    const o = await overview();
    // Visitors P, B, G. Starters among them: P (daily), B (gauntlet); D and H started without
    // a visit and aren't in it (4 raw starters > 3 visitors). Finishers (a start and a finish):
    // P only (B's round is stored, not an event).
    expect(o.funnel).toMatchObject({ from: day(5), visitors: 3, starters: 2, finishers: 1 });
    expect(o.funnel.starters).toBeLessThanOrEqual(o.funnel.visitors);
    const m = Object.fromEntries(o.funnel.modes.map((x) => [x.mode, x]));
    expect(m.daily).toEqual({ mode: 'daily', starters: 1, finishers: 1 });
    expect(m.gauntlet).toEqual({ mode: 'gauntlet', starters: 1, finishers: 0 });
    expect(m.practice).toEqual({ mode: 'practice', starters: 0, finishers: 0 });
    expect(m.tutorial).toEqual({ mode: 'tutorial', starters: 0, finishers: 0 });
  });

  it('modes: players from the union, plays from each mode’s own source', async () => {
    await seed();
    const o = await overview();
    const m = Object.fromEntries(o.modes.map((x) => [x.mode, x]));
    // Daily: P. Starts unknown (tracking began at T-5, inside the 30 days); finishes = runs (1).
    expect(m.daily).toEqual({
      mode: 'daily',
      players1: 1,
      players7: 1,
      players30: 1,
      playersAll: 1,
      starts30: null,
      finishes30: 1,
    });
    // Gauntlet: B. One start (survivor_runs; the start event isn't counted again), one round.
    expect(m.gauntlet).toMatchObject({
      players1: 0,
      players7: 1,
      playersAll: 1,
      starts30: 1,
      finishes30: 1,
    });
    // Eras: E today, D at T-40 (all time only). One attempt and one submit in 30 days.
    expect(m.eras).toMatchObject({
      players1: 1,
      players7: 1,
      players30: 1,
      playersAll: 2,
      starts30: 1,
      finishes30: 1,
    });
    expect(m.practice).toMatchObject({ players1: 0, players7: 1, starts30: 1, finishes30: 0 });
    expect(m.tutorial).toMatchObject({ players7: 1, starts30: 1 });
    expect(m.versus).toMatchObject({ playersAll: 0, starts30: 0, matches30: 1 });
  });

  it('daily starts are known once tracking covers the whole 30 days', async () => {
    await event(G, 40, 'visit', null);
    await event(A, 1, 'start', 'daily');
    const o = await overview();
    expect(o.modes.find((m) => m.mode === 'daily')?.starts30).toBe(1);
    expect(o.funnel.from).toBe(day(29));
  });

  it('the trend: players every day, events null before tracking began', async () => {
    await seed();
    const o = await overview();
    const at = (n: number) => o.trend.find((d) => d.date === day(n));
    expect(at(29)).toEqual({
      date: day(29),
      players: 0,
      withAccount: 0,
      visitors: null,
      starts: null,
      finishes: null,
    });
    // T-10: P's stored run; before tracking, so no event numbers.
    expect(at(10)).toMatchObject({ players: 1, withAccount: 1, visitors: null });
    // T-5: tracking starts (G's visit). Zero-filled from here.
    expect(at(5)).toEqual({
      date: day(5),
      players: 0,
      withAccount: 0,
      visitors: 1,
      starts: 0,
      finishes: 0,
    });
    expect(at(4)).toMatchObject({ visitors: 0, starts: 0, finishes: 0 });
    // Today: P and E; A's visit, start and finish.
    expect(at(0)).toEqual({
      date: T,
      players: 2,
      withAccount: 2,
      visitors: 1,
      starts: 1,
      finishes: 1,
    });
  });

  it('where visitors come from: unknown country, direct referrer', async () => {
    await seed();
    const o = await overview();
    expect(o.countries).toEqual([
      { key: 'GB', visitors: 1 },
      { key: 'unknown', visitors: 1 },
      { key: 'US', visitors: 1 },
    ]);
    expect(o.devices).toEqual([
      { key: 'phone', visitors: 2 },
      { key: 'desktop', visitors: 1 },
    ]);
    expect(o.referrers).toEqual([
      { key: 'direct', visitors: 2 },
      { key: 't.co', visitors: 1 },
    ]);
  });

  it('countries XX and T1 are unknown; past the top 12 the rest is "other"', async () => {
    await event(uuid(100), 0, 'visit', null, { country: 'XX' });
    await event(uuid(101), 0, 'visit', null, { country: 'T1' });
    const o = await overview();
    expect(o.countries).toEqual([{ key: 'unknown', visitors: 2 }]);
    const many = Array.from({ length: 15 }, (_, i) => ({
      key: `C${String.fromCharCode(65 + i)}`,
      visitors: 20 - i,
    }));
    const top = topWithOther(many);
    expect(top).toHaveLength(13);
    expect(top[12]).toEqual({ key: 'other', visitors: 8 + 7 + 6 });
  });

  it('recent players: accounts and anonymous, sorted by last seen, plays per mode', async () => {
    await seed();
    const o = await overview();
    expect(o.recent.map((r) => r.key)).toEqual([P, E, D, B, H, G]);
    const [p, e, d, b, h, g] = o.recent;
    // A linked to P counts once, as the account.
    expect(p).toMatchObject({
      account: true,
      name: 'Pilot',
      alias: '',
      hidden: false,
      firstSeen: ts(10),
      lastSeen: ts(0, '10:20:00'),
      country: 'US',
      device: 'phone',
    });
    expect(p?.plays).toEqual({
      daily: 1,
      gauntlet: 0,
      eras: 0,
      versus: 0,
      practice: 0,
      tutorial: 0,
    });
    // The hidden account is listed, its Eras attempt made on a linked browser.
    expect(e).toMatchObject({ account: true, name: 'Shy', hidden: true });
    expect(e?.plays.eras).toBe(1);
    // Never signed in: listed by alias.
    expect(b).toMatchObject({ account: false, name: '', alias: displayName(B), device: 'phone' });
    expect(b?.country).toBeNull();
    // One Gauntlet run, stored and as an event: one play.
    expect(b?.plays.gauntlet).toBe(1);
    expect(d?.plays).toMatchObject({ eras: 1, practice: 1 });
    expect(d?.firstSeen).toBe(ts(40));
    expect(h?.plays.tutorial).toBe(1);
    expect(g).toMatchObject({ country: 'GB', device: 'desktop' });
    expect(g?.plays.daily).toBe(0);
  });

  it('recent players: calls counted, play time estimated from their activity', async () => {
    const X = uuid(50);
    await event(X, 0, 'visit', null, { time: '09:00:00' });
    await event(X, 0, 'start', 'daily', { time: '09:01:00' });
    await event(X, 0, 'call', 'daily', { time: '09:05:00' });
    await event(X, 0, 'call', 'daily', { time: '09:12:00' });
    // Over an hour later: a new session (the gap isn't counted).
    await event(X, 0, 'resume', 'daily', { time: '10:30:00' });
    await event(X, 0, 'call', 'daily', { time: '10:40:00' });
    const o = await overview();
    const x = o.recent.find((r) => r.key === X);
    expect(x).toMatchObject({ calls: 3, minutes: 12 + 10 });
    // A resume isn't a new play.
    expect(x?.plays.daily).toBe(1);
  });

  it('caps the recent list at 200', async () => {
    const stmts = Array.from({ length: RECENT_LIMIT + 5 }, (_, i) =>
      env.DB.prepare(
        `INSERT INTO events (at, day, anon_id, kind, device) VALUES (?, ?, ?, 'visit', 'phone')`,
      ).bind(
        `${T}T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`,
        T,
        uuid(1000 + i),
      ),
    );
    await env.DB.batch(stmts);
    const o = await overview();
    expect(o.recent).toHaveLength(RECENT_LIMIT);
    expect(o.recent[0]?.key).toBe(uuid(1000 + RECENT_LIMIT + 4));
    expect(o.windows[0]?.visitors).toBe(RECENT_LIMIT + 5);
    expect(o.windows[0]?.players).toBe(0);
  });
});

describe('the Overview campaigns (laststint-marketing spec §11.4)', () => {
  it('is empty without campaign visits', async () => {
    await seed();
    expect((await overview()).campaigns).toEqual([]);
  });

  it('counts each code as a cohort of visitors: visitors, then starters, then finishers', async () => {
    const X1 = uuid(21); // x-a: visits twice, starts and finishes
    const X2 = uuid(22); // x-a: starts only
    const X3 = uuid(23); // x-a: visits only
    const R1 = uuid(24); // rd-b: starts and finishes another mode
    const E1 = uuid(25); // em-c: a finish without a start (not a finisher, as in the funnel)
    const O1 = uuid(26); // x-old: a visit 40 days ago, outside the window
    await event(X1, 2, 'visit', null, { campaign: 'x-a' });
    await event(X1, 1, 'visit', null, { campaign: 'x-a' });
    await event(X1, 1, 'start', 'daily');
    await event(X1, 1, 'finish', 'daily');
    await event(X2, 3, 'visit', null, { campaign: 'x-a' });
    await event(X2, 3, 'start', 'eras');
    await event(X3, 0, 'visit', null, { campaign: 'x-a' });
    await event(R1, 4, 'visit', null, { campaign: 'rd-b' });
    await event(R1, 4, 'start', 'gauntlet');
    await event(R1, 4, 'finish', 'tutorial');
    await event(E1, 5, 'visit', null, { campaign: 'em-c' });
    await event(E1, 5, 'finish', 'daily');
    await event(O1, 40, 'visit', null, { campaign: 'x-old' });
    // A visit without a code isn't a campaign.
    await event(uuid(27), 0, 'visit', null);
    expect((await overview()).campaigns).toEqual([
      { code: 'x-a', visitors: 3, starters: 2, finishers: 1 },
      { code: 'rd-b', visitors: 1, starters: 1, finishers: 1 },
      { code: 'em-c', visitors: 1, starters: 0, finishers: 0 },
    ]);
  });

  it('a browser linked to an account counts as its account', async () => {
    await account(P, 'Pilot');
    await link(A, P);
    await event(A, 1, 'visit', null, { campaign: 'x-a' });
    await event(P, 1, 'visit', null, { campaign: 'x-a' });
    await event(P, 1, 'start', 'daily');
    expect((await overview()).campaigns).toEqual([
      { code: 'x-a', visitors: 1, starters: 1, finishers: 0 },
    ]);
  });

  it('sorts by finishers, visitors, then code, and keeps the top 50', async () => {
    const n = CAMPAIGN_LIMIT + 5;
    await env.DB.batch(
      Array.from({ length: n }, (_, i) =>
        env.DB.prepare(
          `INSERT INTO events (at, day, anon_id, kind, mode, page, device, campaign)
           VALUES (?, ?, ?, 'visit', NULL, 'daily', 'phone', ?)`,
        ).bind(ts(1), day(1), uuid(100 + i), `x-c${String(n - i).padStart(3, '0')}`),
      ),
    );
    // One code with two visitors goes first.
    await event(uuid(300), 1, 'visit', null, { campaign: 'x-c055' });
    const c = (await overview()).campaigns;
    expect(c).toHaveLength(CAMPAIGN_LIMIT);
    expect(c[0]).toEqual({ code: 'x-c055', visitors: 2, starters: 0, finishers: 0 });
    expect(c[1]?.code).toBe('x-c001');
    expect(c.at(-1)?.code).toBe('x-c049');
  });
});

describe('playMinutes', () => {
  it('sums the gaps within sessions, skipping gaps over 30 minutes', () => {
    expect(playMinutes([])).toBe(0);
    expect(playMinutes(['2026-12-10T12:00:00Z'])).toBe(0);
    expect(
      playMinutes([
        '2026-12-10T12:20:00Z',
        '2026-12-10T12:00:00Z', // any order
        '2026-12-10T12:50:00Z', // 30 minutes: still the same session
        '2026-12-10T14:00:00Z', // 70 minutes: a new one
        '2026-12-10T14:05:00Z',
        'not a time',
      ]),
    ).toBe(20 + 30 + 5);
  });
});
