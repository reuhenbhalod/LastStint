// The event ping (docs/admin-tracking-spec.md T1, T2): POST /api/events, its caps, the
// country, the referrer, and the nightly retention.

import {
  SELF,
  createExecutionContext,
  createScheduledController,
  env,
  waitOnExecutionContext,
} from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import legalSource from '../../web/src/screens/Legal.tsx?raw';
import { addDays, todayUtc } from '../src/dates.js';
import {
  CAMPAIGN_MAX,
  EVENTS_KEEP_DAYS,
  EVENTS_PER_DAY,
  cleanCampaign,
  countryOf,
  ownHosts,
  parseEvent,
  pruneEvents,
} from '../src/events.js';
import worker, { type Env } from '../src/index.js';
import { ids } from './helpers.js';

let ipCount = 0;
/** A fresh client IP per request (EVENTS_LIMITER counts per IP): this file's own range. */
const freshIp = () => {
  ipCount++;
  return `10.202.${Math.floor(ipCount / 250)}.${ipCount % 250}`;
};

function ping(body: unknown, ip = freshIp()) {
  return SELF.fetch('https://api.test/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'cf-connecting-ip': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function pingWith(vars: Partial<Env>, body: unknown) {
  const req = new Request('https://api.test/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'cf-connecting-ip': freshIp() },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, { ...env, ...vars } as Env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

interface Row {
  at: string;
  day: string;
  anon_id: string;
  kind: string;
  mode: string | null;
  page: string | null;
  country: string | null;
  device: string;
  referrer: string | null;
  campaign: string | null;
}

const rows = async () =>
  (await env.DB.prepare('SELECT * FROM events ORDER BY id').all<Row>()).results;

const visit = { anonId: ids.a, kind: 'visit', page: 'daily', device: 'phone' };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/events', () => {
  it('stores a call and a resume, each with its mode', async () => {
    for (const kind of ['call', 'resume'])
      expect((await ping({ anonId: ids.a, kind, mode: 'eras', device: 'phone' })).status).toBe(
        204,
      );
    expect((await ping({ anonId: ids.a, kind: 'call', device: 'phone' })).status).toBe(400);
    const r = await rows();
    expect(r.map((x) => [x.kind, x.mode])).toEqual([
      ['call', 'eras'],
      ['resume', 'eras'],
    ]);
  });

  it('stores a visit, a start and a finish', async () => {
    expect((await ping({ ...visit, ref: 'instagram.com' })).status).toBe(204);
    expect(
      (await ping({ anonId: ids.a, kind: 'start', mode: 'daily', device: 'phone' })).status,
    ).toBe(204);
    expect(
      (await ping({ anonId: ids.a, kind: 'finish', mode: 'daily', device: 'phone' })).status,
    ).toBe(204);
    const r = await rows();
    expect(r).toHaveLength(3);
    const today = todayUtc(Date.now());
    expect(r[0]).toMatchObject({
      day: today,
      anon_id: ids.a,
      kind: 'visit',
      mode: null,
      page: 'daily',
      device: 'phone',
      referrer: 'instagram.com',
      country: null,
    });
    expect(r[0]?.at.slice(0, 10)).toBe(today);
    expect(r[1]).toMatchObject({ kind: 'start', mode: 'daily', page: null, referrer: null });
    expect(r[2]).toMatchObject({ kind: 'finish', mode: 'daily' });
    // The day count is kept by the trigger.
    const n = await env.DB.prepare('SELECT n FROM event_days WHERE day = ?')
      .bind(today)
      .first<{ n: number }>();
    expect(n?.n).toBe(3);
  });

  it('accepts a text/plain body and ignores unknown fields', async () => {
    const res = await ping({ ...visit, url: 'https://x.test/?q=1', ua: 'Mozilla' });
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    const [r] = await rows();
    expect(JSON.stringify(r)).not.toContain('Mozilla');
    expect(JSON.stringify(r)).not.toContain('x.test');
  });

  it('refuses each bad field with 400 and stores nothing', async () => {
    const bad: unknown[] = [
      { ...visit, anonId: 'nope' },
      { ...visit, kind: 'click' },
      { ...visit, mode: 'daily' },
      { anonId: ids.a, kind: 'start', device: 'phone' },
      { anonId: ids.a, kind: 'start', mode: 'karting', device: 'phone' },
      { ...visit, page: 'admin' },
      { ...visit, page: 'x'.repeat(21) },
      { ...visit, device: 'watch' },
      { ...visit, device: 'phone'.repeat(10) },
      { ...visit, ref: 'x'.repeat(1100) },
      'not json',
      '[1,2]',
      '"visit"',
      'null',
      '42',
    ];
    for (const b of bad) {
      const res = await ping(b);
      expect(res.status, JSON.stringify(b)).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('bad-request');
    }
    expect(await rows()).toHaveLength(0);
  });

  it('stores a referrer that is not a plain lower-case domain, or is the site, as NULL', async () => {
    for (const ref of [
      'instagram.com/p/1',
      'example.com:8080',
      'example.com?q=1',
      'Instagram.com',
      'localhost',
      'laststint.com',
      'www.laststint.com',
      'pitwall-web.boxboxbox.workers.dev',
      42,
    ]) {
      expect((await ping({ ...visit, ref })).status).toBe(204);
    }
    expect((await rows()).map((r) => r.referrer)).toEqual(Array(9).fill(null));
    expect(ownHosts({ WEB_ORIGIN: 'https://www.a.com, https://b.dev' } as Env)).toEqual([
      'a.com',
      'b.dev',
    ]);
  });

  it('stores a valid campaign code on a visit only (laststint-marketing spec §11.3)', async () => {
    expect((await ping({ ...visit, campaign: 'x-daily-34' })).status).toBe(204);
    // Invalid, too long or not a string: dropped, and the visit is still stored.
    for (const campaign of ['X-daily', 'yt-abc', `x-${'a'.repeat(CAMPAIGN_MAX - 1)}`, 42, null]) {
      expect((await ping({ ...visit, campaign })).status).toBe(204);
    }
    // A start or finish ignores it.
    for (const kind of ['start', 'finish']) {
      const res = await ping({
        anonId: ids.a,
        kind,
        mode: 'daily',
        device: 'phone',
        campaign: 'x-a',
      });
      expect(res.status).toBe(204);
    }
    const r = await rows();
    expect(r.map((x) => x.campaign)).toEqual([
      'x-daily-34',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(r).toHaveLength(8);
  });

  it('pins the campaign pattern (the same examples as the web app and the marketing repo)', () => {
    for (const ok of [
      'x-daily-34',
      'rd-formulaone-1204',
      'em-missedapex',
      'dc-a',
      'pr-1',
      'tt-x',
      'ig-a-b-c',
    ]) {
      expect(cleanCampaign(ok), ok).toBe(ok);
    }
    const long = `x-${'a'.repeat(39)}`; // 41 characters
    expect(long).toHaveLength(41);
    expect(cleanCampaign(`x-${'a'.repeat(38)}`)).toHaveLength(40);
    for (const bad of ['X-daily', 'x-', 'yt-abc', 'x--a', long, 'x-daily_34', 'x-a-', '', 'x']) {
      expect(cleanCampaign(bad), bad).toBeNull();
    }
  });

  it('keeps a 2-character country code only', () => {
    expect(countryOf({ cf: { country: 'GB' } })).toBe('GB');
    expect(countryOf({ cf: { country: 'T1' } })).toBe('T1');
    expect(countryOf({ cf: { country: 'gb' } })).toBeNull();
    expect(countryOf({ cf: { country: 'GBR' } })).toBeNull();
    expect(countryOf({ cf: {} })).toBeNull();
    expect(countryOf({})).toBeNull();
  });

  it('parses the ping without the request', () => {
    expect(parseEvent({ ...visit, ref: 'www.t.co' }, [])).toEqual({
      anonId: ids.a,
      kind: 'visit',
      mode: null,
      page: 'daily',
      device: 'phone',
      ref: 'www.t.co',
      campaign: null,
    });
    expect(() => parseEvent([visit], [])).toThrow();
  });

  it('caps visits at 50 and events at 300 per anonId per UTC day (204, not stored)', async () => {
    const today = todayUtc(Date.now());
    // Seed 50 visits directly (fast), then the 51st through the API.
    const seed = (n: number, kind: string, day: string, anon = ids.a) =>
      env.DB.batch(
        Array.from({ length: n }, () =>
          env.DB.prepare(
            `INSERT INTO events (at, day, anon_id, kind, mode, device)
             VALUES (?, ?, ?, ?, ?, 'phone')`,
          ).bind(`${day}T01:00:00.000Z`, day, anon, kind, kind === 'visit' ? null : 'daily'),
        ),
      );
    await seed(50, 'visit', today);
    expect((await ping(visit)).status).toBe(204);
    expect(await rows()).toHaveLength(50);
    // A start still goes in (under 300).
    expect(
      (await ping({ anonId: ids.a, kind: 'start', mode: 'eras', device: 'phone' })).status,
    ).toBe(204);
    expect(await rows()).toHaveLength(51);
    // Another anonId isn't affected.
    expect((await ping({ ...visit, anonId: ids.b })).status).toBe(204);
    expect(await rows()).toHaveLength(52);
    // 300 in all for ids.a.
    await seed(249, 'start', today);
    expect(
      (await ping({ anonId: ids.a, kind: 'finish', mode: 'eras', device: 'phone' })).status,
    ).toBe(204);
    const count = async (anon: string) =>
      (
        await env.DB.prepare('SELECT COUNT(*) AS n FROM events WHERE anon_id = ?')
          .bind(anon)
          .first<{ n: number }>()
      )?.n;
    expect(await count(ids.a)).toBe(300);
    // Yesterday's events don't count today: move them all back a day, and a visit goes in.
    const yesterday = addDays(today, -1);
    await env.DB.prepare('UPDATE events SET day = ? WHERE anon_id = ?')
      .bind(yesterday, ids.a)
      .run();
    expect((await ping(visit)).status).toBe(204);
    expect(await count(ids.a)).toBe(301);
  });

  it('caps every event on a UTC day at EVENTS_PER_DAY, logging once', async () => {
    const today = todayUtc(Date.now());
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await env.DB.prepare('INSERT INTO event_days (day, n) VALUES (?, ?)')
      .bind(today, EVENTS_PER_DAY)
      .run();
    expect((await ping(visit)).status).toBe(204);
    expect((await ping({ ...visit, anonId: ids.b })).status).toBe(204);
    expect(await rows()).toHaveLength(0);
    expect(err.mock.calls.filter((c) => String(c[0]).includes('daily cap'))).toHaveLength(1);
    // A refused event isn't counted.
    const n = await env.DB.prepare('SELECT n FROM event_days WHERE day = ?')
      .bind(today)
      .first<{ n: number }>();
    expect(n?.n).toBe(EVENTS_PER_DAY);
    // One under the cap: one more goes in.
    await env.DB.prepare('UPDATE event_days SET n = ? WHERE day = ?')
      .bind(EVENTS_PER_DAY - 1, today)
      .run();
    expect((await ping(visit)).status).toBe(204);
    expect((await ping({ ...visit, anonId: ids.c })).status).toBe(204);
    expect(await rows()).toHaveLength(1);
  });

  it('answers 429 when EVENTS_LIMITER says no, before reading the body', async () => {
    const limiter = { limit: vi.fn(async () => ({ success: false })) };
    const res = await pingWith({ EVENTS_LIMITER: limiter as unknown as RateLimit }, 'x');
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe('rate-limited');
    expect(limiter.limit).toHaveBeenCalledWith({ key: expect.stringMatching(/^events:10\.202\./) });
    // Unbound (staging): no limit.
    expect((await pingWith({ EVENTS_LIMITER: undefined }, visit)).status).toBe(204);
  });

  it('allows 60 a minute from one IP with the configured limiter', async () => {
    const ip = freshIp();
    for (let i = 0; i < 60; i++) await ping('x', ip);
    expect((await ping(visit, ip)).status).toBe(429);
  });

  it('answers 204 when the insert fails, and logs no body', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = {
      prepare: () => {
        throw new Error('D1 is down');
      },
    } as unknown as D1Database;
    const res = await pingWith({ DB: broken }, { ...visit, ref: 'secret.example' });
    expect(res.status).toBe(204);
    expect(err).toHaveBeenCalled();
    for (const c of err.mock.calls) {
      expect(String(c[0])).not.toContain(ids.a);
      expect(String(c[0])).not.toContain('secret.example');
    }
  });

  it('the events table has exactly the specs’ columns (0034, then 0035’s campaign)', async () => {
    const { results } = await env.DB.prepare('PRAGMA table_info(events)').all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual([
      'id',
      'at',
      'day',
      'anon_id',
      'kind',
      'mode',
      'page',
      'country',
      'device',
      'referrer',
      'campaign',
    ]);
  });
});

describe('retention', () => {
  const insert = (day: string) =>
    env.DB.prepare(
      `INSERT INTO events (at, day, anon_id, kind, device) VALUES (?, ?, ?, 'visit', 'phone')`,
    )
      .bind(`${day}T00:00:00.000Z`, day, ids.a)
      .run();

  it('the nightly cron deletes events older than EVENTS_KEEP_DAYS and keeps newer ones', async () => {
    const today = todayUtc(Date.now());
    const old = addDays(today, -EVENTS_KEEP_DAYS - 1);
    const edge = addDays(today, -EVENTS_KEEP_DAYS);
    await insert(old);
    await insert(edge);
    await insert(today);
    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController(), env as unknown as Env, ctx);
    await waitOnExecutionContext(ctx);
    expect((await rows()).map((r) => r.day)).toEqual([edge, today]);
    const days = await env.DB.prepare('SELECT day FROM event_days ORDER BY day').all<{
      day: string;
    }>();
    expect(days.results.map((r) => r.day)).toEqual([edge, today]);
  });

  it('a failing delete is logged and the queue check still runs', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const realPrepare = env.DB.prepare.bind(env.DB);
    let queueChecked = false;
    const db = {
      prepare: (sql: string) => {
        if (sql.includes('FROM daily')) queueChecked = true;
        return realPrepare(sql);
      },
      batch: () => Promise.reject(new Error('locked')),
    } as unknown as D1Database;
    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController(), { ...env, DB: db } as Env, ctx);
    await waitOnExecutionContext(ctx);
    expect(queueChecked).toBe(true);
    expect(err.mock.calls.some((c) => String(c[0]).includes('retention failed'))).toBe(true);
    log.mockRestore();
  });

  it('pruneEvents keeps today', async () => {
    await insert(todayUtc(Date.now()));
    await pruneEvents(env.DB, Date.now());
    expect(await rows()).toHaveLength(1);
  });

  it('the privacy page says about 13 months, which EVENTS_KEEP_DAYS matches', () => {
    expect(legalSource.replace(/\s+/g, ' ')).toContain('deleted after about 13 months');
    const thirteenMonths = (13 * 365.25) / 12;
    expect(Math.abs(EVENTS_KEEP_DAYS - thirteenMonths)).toBeLessThanOrEqual(7);
  });
});
