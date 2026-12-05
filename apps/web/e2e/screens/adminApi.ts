// A fake admin API for the admin screen specs (docs/test-suite-spec.md S3, L2): every
// /api/admin/* route the admin page calls, plus /api/announcement, answered from state held in the
// test, so a change (publish a race, set a day, edit a ticket) shows on the next load the way the
// Worker would show it, and is written to the Log the way the Worker logs it (adminLog.ts).
// Every request is logged (method, path, query, body, Authorization) so a test checks what a
// control sent. `fail` makes the next matching call answer with an error the Worker's way
// ({ error, detail }); `hold` keeps a call waiting, for loading and busy states.
// Nothing leaves the machine: requests to any other origin are aborted, and the game's own
// pages ('/', '/?race=...') are answered with a stub page so a link out of the admin page can be
// followed without loading the game.
//
// The clock is fixed (2026-11-11 12:00 UTC) so "today", "the last 7 days" and the Runs tab's
// default date are the same on every run. The shapes copy src/admin/v2.ts, players.ts and
// tickets.ts (type-only imports, erased at run time).

import type { Page } from '@playwright/test';
import type {
  Contact,
  MarketingSettings,
  MarketingSummary,
  QueueItemView,
  Subreddit,
} from '../../src/admin/marketing.js';
import type { AdminOverview, Mode, RecentPlayer } from '../../src/admin/overview.js';
import type { AdminPlayer } from '../../src/admin/players.js';
import type { Ticket } from '../../src/admin/tickets.js';
import type {
  AdminEra,
  AdminRun,
  AdminStats,
  AdminToday,
  Announcement,
  LiveRoom,
  LogEntry,
  RunDetail,
  TodayDay,
  VersusMatch,
} from '../../src/admin/v2.js';
import { expect } from '../coverage.js';

export const TODAY = '2026-11-11';
export const NOW = Date.parse(`${TODAY}T12:00:00.000Z`);
export const EMAIL = 'admin@example.com';
export const OTHER = 'purohit.abhiram@gmail.com';
const TOKEN_KEY = 'pitwall:admin-token';

/** A stand-in Google ID token: the page reads only its expiry (`exp`, seconds). */
export function token(exp = Date.UTC(2100, 0, 1)): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'none' })}.${part({ exp: Math.floor(exp / 1000) })}.x`;
}

/** Start the page signed in (the token in sessionStorage, as the Google callback leaves it). */
export async function signIn(page: Page, value = token()) {
  await page.addInitScript(
    ([key, v]) => {
      // Only on the first load: a test that signs out and reloads stays signed out.
      if (!sessionStorage.getItem('e2e:seeded')) {
        sessionStorage.setItem(key as string, v as string);
        sessionStorage.setItem('e2e:seeded', '1');
      }
    },
    [TOKEN_KEY, value],
  );
}

export const storedToken = (page: Page) =>
  page.evaluate((key) => sessionStorage.getItem(key), TOKEN_KEY);

// ---- Fixtures ------------------------------------------------------------------------------

export const iso = (daysAgo: number, time = '10:00:00') =>
  new Date(Date.parse(`${TODAY}T${time}.000Z`) - daysAgo * 86_400_000).toISOString();

export function day(date: string, number: number, over: Partial<TodayDay> = {}): TodayDay {
  return {
    date,
    number,
    raceId: 'abu-dhabi-2021',
    name: 'Abu Dhabi 2021: Hamilton vs Verstappen',
    runs: 0,
    current: true,
    ...over,
  };
}

export function run(id: string, over: Partial<AdminRun> = {}): AdminRun {
  return {
    mode: 'daily',
    id,
    date: TODAY,
    at: `${TODAY}T10:00:00.000Z`,
    raceId: 'abu-dhabi-2021',
    raceName: 'Abu Dhabi 2021',
    playerKey: 'p1',
    player: { id: 'p1', name: 'Ann', email: 'ann@example.com' },
    name: 'Fast Ann',
    score: 80,
    result: 'P1',
    verified: true,
    corrected: false,
    disqualified: false,
    ...over,
  };
}

export function player(id: string, over: Partial<AdminPlayer> = {}): AdminPlayer {
  return {
    id,
    name: '',
    email: `${id}@example.com`,
    displayName: '',
    favouriteTeam: '',
    provider: 'google',
    createdAt: iso(30),
    devices: 1,
    dailyRuns: 0,
    gauntletRuns: 0,
    lastPlayed: null,
    hidden: false,
    ...over,
  };
}

export function ticket(id: number, over: Partial<Ticket> = {}): Ticket {
  return {
    id,
    title: `Ticket ${id}`,
    description: 'What to change.',
    category: 'bug',
    status: 'open',
    notes: '',
    source: '',
    createdBy: '',
    assignee: '',
    createdAt: NOW - (10 - id) * 86_400_000,
    updatedAt: NOW - (10 - id) * 86_400_000,
    completedAt: null,
    ...over,
  };
}

/** An era of `n` races, the first `published` of them published. */
export function era(
  id: number,
  over: Partial<Omit<AdminEra, 'races' | 'published'>> & { published?: number } = {},
): AdminEra {
  const published = over.published ?? 10;
  const races = Array.from({ length: 10 }, (_, i) => ({
    raceId: `e${id}-race-${i + 1}`,
    name: `E${id} Race ${i + 1}`,
    position: i + 1,
    published: i < published,
    file: true,
    attempts: i,
    players: Math.floor(i / 2),
  }));
  return {
    id,
    name: `Era ${id} name`,
    years: '2022–2025',
    playOrder: 11 - id,
    releasedAt: null,
    status: 'coming-soon',
    ...over,
    published,
    races,
  };
}

export const STATS: AdminStats = {
  from: '2026-10-13',
  to: TODAY,
  daily: {
    days: [
      { date: '2026-11-10', players: 9, finished: 0.75, meanScore: 64.2 },
      { date: TODAY, players: 12, finished: 0.9, meanScore: 71.5 },
    ],
    missed: [
      {
        date: TODAY,
        raceId: 'abu-dhabi-2021',
        raceName: 'Abu Dhabi 2021',
        momentId: 'sc-stop',
        lap: 53,
        optionId: 'stay',
        option: 'Stay out',
        runs: 5,
        share: 0.42,
      },
      {
        date: '2026-11-10',
        raceId: 'spain-2020',
        raceName: 'Spain 2020',
        momentId: 'cliff',
        lap: null,
        optionId: 'box-HARD',
        option: 'Box: hards',
        runs: 2,
        share: 0.2,
      },
    ],
  },
  gauntlet: {
    started: 30,
    startedRecent: 12,
    rounds: [
      { rounds: 1, runs: 14 },
      { rounds: 2, runs: 8 },
    ],
    best: { name: 'Fast Ann', rounds: 6, meanScore: 82, date: TODAY },
  },
  eras: {
    eras: [{ id: 10, name: 'Ground-effect era', attempts: 4, stars: 5, players: 2 }],
    playersWithStar: 2,
  },
  versus: {
    days: [
      { date: '2026-11-10', matches: 1 },
      { date: TODAY, matches: 3 },
    ],
    total: 4,
  },
  accounts: {
    total: 20,
    days: [
      { date: '2026-11-10', signups: 1 },
      { date: TODAY, signups: 2 },
    ],
    signedInShare: 0.25,
    recentPlayers: 40,
  },
};

const NO_PLAYS: Record<Mode, number> = {
  daily: 0,
  gauntlet: 0,
  eras: 0,
  versus: 0,
  practice: 0,
  tutorial: 0,
};

/** A recent player for the Overview fixture. */
export function recent(key: string, over: Partial<RecentPlayer> = {}): RecentPlayer {
  return {
    key,
    account: false,
    name: '',
    alias: '',
    hidden: false,
    firstSeen: iso(5),
    lastSeen: iso(0),
    plays: { ...NO_PLAYS },
    country: null,
    device: null,
    ...over,
  };
}

/** The 30 days to TODAY, oldest first. */
const TREND_DATES = Array.from({ length: 30 }, (_, i) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) - (29 - i) * 86_400_000).toISOString().slice(0, 10),
);

/**
 * The Overview (docs/admin-tracking-spec.md T4): tracking from 2026-11-05, two accounts (one
 * hidden) and anonymous players, every mode, countries, devices and referrers, and 62 recent
 * players (so "Show more" has a second page).
 */
export function overviewFixture(): AdminOverview {
  const anon = Array.from({ length: 59 }, (_, i) =>
    recent(`a${String(i).padStart(3, '0')}c0ffee-0000-4000-8000-000000000000`, {
      alias: `Guest ${1000 + i}`,
      firstSeen: iso(6),
      lastSeen: iso(1 + (i % 6), '09:00:00'),
      plays: { ...NO_PLAYS, daily: 1 },
      country: i % 2 ? 'GB' : 'US',
      device: i % 3 ? 'phone' : 'desktop',
    }),
  );
  return {
    today: TODAY,
    trackingFrom: '2026-11-05',
    windows: [
      {
        days: 1,
        from: TODAY,
        players: 14,
        withAccount: 4,
        anonymous: 10,
        newPlayers: 6,
        returning: 8,
        visitors: 21,
      },
      {
        days: 7,
        from: '2026-11-05',
        players: 48,
        withAccount: 9,
        anonymous: 39,
        newPlayers: 30,
        returning: 18,
        visitors: 70,
      },
      {
        days: 30,
        from: '2026-10-13',
        players: 95,
        withAccount: 15,
        anonymous: 80,
        newPlayers: 60,
        returning: 35,
        visitors: 70,
      },
    ],
    funnel: {
      from: '2026-11-05',
      visitors: 70,
      starters: 49,
      finishers: 35,
      modes: [
        { mode: 'daily', starters: 40, finishers: 32 },
        { mode: 'gauntlet', starters: 8, finishers: 5 },
        { mode: 'eras', starters: 4, finishers: 2 },
        { mode: 'versus', starters: 0, finishers: 0 },
        { mode: 'practice', starters: 2, finishers: 0 },
        { mode: 'tutorial', starters: 6, finishers: 6 },
      ],
    },
    modes: [
      {
        mode: 'daily',
        players1: 12,
        players7: 40,
        players30: 80,
        playersAll: 120,
        starts30: null,
        finishes30: 210,
      },
      {
        mode: 'gauntlet',
        players1: 2,
        players7: 8,
        players30: 15,
        playersAll: 22,
        starts30: 31,
        finishes30: 44,
      },
      {
        mode: 'eras',
        players1: 1,
        players7: 4,
        players30: 4,
        playersAll: 5,
        starts30: 9,
        finishes30: 6,
      },
      {
        mode: 'versus',
        players1: 0,
        players7: 0,
        players30: 0,
        playersAll: 0,
        starts30: 0,
        finishes30: 0,
        matches30: 0,
      },
      {
        mode: 'practice',
        players1: 0,
        players7: 2,
        players30: 2,
        playersAll: 2,
        starts30: 2,
        finishes30: 0,
      },
      {
        mode: 'tutorial',
        players1: 1,
        players7: 6,
        players30: 6,
        playersAll: 6,
        starts30: 6,
        finishes30: 6,
      },
    ],
    trend: TREND_DATES.map((date, i) => {
      const tracked = date >= '2026-11-05';
      return {
        date,
        players: 3 + (i % 5),
        withAccount: i % 3,
        visitors: tracked ? 8 + (i % 4) : null,
        starts: tracked ? 6 + (i % 3) : null,
        finishes: tracked ? 4 + (i % 2) : null,
      };
    }),
    countries: [
      { key: 'GB', visitors: 30 },
      { key: 'US', visitors: 25 },
      { key: 'IN', visitors: 10 },
      { key: 'unknown', visitors: 5 },
    ],
    devices: [
      { key: 'phone', visitors: 50 },
      { key: 'desktop', visitors: 15 },
      { key: 'tablet', visitors: 5 },
    ],
    referrers: [
      { key: 'direct', visitors: 40 },
      { key: 'instagram.com', visitors: 20 },
      { key: 't.co', visitors: 10 },
    ],
    campaigns: [
      { code: 'x-daily-34', visitors: 12, starters: 9, finishers: 6 },
      { code: 'rd-formulaone-1204', visitors: 8, starters: 4, finishers: 2 },
      { code: 'em-missedapex', visitors: 3, starters: 0, finishers: 0 },
    ],
    recent: [
      recent('p1', {
        account: true,
        name: 'Fast Ann',
        firstSeen: iso(20),
        lastSeen: iso(0, '11:00:00'),
        plays: { ...NO_PLAYS, daily: 12, gauntlet: 3, eras: 2 },
        country: 'GB',
        device: 'phone',
      }),
      recent('7f3a9c21-1111-4111-8111-111111111111', {
        alias: 'Late Apex',
        firstSeen: iso(3),
        lastSeen: iso(0, '10:30:00'),
        plays: { ...NO_PLAYS, daily: 2, tutorial: 1 },
        country: 'US',
        device: 'desktop',
      }),
      recent('p2', {
        account: true,
        name: 'Bo',
        hidden: true,
        firstSeen: iso(9),
        lastSeen: iso(0, '08:00:00'),
        plays: { ...NO_PLAYS, gauntlet: 4 },
      }),
      ...anon,
    ],
  };
}

export interface State {
  email: string;
  /** /api/admin/me's role: 'run' is the marketing browser run's own account (Marketing only). */
  role?: 'owner' | 'run';
  announcement: Announcement | null;
  today: AdminToday;
  schedule: { today: string; days: TodayDay[] };
  /** Whether the signed-in admin has a run on today's daily (Clear my run today). */
  ownRun: boolean;
  eras: { eras: AdminEra[]; needed: number };
  runs: AdminRun[];
  details: Record<string, RunDetail>;
  players: { total: number; players: AdminPlayer[] };
  versus: { rooms: LiveRoom[]; matches: VersusMatch[] };
  stats: AdminStats;
  overview: AdminOverview;
  tickets: { tickets: Ticket[]; admins: string[]; me: string };
  log: { entries: LogEntry[]; actions: string[] };
  marketing: MarketingState;
}

// ---- Marketing (the marketing Worker behind /api/admin/marketing/*, its spec §4.4) ----------

export interface MarketingState {
  /** The proxy answers 503 marketing-off (the Worker isn't connected). */
  off: boolean;
  summary: MarketingSummary;
  items: QueueItemView[];
  settings: MarketingSettings;
  contacts: Contact[];
  /** Item IDs whose claim answers 429 cap-reached. */
  capFull?: string[];
  /** Bodies sent to POST /browser/drafts and /contacts/:id/replied. */
  drafts: Record<string, unknown>[];
  replied: Array<Record<string, unknown>>;
  /** Sent Reddit item IDs GET /browser/checks lists as due (H1.6). */
  checksDue?: string[];
  /** Bodies sent to POST /browser/items/:id/check, with the item ID. */
  checked?: Array<{ id: string; removed: boolean }>;
  /** The subreddit registry (GET /subreddits). */
  subreddits?: Subreddit[];
  /** Runs started (POST /browser/runs) and ended (with their summary). */
  runs?: Array<{ run_id: string; kind: string; summary?: string }>;
  /** POST /browser/runs answers stop with this reason (kill switch, already ran). */
  runStop?: string;
  /** Bodies sent to POST /contacts. */
  added?: Array<Record<string, unknown>>;
}

export function queueItem(id: string, over: Partial<QueueItemView> = {}): QueueItemView {
  return {
    id,
    created_at: iso(0, '08:00:00'),
    platform: 'x',
    kind: 'x_post',
    lane: 'approve',
    target_key: 'x:self',
    target_url: null,
    target_label: '@LastStint',
    payload: { text: `Draft ${id}` },
    rationale: 'A daily post for today’s race.',
    risk_note: null,
    checks: [{ name: 'dedupe', pass: true }],
    campaign: null,
    status: 'pending',
    status_reason: null,
    edited: 0,
    expires_at: iso(-1, '07:59:00'),
    sent_at: null,
    result_url: null,
    error: null,
    preview: null,
    targetInfo: null,
    latest_stats: null,
    executor: 'browser',
    ...over,
  };
}

/** A 1×1 PNG, for the media preview. */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

export function marketingFixture(): MarketingState {
  return {
    off: false,
    drafts: [],
    replied: [],
    summary: {
      today_pt: '2026-11-11',
      killSwitch: false,
      senderMode: 'dry',
      budget: { monthUsd: 50, spentUsd: 12.4, reservedUsd: 1.3, remainingUsd: 37.6 },
      caps: [
        { bucket: 'x_own', used: 1, max: 4 },
        { bucket: 'x_dm_first', used: 5, max: 5 },
        { bucket: 'reddit_post', used: 0, max: 1 },
      ],
      pending: 4,
      needsOwner: 2,
      expiringToday: 1,
      connections: {
        x: { connected: true, account: '@LastStint' },
        reddit: { connected: false, problem: 'token expired' },
        google: { connected: true, account: 'hello@laststint.com' },
        youtube: { connected: true },
      },
      lastRun: { kind: 'morning', startedAt: iso(0, '16:00:00'), endedAt: iso(0, '16:09:00') },
    },
    items: [
      queueItem('q-x', {
        created_at: iso(0, '09:00:00'),
        payload: {
          text: 'Today’s race: can you beat the real call? laststint.com/?c=x-daily-40',
          media_keys: ['card-40'],
        },
        preview: 'Today’s race: can you beat the real call? laststint.com/?c=x-daily-40',
        checks: [
          { name: 'no @mentions', pass: true },
          { name: 'length', pass: true },
        ],
      }),
      queueItem('q-reddit', {
        created_at: iso(0, '08:30:00'),
        platform: 'reddit',
        kind: 'reddit_post',
        target_key: 'reddit:sub:formulaone',
        target_url: 'https://www.reddit.com/r/formulaone',
        target_label: 'r/formulaone',
        payload: {
          sub: 'formulaone',
          kind: 'self',
          title: 'I made a strategy game',
          body: 'Hi all.',
        },
        // An older Worker sent the payload object as the preview; the card shows the payload's
        // text instead of crashing.
        preview: { sub: 'formulaone', title: 'I made a strategy game', body: 'Hi all.' },
        rationale: 'Self-promotion Saturday thread allowed.',
        risk_note: 'Mods remove low-effort posts.',
        checks: { rules: { pass: true, detail: 'checked 10 min ago' }, cooldown: false },
        expires_at: iso(-6),
        targetInfo: {
          subreddit: {
            name: 'formulaone',
            rulesSummary: 'Self-promotion on Saturdays only.',
            rulesFetchedAt: iso(1),
          },
        },
      }),
      queueItem('q-email', {
        created_at: iso(0, '08:00:00'),
        platform: 'email',
        kind: 'email_new',
        target_key: 'email:ann@creator.test',
        target_url: 'https://www.youtube.com/@anncreates',
        target_label: 'Ann Creates',
        payload: { to: 'ann@creator.test', subject: 'A daily F1 strategy game', body: 'Hi Ann,' },
        rationale: 'Covers strategy calls weekly.',
        targetInfo: {
          creator: { name: 'Ann Creates', audience: 12000, fit: 4, hook: 'Monaco 1988 video' },
        },
      }),
      queueItem('q-dm', {
        created_at: iso(0, '07:00:00'),
        kind: 'x_dm_first',
        target_key: 'x:user:42',
        target_url: 'https://x.com/f1fan',
        target_label: '@f1fan',
        payload: {
          participant_id: '42',
          username: 'f1fan',
          text: 'Hi! Thought you might like this.',
        },
        targetInfo: { x: { author: 'f1fan', text: 'Who else misses refuelling?' } },
      }),
      queueItem('q-ready-x', {
        status: 'approved',
        target_label: '@LastStint (results)',
        created_at: iso(1, '09:00:00'),
        payload: { text: 'Can you beat the real call today? laststint.com/?c=x-daily-41' },
      }),
      queueItem('q-ready-email', {
        status: 'approved',
        platform: 'email',
        kind: 'email_new',
        target_key: 'email:cy@creator.test',
        target_label: 'Cy Racing',
        payload: { contact_id: 'c4', subject: 'A strategy game', body: 'Hi Cy,' },
      }),
      queueItem('q-claimed', {
        status: 'sending',
        platform: 'reddit',
        kind: 'reddit_comment',
        target_label: 'r/F1Technical thread',
        lease_expires_at: iso(0, '12:10:00'),
        claimed_by: 'browser:other@example.com',
        payload: { text: 'Good question.' },
      }),
      queueItem('q-sent-email', {
        status: 'sent',
        sent_at: iso(2),
        platform: 'email',
        kind: 'email_new',
        target_label: 'Dee Pits',
        payload: { contact_id: 'c3', subject: 'Hello', body: 'Hi Dee,' },
      }),
      queueItem('q-manual', {
        status: 'needs_owner',
        executor: 'manual',
        platform: 'reddit',
        kind: 'reddit_post',
        target_label: 'r/F1Game',
        status_reason: 'reddit_mode manual: post it yourself',
        result_url: 'https://www.reddit.com/r/F1Game/submit?title=Hi',
        payload: { title: 'Hi', body: 'A strategy game.' },
      }),
      queueItem('q-discord', {
        status: 'needs_owner',
        executor: 'manual',
        platform: 'discord',
        kind: 'manual_dm',
        target_label: 'F1 Strategy server',
        target_url: 'https://discord.gg/example',
        payload: { handle: 'mod', url: 'https://discord.gg/example', text: 'Hello mods.' },
      }),
      queueItem('q-sent', {
        status: 'sent',
        sent_at: iso(1),
        target_label: '@LastStint',
        result_url: 'https://x.com/LastStint/status/1',
        latest_stats: { likes: 4, replies: 1 },
      }),
      queueItem('q-old', { status: 'sent', sent_at: iso(10), target_label: 'old one' }),
    ],
    settings: {
      x_approval_until: '2026-11-25',
      reddit_mode: 'api',
      postal_address: '',
      monthly_budget_usd: 50,
      caps: { x_own: 4, x_dm_first: 5, reddit_post: 1 },
    },
    subreddits: [
      {
        name: 'formulaone',
        cooldown_days: 14,
        last_post_at: null,
        removals: 0,
        never: 0,
        modmail_first: 0,
        rules_summary: 'Self-promotion on Saturdays only.',
      },
      {
        name: 'formula1',
        cooldown_days: 30,
        removals: 0,
        never: 0,
        modmail_first: 1,
        rules_summary: 'Ask the mods first.',
      },
      {
        name: 'f1game',
        cooldown_days: 14,
        removals: 2,
        never: 1,
        never_reason: 'two removals',
        modmail_first: 0,
      },
    ],
    contacts: [
      {
        id: 'c1',
        name: 'Bo Laps',
        platform: 'youtube',
        url: 'https://www.youtube.com/@bolaps',
        contact_route: 'about-page-manual',
        email: null,
        audience: 5400,
        status: 'found',
      },
      {
        id: 'c2',
        name: 'Has Email',
        platform: 'youtube',
        url: 'https://www.youtube.com/@has',
        contact_route: 'about-page-manual',
        email: 'has@x.test',
        status: 'ready',
      },
    ],
  };
}

export function defaultState(): State {
  const runs = [
    run('r1', { verified: false }),
    run('r2', {
      mode: 'gauntlet',
      name: 'Undercut',
      playerKey: 'p2',
      player: { id: 'p2', name: 'Bo', email: 'bo@example.com' },
      raceName: '',
      score: 72.46,
      result: '3 rounds',
      corrected: true,
    }),
    run('r3', {
      mode: 'eras',
      name: 'Guest 4821',
      playerKey: 'anon-1',
      player: null,
      raceName: 'Monaco 1984',
      score: null,
      result: 'DNF',
    }),
  ];
  const call = (momentId: string, chosen: string, band: string, best: string) => ({
    momentId,
    lap: 53,
    chosen,
    band,
    points: band === 'green' ? 100 : 40,
    best,
    real: best,
    matchedReal: chosen === best,
  });
  return {
    email: EMAIL,
    announcement: null,
    today: {
      today: TODAY,
      days: {
        today: day(TODAY, 40, { runs: 2 }),
        tomorrow: day('2026-11-12', 41, { current: false, name: 'Spain 2020' }),
      },
      queue: { days: 3, low: true, warnUnder: 7 },
      stale: [
        day('2026-11-12', 41, { current: false, name: 'Spain 2020' }),
        day('2026-11-13', 42, { current: false, name: 'Canada 2022', runs: 1 }),
      ],
      runs: { total: 12, verified: 10, corrected: 1, unverified: 2 },
    },
    schedule: {
      today: TODAY,
      days: [
        day('2026-11-10', 39, { runs: 0 }),
        day(TODAY, 40, { runs: 3 }),
        day('2026-11-12', 41, { raceId: 'canada-2022', current: false }),
        day('2026-11-13', 42, { raceId: 'spain-2020' }),
      ],
    },
    ownRun: true,
    eras: {
      needed: 10,
      eras: [
        era(10, { name: 'Ground-effect era' }),
        era(9, { published: 9, name: 'Hybrid era', years: '2014–2021' }),
        era(8, { status: 'released', releasedAt: iso(20, '00:00:00'), name: 'V8 era' }),
        era(7, { status: 'scheduled', releasedAt: '2027-01-01T00:00:00.000Z', name: 'Refuel era' }),
      ],
    },
    runs,
    details: {
      'daily/r1': {
        run: runs[0] as AdminRun,
        calls: [
          call('sc-stop', 'box-HARD', 'green', 'box-HARD'),
          call('vsc', 'stay', 'red', 'box'),
        ],
      },
      'gauntlet/r2': {
        run: runs[1] as AdminRun,
        calls: [],
        rounds: [
          {
            round: 1,
            raceId: 'spain-2020',
            raceName: 'Spain 2020',
            score: 85,
            won: true,
            verified: true,
            corrected: true,
            calls: [call('cliff', 'stay', 'yellow', 'box-MEDIUM')],
          },
          {
            round: 2,
            raceId: 'canada-2022',
            raceName: 'Canada 2022',
            score: null,
            won: null,
            verified: false,
            corrected: false,
            calls: [],
          },
        ],
      },
      'eras/r3': { run: runs[2] as AdminRun, calls: [] },
    },
    players: {
      total: 3,
      players: [
        player('p1', {
          name: 'Ann',
          email: 'ann@example.com',
          displayName: 'Fast Ann',
          favouriteTeam: 'McLaren',
          createdAt: iso(2),
          devices: 2,
          dailyRuns: 12,
          gauntletRuns: 3,
          lastPlayed: iso(0),
        }),
        player('p2', { name: 'Bo', email: 'bo@example.com', provider: 'email', dailyRuns: 1 }),
        player('p3', { name: '', email: '', createdAt: iso(60), lastPlayed: iso(9) }),
      ],
    },
    versus: {
      rooms: [
        {
          code: 'QWER',
          track: 'monza',
          phase: 'race',
          players: ['Alex', 'Sam'],
          lap: 4,
          openedAt: `${TODAY}T09:00:00.000Z`,
          updatedAt: `${TODAY}T09:05:00.000Z`,
        },
        {
          code: 'ZXCV',
          track: 'not-a-track',
          phase: 'lobby',
          players: [],
          lap: 0,
          openedAt: `${TODAY}T09:30:00.000Z`,
          updatedAt: `${TODAY}T09:30:00.000Z`,
        },
      ],
      matches: [
        {
          id: 1,
          code: 'ABCD',
          track: 'bahrain',
          players: ['Alex', 'Sam'],
          cars: [
            { car: 'bullet', startTyre: 'SOFT' },
            { car: 'glider', startTyre: 'MEDIUM' },
          ],
          winner: 0,
          gap: 1.4,
          forfeit: null,
          battles: 2,
          startedAt: `${TODAY}T08:00:00.000Z`,
          finishedAt: `${TODAY}T08:03:00.000Z`,
        },
        {
          id: 2,
          code: 'EFGH',
          track: 'monza',
          players: ['Kim', ''],
          cars: [],
          winner: 1,
          gap: null,
          forfeit: 0,
          battles: 0,
          startedAt: `${TODAY}T07:00:00.000Z`,
          finishedAt: `${TODAY}T07:01:00.000Z`,
        },
        {
          id: 3,
          code: 'IJKL',
          track: 'monza',
          players: ['Lee', 'Max'],
          cars: [],
          winner: null,
          gap: null,
          forfeit: null,
          battles: 1,
          startedAt: `${TODAY}T06:00:00.000Z`,
          finishedAt: `${TODAY}T06:04:00.000Z`,
        },
      ],
    },
    stats: structuredClone(STATS),
    overview: overviewFixture(),
    tickets: {
      admins: [EMAIL, OTHER],
      me: EMAIL,
      tickets: [
        ticket(1, {
          title: 'Make hard tyres last longer',
          description: 'Hards fall off too early.',
          notes: 'Check the 2021 data.',
          source: 'Game changes.pdf p1',
          createdBy: OTHER,
        }),
        ticket(2, {
          title: 'Add wet tyres',
          category: 'feature',
          status: 'in_progress',
          assignee: OTHER,
        }),
        ticket(3, { title: 'Add a favicon', category: 'ui', status: 'in_progress' }),
        ticket(4, { title: 'Taken already', category: 'ui', assignee: EMAIL, description: '' }),
        ticket(5, {
          title: 'Slow the race down',
          category: 'ui',
          status: 'done',
          completedAt: NOW - 86_400_000,
        }),
      ],
    },
    log: {
      actions: ['publish', 'release', 'announcement'],
      entries: [
        {
          id: 3,
          at: `${TODAY}T07:00:00.000Z`,
          email: EMAIL,
          action: 'publish',
          detail: { raceId: 'race-1', published: true },
        },
        {
          id: 2,
          at: `${TODAY}T06:00:00.000Z`,
          email: OTHER,
          action: 'release',
          detail: { eraId: 10, to: null },
        },
        {
          id: 1,
          at: `${TODAY}T05:00:00.000Z`,
          email: EMAIL,
          action: 'announcement',
          detail: { set: { text: 'Servers move tonight.' } },
        },
      ],
    },
    marketing: marketingFixture(),
  };
}

// ---- The fake ------------------------------------------------------------------------------

export interface Sent {
  method: string;
  path: string;
  /** The query string, without '?' ('' when none). */
  query: string;
  body: unknown;
  auth: string | null;
}

export interface Failure {
  status: number;
  error?: string;
  detail?: string;
  /** Abort the request instead (a network failure). */
  abort?: boolean;
}

type Rule = { method: string; path: string | RegExp; times: number; failure: Failure };
type Hold = { method: string; path: string | RegExp; release: Promise<void> };

const matches = (p: string | RegExp, path: string) =>
  typeof p === 'string' ? p === path : p.test(path);

class Refused extends Error {
  status: number;
  error: string;
  detail?: string;
  constructor(status: number, error: string, detail?: string) {
    super(error);
    this.status = status;
    this.error = error;
    this.detail = detail;
  }
}

export interface FakeAdmin {
  state: State;
  sent: Sent[];
  /** Requests sent with this method and path (the query left off). */
  calls(method: string, path: string | RegExp): Sent[];
  /** The body of the last request with this method and path. */
  last(method: string, path: string | RegExp): unknown;
  /** Answer the next `times` matching requests with an error (or a network failure). */
  fail(method: string, path: string | RegExp, failure: Failure, times?: number): void;
  /** Hold matching requests until the returned function is called. */
  hold(method: string, path: string | RegExp): () => void;
}

/** The game's pages answer with this stub, so links out of the admin page stay offline. */
export const STUB_PAGE = 'Stub: the game';

/**
 * Install the fake on the page (before the first goto). `edit` changes the starting state.
 * The clock is fixed at NOW.
 */
export async function fakeAdmin(page: Page, edit?: (s: State) => void): Promise<FakeAdmin> {
  const state = defaultState();
  edit?.(state);
  const sent: Sent[] = [];
  const rules: Rule[] = [];
  const holds: Hold[] = [];
  await page.clock.setFixedTime(NOW);

  // Anything off this machine: aborted (map tiles, fonts, Google's sign-in script).
  await page.route(
    (url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1',
    (route) => route.abort(),
  );
  // The game's pages: a stub, so following a link out of the admin page loads nothing.
  await page.route(
    (url) => url.pathname === '/',
    (route) =>
      route.request().isNavigationRequest()
        ? route.fulfill({ contentType: 'text/html', body: `<p>${STUB_PAGE}</p>` })
        : route.fallback(),
  );

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    let body: unknown = null;
    try {
      body = req.postData() ? req.postDataJSON() : null;
    } catch {
      body = req.postData();
    }
    sent.push({
      method,
      path,
      query: url.search.replace(/^\?/, ''),
      body,
      auth: req.headers().authorization ?? null,
    });
    const hold = holds.find((h) => h.method === method && matches(h.path, path));
    if (hold) await hold.release;
    const rule = rules.find((r) => r.times > 0 && r.method === method && matches(r.path, path));
    if (rule) {
      rule.times -= 1;
      if (rule.failure.abort) return route.abort();
      return route.fulfill({
        status: rule.failure.status,
        json: { error: rule.failure.error ?? 'http-error', detail: rule.failure.detail },
      });
    }
    // The marketing Worker's share-card image (passed through by the proxy).
    if (
      path.startsWith('/api/admin/marketing/media/') &&
      method === 'GET' &&
      !state.marketing.off
    ) {
      return route.fulfill({ contentType: 'image/png', body: PNG });
    }
    try {
      const json = answer(state, method, path, url.searchParams, body as Record<string, unknown>);
      if (json === undefined) return route.fulfill({ status: 404, json: { error: 'not-found' } });
      return route.fulfill({ json });
    } catch (e) {
      if (e instanceof Refused) {
        const reasons = (e as Refused & { reasons?: string[] }).reasons;
        return route.fulfill({
          status: e.status,
          json: { error: e.error, detail: e.detail, ...(reasons ? { reasons } : {}) },
        });
      }
      throw e;
    }
  });

  return {
    state,
    sent,
    calls: (method, path) => sent.filter((s) => s.method === method && matches(path, s.path)),
    last: (method, path) =>
      sent.filter((s) => s.method === method && matches(path, s.path)).at(-1)?.body,
    fail: (method, path, failure, times = 1) => {
      rules.push({ method, path, failure, times });
    },
    hold: (method, path) => {
      let release = () => {};
      const h: Hold = {
        method,
        path,
        release: new Promise<void>((r) => {
          release = r;
        }),
      };
      holds.push(h);
      return () => {
        holds.splice(holds.indexOf(h), 1);
        release();
      };
    },
  };
}

/** Log a change the way the Worker does (adminLog.ts): newest first, the same detail shapes. */
function audit(s: State, action: string, detail: unknown) {
  const id = Math.max(0, ...s.log.entries.map((e) => e.id)) + 1;
  s.log.entries.unshift({ id, at: new Date(NOW).toISOString(), email: s.email, action, detail });
}

/** The Worker's answers, from (and changing) the state. undefined: no such route (404). */
function answer(
  s: State,
  method: string,
  path: string,
  q: URLSearchParams,
  b: Record<string, unknown>,
): unknown {
  const get = method === 'GET';
  if (path === '/api/announcement' && get) return { announcement: s.announcement };
  if (path === '/api/admin/me' && get) {
    return { email: s.email, admin: s.role !== 'run', role: s.role ?? 'owner' };
  }
  if (path === '/api/admin/today' && get) return s.today;

  if (path === '/api/admin/announcement' && method === 'POST') {
    s.announcement = {
      id: (s.announcement?.id ?? 0) + 1,
      text: String(b.text),
      tone: b.tone === 'warning' ? 'warning' : 'info',
      endsAt: (b.endsAt as string | null) ?? null,
      createdAt: new Date(NOW).toISOString(),
    };
    audit(s, 'announcement', { set: s.announcement });
    return { announcement: s.announcement };
  }
  if (path === '/api/admin/announcement/clear' && method === 'POST') {
    audit(s, 'announcement', { cleared: s.announcement?.id ?? null });
    s.announcement = null;
    return { announcement: null };
  }

  if (path === '/api/admin/repin' && method === 'POST') {
    const repinned = s.today.stale.filter((d) => d.runs === 0).map((d) => d.date);
    const skipped = s.today.stale.filter((d) => d.runs > 0).map((d) => d.date);
    s.today.stale = s.today.stale.filter((d) => d.runs > 0);
    for (const d of s.schedule.days) if (repinned.includes(d.date)) d.current = true;
    audit(s, 'repin', { repinned, skipped });
    return { repinned, skipped };
  }
  if (path === '/api/admin/schedule' && get) return s.schedule;
  if (path === '/api/admin/schedule' && method === 'POST') {
    const days = Number(b.days);
    if (!Number.isInteger(days) || days < 1 || days > 366) {
      throw new Refused(400, 'bad-request', 'from must be YYYY-MM-DD and days 1-366');
    }
    const last = s.schedule.days.at(-1) as TodayDay;
    const added = Array.from({ length: days }, (_, i) => {
      const date = new Date(Date.parse(`${last.date}T00:00:00Z`) + (i + 1) * 86_400_000)
        .toISOString()
        .slice(0, 10);
      return day(date, last.number + i + 1, { raceId: (b.raceId as string) ?? 'abu-dhabi-2021' });
    });
    s.schedule.days.push(...added);
    const out = added.map(({ date, number, raceId }) => ({ date, number, raceId }));
    audit(s, 'schedule', { from: b.from, days, raceId: b.raceId ?? null, added: out });
    return { added: out };
  }
  if (path === '/api/admin/day' && method === 'POST') {
    const d = s.schedule.days.find((x) => x.date === b.date);
    if (!d) throw new Refused(404, 'no-day');
    if (d.runs > 0) throw new Refused(409, 'day-has-runs', `${d.date} has runs`);
    d.raceId = String(b.raceId);
    audit(s, 'day', { date: d.date, raceId: d.raceId });
    return { date: d.date, raceId: d.raceId };
  }
  if (path === '/api/admin/runs/clear' && method === 'POST') {
    const cleared = s.ownRun ? 1 : 0;
    s.ownRun = false;
    audit(s, 'clear-run', { date: b.date, cleared });
    return { cleared };
  }

  if (path === '/api/admin/eras' && get) return s.eras;
  if (path === '/api/admin/eras/race' && method === 'POST') {
    const e = s.eras.eras.find((x) => x.races.some((r) => r.raceId === b.raceId));
    const r = e?.races.find((x) => x.raceId === b.raceId);
    if (!e || !r) throw new Refused(404, 'no-race', `${String(b.raceId)} is not an Eras race`);
    if (!b.published && e.releasedAt) {
      throw new Refused(
        409,
        'era-released',
        'this era is released or scheduled; clear its release date first',
      );
    }
    r.published = !!b.published;
    e.published = e.races.filter((x) => x.published).length;
    audit(s, 'publish', { raceId: r.raceId, eraId: e.id, published: r.published });
    return { raceId: r.raceId, published: r.published };
  }
  if (path === '/api/admin/eras/release' && method === 'POST') {
    const e = s.eras.eras.find((x) => x.id === b.eraId);
    if (!e) throw new Refused(404, 'no-era', `no era ${String(b.eraId)}`);
    if (b.at !== null && e.published < s.eras.needed) {
      throw new Refused(
        409,
        'too-few-races',
        `an era needs ${s.eras.needed} published races to be released (this one has ${e.published})`,
      );
    }
    if (b.at === null && e.releasedAt && !b.confirm) {
      throw new Refused(409, 'confirm-needed', 'clearing a release needs confirmation');
    }
    const at =
      b.at === null
        ? null
        : b.at === 'now'
          ? new Date(NOW).toISOString()
          : `${String(b.at)}T00:00:00.000Z`;
    const live = !!e.releasedAt && Date.parse(e.releasedAt) <= NOW;
    if (at && live && Date.parse(at) > NOW && !b.confirm) {
      throw new Refused(409, 'confirm-needed', 'moving a released era later needs confirmation');
    }
    audit(s, 'release', { eraId: e.id, from: e.releasedAt, to: at });
    e.releasedAt = at;
    e.status = !at ? 'coming-soon' : Date.parse(at) <= NOW ? 'released' : 'scheduled';
    return { eraId: e.id, releasedAt: at };
  }

  if (path === '/api/admin/runs' && get) {
    const date = q.get('date') ?? '';
    const who = (q.get('player') ?? '').toLowerCase();
    const mode = q.get('mode');
    const runs = s.runs.filter(
      (r) =>
        (!date || r.date === date) &&
        (!mode || r.mode === mode) &&
        (!who ||
          [r.name, r.player?.email ?? '', r.player?.name ?? '', r.playerKey].some((x) =>
            x.toLowerCase().includes(who),
          )),
    );
    return { runs, limit: 200 };
  }
  const detail = /^\/api\/admin\/runs\/(daily|gauntlet|eras)\/(.+)$/.exec(path);
  if (detail && get) {
    const d = s.details[`${detail[1]}/${decodeURIComponent(detail[2] as string)}`];
    if (!d) throw new Refused(404, 'no-run');
    return d;
  }
  if (path === '/api/admin/runs/reverify' && method === 'POST') {
    const marked = b.id
      ? 1
      : s.runs.filter((r) => r.date === b.date && (!b.mode || r.mode === b.mode)).length;
    audit(s, 'reverify', { ...b, marked });
    return { marked };
  }
  if (path === '/api/admin/runs/delete' && method === 'POST') {
    const gone = s.runs.find((r) => r.mode === 'daily' && r.id === b.id);
    if (!gone) throw new Refused(404, 'no-run');
    audit(s, 'delete-run', { id: gone.id, date: gone.date, anonId: 'anon', score: gone.score });
    s.runs = s.runs.filter((r) => r !== gone);
    delete s.details[`daily/${String(b.id)}`];
    return { ok: true };
  }

  if (path === '/api/admin/players' && get) return s.players;
  const pl = /^\/api\/admin\/players\/([^/]+)(\/name|\/hide)?$/.exec(path);
  if (pl) {
    const p = s.players.players.find((x) => x.id === decodeURIComponent(pl[1] as string));
    if (!p) throw new Refused(404, 'no-player');
    if (!pl[2] && get) {
      return {
        player: p,
        browsers: [
          { anonId: `${p.id}-phone`, linkedAt: iso(10) },
          { anonId: `${p.id}-laptop`, linkedAt: iso(5) },
        ],
        streak: { current: 3, best: 5, days: 9 },
        days: p.dailyRuns ? [TODAY, '2026-11-10'] : [],
        runs: s.runs.filter((r) => r.playerKey === p.id),
      };
    }
    if (pl[2] === '/name' && method === 'POST') {
      const name = String(b.displayName ?? '').trim();
      if (name && !/^[A-Za-z0-9 ]{3,20}$/.test(name)) {
        throw new Refused(400, 'bad-name', 'a display name is 3-20 letters, digits or spaces');
      }
      audit(s, 'player-name', { id: p.id, from: p.displayName, to: name });
      p.displayName = name;
      return { id: p.id, displayName: name };
    }
    if (pl[2] === '/hide' && method === 'POST') {
      p.hidden = !!b.hidden;
      audit(s, 'hide', { id: p.id, hidden: p.hidden });
      return { id: p.id, hidden: p.hidden };
    }
  }

  if (path === '/api/admin/versus' && get) return s.versus;
  if (path === '/api/admin/overview' && get) return s.overview;
  if (path === '/api/admin/stats' && get) return s.stats;

  if (path === '/api/admin/tickets' && get) return s.tickets;
  if (path === '/api/admin/tickets' && method === 'POST') {
    const t = ticket(Math.max(0, ...s.tickets.tickets.map((x) => x.id)) + 1, {
      ...(b as Partial<Ticket>),
      createdBy: s.email,
      createdAt: NOW,
      updatedAt: NOW,
    });
    s.tickets.tickets.push(t);
    audit(s, 'ticket-create', { id: t.id, title: t.title });
    return { ticket: t };
  }
  const tk = /^\/api\/admin\/tickets\/(\d+)$/.exec(path);
  if (tk) {
    const t = s.tickets.tickets.find((x) => x.id === Number(tk[1]));
    if (!t) throw new Refused(404, 'not-found', `no ticket ${tk[1]}`);
    if (method === 'PATCH') {
      const from = t.status;
      Object.assign(t, b, { updatedAt: NOW });
      if (b.status) t.completedAt = b.status === 'done' ? NOW : null;
      if (t.status !== from) {
        audit(s, 'ticket-status', { id: t.id, title: t.title, from, to: t.status });
      }
      return { ticket: t };
    }
    if (method === 'DELETE') {
      s.tickets.tickets = s.tickets.tickets.filter((x) => x !== t);
      audit(s, 'ticket-delete', { id: t.id });
      return { ok: true };
    }
  }

  if (path === '/api/admin/log' && get) {
    const action = q.get('action');
    const before = Number(q.get('before') ?? Number.POSITIVE_INFINITY);
    const entries = s.log.entries
      .filter((e) => (!action || e.action === action) && e.id < before)
      .slice(0, 200);
    return { entries, actions: s.log.actions };
  }
  if (path.startsWith('/api/admin/marketing/')) return marketing(s, method, path, q, b);
  return undefined;
}

// ---- Page helpers --------------------------------------------------------------------------

/** Open an admin tab signed in, and wait for the server to confirm the admin. */
export async function openTab(page: Page, href: string) {
  await page.goto(href);
  await expect(page.getByRole('navigation', { name: 'Admin' })).toBeVisible();
}

/** Accept (or dismiss) the next confirm() and return its message. */
export function nextDialog(page: Page, accept: boolean): Promise<string> {
  return new Promise((resolve) => {
    page.once('dialog', async (d) => {
      const text = d.message();
      if (accept) await d.accept();
      else await d.dismiss();
      resolve(text);
    });
  });
}

/** The marketing Worker's admin API (its spec §4.4), as the proxy passes it through. */
function marketing(
  s: State,
  method: string,
  path: string,
  q: URLSearchParams,
  b: Record<string, unknown>,
): unknown {
  const m = s.marketing;
  if (m.off) throw new Refused(503, 'marketing-off', 'the marketing Worker is not connected');
  const rest = path.slice('/api/admin/marketing'.length);
  const get = method === 'GET';
  // The proxy logs every change that succeeds (adminMarketing.ts).
  const logged = <T>(v: T): T => {
    audit(s, 'marketing', { method, path: rest });
    return v;
  };
  if (rest === '/summary' && get) {
    return {
      ...m.summary,
      pending: m.items.filter((i) => i.status === 'pending').length,
      needsOwner: m.items.filter((i) => i.status === 'needs_owner').length,
    };
  }
  if (rest === '/queue' && get) {
    return { items: m.items.filter((i) => i.status === q.get('status')) };
  }
  if (rest === '/kill' && method === 'POST') {
    m.summary.killSwitch = !!b.on;
    return logged({ killSwitch: m.summary.killSwitch });
  }
  if (rest === '/settings' && get) return { settings: m.settings };
  if (rest === '/settings' && method === 'PATCH') {
    const caps = (b.caps ?? {}) as Record<string, number>;
    for (const [k, v] of Object.entries(caps)) {
      if (v > (m.settings.caps[k] ?? 0))
        throw new Refused(400, 'cap-raise', `${k} can only be lowered`);
    }
    m.settings = {
      ...m.settings,
      ...b,
      caps: { ...m.settings.caps, ...caps },
    } as MarketingSettings;
    return logged({ settings: m.settings });
  }
  if (rest === '/contacts' && get) return { contacts: m.contacts };
  const ct = /^\/contacts\/([^/]+)$/.exec(rest);
  if (ct && method === 'PATCH') {
    const c = m.contacts.find((x) => x.id === ct[1]);
    if (!c) throw new Refused(404, 'not-found');
    if (b.status !== undefined) {
      if (s.role === 'run' && b.status !== 'covered')
        throw new Refused(403, 'owner-only', 'only the owner can change a contact’s status');
      c.status = String(b.status);
    }
    if (b.email !== undefined) c.email = String(b.email);
    return logged({ contact: c });
  }
  if (rest === '/contacts' && method === 'POST') {
    m.added = [...(m.added ?? []), b];
    const old = m.contacts.find((x) => x.url === b.url || x.name === b.name);
    const contact: Contact = {
      id: old?.id ?? `c-new-${m.contacts.length}`,
      name: String(b.name),
      platform: String(b.platform ?? 'youtube'),
      url: String(b.url),
      contact_route: String(b.contact_route ?? 'about-page-manual'),
      email: typeof b.email === 'string' ? b.email : null,
      status: String(b.status ?? 'found'),
    };
    if (old) Object.assign(old, contact);
    else m.contacts.push(contact);
    return logged({ contact, created: !old });
  }
  if (rest === '/subreddits' && get) return { subreddits: m.subreddits ?? [] };
  const sr = /^\/subreddits\/([^/]+)$/.exec(rest);
  if (sr && method === 'PATCH') {
    if (s.role === 'run') throw new Refused(403, 'owner-only', 'only the owner can');
    const sub = (m.subreddits ?? []).find((x) => x.name === sr[1]);
    if (!sub) throw new Refused(404, 'not-found');
    if (typeof b.never === 'boolean') {
      sub.never = b.never ? 1 : 0;
      sub.never_reason = b.never ? 'owner: never' : null;
    }
    return logged({ ok: true });
  }
  if (rest === '/browser/runs' && method === 'POST') {
    if (m.runStop || m.summary.killSwitch) {
      return logged({ run_id: 'run-stop', stop: true, reason: m.runStop ?? 'kill switch on' });
    }
    const run_id = `run-${(m.runs ?? []).length + 1}`;
    m.runs = [...(m.runs ?? []), { run_id, kind: String(b.kind) }];
    return logged({ run_id, stop: false, today_pt: m.summary.today_pt, x_own_posts_auto: false });
  }
  const re = /^\/browser\/runs\/([^/]+)\/end$/.exec(rest);
  if (re && method === 'POST') {
    const r = (m.runs ?? []).find((x) => x.run_id === re[1]);
    if (!r) throw new Refused(404, 'not-found');
    r.summary = String(b.summary);
    return logged({ ok: true });
  }
  const qi = /^\/queue\/([^/]+)\/(approve|skip|never|mark-sent)$/.exec(rest);
  if (qi && method === 'POST') {
    const item = m.items.find((x) => x.id === qi[1]);
    if (!item) throw new Refused(404, 'not-found');
    const now = new Date(NOW).toISOString();
    if (qi[2] !== 'skip' && qi[2] !== 'never' && s.role === 'run') {
      throw new Refused(403, 'owner-only', 'only the owner can; the browser run cannot');
    }
    if (qi[2] === 'approve') {
      const payload = b.payload as Record<string, string> | undefined;
      if (payload && Object.values(payload).some((v) => /bad-link/.test(v))) {
        throw Object.assign(new Refused(400, 'checks-failed', 'the edit failed its checks'), {
          reasons: ['a link to another site'],
        });
      }
      if (payload) {
        item.payload = { ...item.payload, ...payload };
        item.edited = 1;
      }
      if (m.summary.killSwitch) {
        Object.assign(item, { status: 'blocked', status_reason: 'killed' });
      } else if (item.executor === 'browser') {
        // Amendment H1.1: approving a browser item only makes it claimable.
        Object.assign(item, { status: 'approved' });
      } else if (item.kind === 'x_dm_first') {
        Object.assign(item, { status: 'blocked', status_reason: 'cap-reached' });
      } else {
        Object.assign(item, {
          status: 'sent',
          sent_at: now,
          result_url: item.platform === 'x' ? 'https://x.com/LastStint/status/99' : null,
          status_reason: item.platform === 'x' ? null : 'dry-run',
        });
      }
      return logged({ ...item });
    }
    if (qi[2] === 'skip') {
      item.status = 'skipped';
      return logged({ ...item });
    }
    if (qi[2] === 'never') {
      for (const i of m.items) {
        if (i.target_key === item.target_key && i.status === 'pending') i.status = 'skipped';
      }
      return logged({ ...item });
    }
    if (qi[2] === 'mark-sent') {
      Object.assign(item, { status: 'sent', sent_at: now, result_url: String(b.url) });
      return logged({ ...item });
    }
  }
  // The browser run (Amendment H1.3).
  if (rest === '/browser/claimable' && get) {
    if (m.summary.killSwitch) return { killed: true, items: [] };
    return {
      killed: false,
      items: m.items
        .filter((i) => i.status === 'approved' && i.executor === 'browser')
        .map((i) => ({ ...i, attempts: i.attempts ?? 0, capRemaining: 3 })),
    };
  }
  const bi = /^\/browser\/items\/([^/]+)\/(claim|posted|failed|release)$/.exec(rest);
  if (bi && method === 'POST') {
    const item = m.items.find((x) => x.id === bi[1]);
    if (!item) throw new Refused(404, 'not-found');
    const lease = `lease-${item.id}`;
    if (bi[2] === 'claim') {
      if (m.summary.killSwitch) throw new Refused(423, 'killed', 'the kill switch is on');
      if (item.status !== 'approved') throw new Refused(409, 'not-claimable', 'not approved');
      if (m.capFull?.includes(item.id))
        throw new Refused(429, 'cap-reached', 'today’s cap is full');
      const until = new Date(NOW + 15 * 60_000).toISOString();
      Object.assign(item, {
        status: 'sending',
        lease_expires_at: until,
        claimed_by: `browser:${s.email}`,
      });
      const email = item.platform === 'email';
      const p = item.payload as Record<string, string>;
      return logged({
        item: { ...item, attempts: 1, capRemaining: 2 },
        lease_id: lease,
        lease_expires_at: until,
        task: email
          ? {
              site: 'gmail',
              action: 'compose_email',
              open_url: 'https://mail.google.com/mail/u/0/#inbox?compose=new',
              fields: {
                to: 'cy@creator.test',
                subject: p.subject,
                body: `${p.body}\n\n1 Pit Lane`,
              },
              notes: ['Send from the LastStint Gmail account.'],
            }
          : {
              site: 'x',
              action: 'post',
              open_url: 'https://x.com/compose/post',
              fields: { text: p.text },
              media: [],
              notes: ['Post as @LastStint.'],
            },
      });
    }
    if (b.lease_id !== lease || item.status !== 'sending') {
      throw new Refused(409, 'lease-mismatch', 'that lease isn’t this item’s');
    }
    if (bi[2] === 'posted') {
      if (!/^https:\/\//.test(String(b.url))) throw new Refused(400, 'bad-url', 'not https');
      Object.assign(item, {
        status: 'sent',
        sent_at: new Date(NOW).toISOString(),
        result_url: b.url,
      });
    } else if (bi[2] === 'failed') {
      Object.assign(
        item,
        b.landed === 'no'
          ? { status: 'approved', status_reason: String(b.reason) }
          : { status: 'needs_owner', status_reason: 'outcome-unknown' },
      );
    } else {
      Object.assign(item, { status: 'approved', status_reason: String(b.reason) });
    }
    return logged({ item: { ...item } });
  }
  if (rest === '/browser/drafts' && method === 'POST') {
    const text = Object.values(b)
      .filter((v) => typeof v === 'string')
      .join(' ');
    if (/@\w/.test(String(b.text ?? ''))) {
      throw Object.assign(new Refused(400, 'refused', 'the draft failed its checks'), {
        reasons: ['mentions-other-account'],
      });
    }
    const id = `q-new-${m.items.length}`;
    m.items.push(
      queueItem(id, {
        kind: String(b.kind),
        platform: String(b.kind).startsWith('reddit')
          ? 'reddit'
          : String(b.kind).startsWith('email')
            ? 'email'
            : 'x',
        payload: b,
        rationale: String(b.rationale),
        created_at: new Date(NOW).toISOString(),
        target_label: text.slice(0, 20),
      }),
    );
    m.drafts.push(b);
    return logged({ item_id: id, lane: 'approve', status: 'pending', executor: 'browser' });
  }
  // Removal checks (H1.6): a second removal in one sub makes it never.
  if (rest === '/browser/checks' && get) {
    return {
      items: m.items
        .filter((i) => i.status === 'sent' && m.checksDue?.includes(i.id))
        .map((i) => ({
          id: i.id,
          kind: i.kind,
          target_label: i.target_label,
          result_url: i.result_url,
          sent_at: i.sent_at,
          sub: (i.payload as { sub?: string }).sub ?? null,
        })),
    };
  }
  const ck = /^\/browser\/items\/([^/]+)\/check$/.exec(rest);
  if (ck && method === 'POST') {
    const item = m.items.find((x) => x.id === ck[1]);
    if (!item) throw new Refused(404, 'not-found');
    if (item.status !== 'sent') throw new Refused(409, 'not-sent', `item is ${item.status}`);
    m.checked = [...(m.checked ?? []), { id: item.id, removed: !!b.removed }];
    const sub = (item.payload as { sub?: string }).sub;
    const removals = m.checked.filter(
      (c) =>
        c.removed &&
        (m.items.find((x) => x.id === c.id)?.payload as { sub?: string } | undefined)?.sub === sub,
    ).length;
    return logged({ ok: true, removed: !!b.removed, subNever: !!b.removed && removals >= 2 });
  }
  const rp = /^\/contacts\/([^/]+)\/replied$/.exec(rest);
  if (rp && method === 'POST') {
    m.replied.push({ id: rp[1] as string, ...b });
    return logged({ contact: { id: rp[1], status: b.opt_out ? 'do_not_contact' : 'replied' } });
  }
  return undefined;
}
