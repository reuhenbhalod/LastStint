// Player tracking (docs/admin-tracking-spec.md T2): the web app's anonymous event ping. A visit
// (the site opened), a race start and a race finish, per mode, for the admin Overview
// (adminOverview.ts). Public, no sign-in, and never a reason for the game to fail: the browser
// ignores every answer.
//
//   POST /api/events   text/plain JSON { anonId, kind, mode?, page?, device, ref?, campaign? }
//                      kind: visit / start / finish / call / resume
//                      -> 204 (stored, or dropped by a cap), 400 bad-request, 429 rate-limited
//
// Never stored: an IP address (the rate limiter reads it for that moment only), a user agent, a
// URL or a query string. The referrer is a validated domain, the country Cloudflare's 2-letter
// code. A visit may carry `campaign`, the short ?c= tag of a link the game's marketing shared
// (CAMPAIGN_RE, laststint-marketing docs/spec.md §11): the one value taken from a query string,
// validated here; an invalid one is dropped, not refused. The numbers are approximate and can be
// spoofed: anyone can post made-up events, so the caps below bound the damage, they don't make
// the counts trustworthy.

import type { Hono } from 'hono';
import { addDays, todayUtc } from './dates.js';
import type { Env } from './index.js';
import { ApiError, isAnonId } from './runs.js';

export const MODES = ['daily', 'gauntlet', 'eras', 'versus', 'practice', 'tutorial'] as const;
export type Mode = (typeof MODES)[number];
// A call is a decision made in a race (the pit-wall call answered); a resume is a race picked up
// mid-way after a reload (the restore sends no start). Both carry the race's mode.
export const KINDS = ['visit', 'start', 'finish', 'call', 'resume'] as const;
export const PAGES = [
  'daily',
  'gauntlet',
  'eras',
  'versus',
  'tutorial',
  'privacy',
  'terms',
  'credits',
] as const;
export const DEVICES = ['phone', 'tablet', 'desktop'] as const;

/** Largest accepted body. */
export const MAX_EVENT_BYTES = 1024;
/** Per anonId per UTC day. */
export const VISITS_PER_ANON = 50;
export const EVENTS_PER_ANON = 300;
/** Every event stored on one UTC day, all anonIds together. */
export const EVENTS_PER_DAY = 20_000;
/** Retention: the nightly cron deletes older events (about 13 months; the privacy page). */
export const EVENTS_KEEP_DAYS = 395;

const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/**
 * A campaign code: a platform prefix (x, rd Reddit, em email, dc Discord, pr press, tt TikTok,
 * ig Instagram), then lower-case words joined by single hyphens; at most CAMPAIGN_MAX characters.
 * The same pattern is in apps/web/src/data/track.ts and the marketing repo's
 * packages/shared/campaign.ts; each repo's tests pin the same examples.
 */
export const CAMPAIGN_RE = /^(x|rd|em|dc|pr|tt|ig)-[a-z0-9]+(-[a-z0-9]+)*$/;
export const CAMPAIGN_MAX = 40;

/** A stored campaign code, or null (none, not a string, too long or not the pattern). */
export function cleanCampaign(v: unknown): string | null {
  return typeof v === 'string' && v.length <= CAMPAIGN_MAX && CAMPAIGN_RE.test(v) ? v : null;
}
const COUNTRY_RE = /^[A-Z0-9]{2}$/;

/** Cloudflare's country for the request (`request.cf.country`), or null (none, or not a code). */
export function countryOf(req: { cf?: unknown }): string | null {
  const c = (req.cf as { country?: unknown } | undefined)?.country;
  return typeof c === 'string' && COUNTRY_RE.test(c) ? c : null;
}

/** The site's own hosts (WEB_ORIGIN, a leading www. removed): never a referrer. */
export function ownHosts(env: Env): string[] {
  return String(env.WEB_ORIGIN ?? '')
    .split(',')
    .map((o) => {
      try {
        return new URL(o.trim()).hostname.replace(/^www\./, '');
      } catch {
        return '';
      }
    })
    .filter(Boolean);
}

/** A stored referrer: a lower-case domain of at most 100 characters, not the site's own. */
export function cleanRef(ref: unknown, own: string[]): string | null {
  if (typeof ref !== 'string' || ref.length > 100 || !DOMAIN_RE.test(ref)) return null;
  return own.includes(ref.replace(/^www\./, '')) ? null : ref;
}

export interface EventRow {
  anonId: string;
  kind: (typeof KINDS)[number];
  mode: Mode | null;
  page: string | null;
  device: string;
  ref: string | null;
  /** A visit's campaign code (cleanCampaign); null otherwise. */
  campaign: string | null;
}

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && v.length <= 20 && (list as readonly string[]).includes(v);

/** The ping, checked (ApiError 400 on any bad field). */
export function parseEvent(body: unknown, own: string[]): EventRow {
  const bad = (detail: string) => new ApiError(400, 'bad-request', detail);
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw bad('body must be a JSON object');
  const b = body as Record<string, unknown>;
  if (!isAnonId(b.anonId)) throw bad('anonId must be a UUID');
  if (!oneOf(KINDS, b.kind)) throw bad('kind must be visit, start, finish, call or resume');
  if (!oneOf(DEVICES, b.device)) throw bad('device must be phone, tablet or desktop');
  if (b.kind === 'visit') {
    if (b.mode !== undefined) throw bad('a visit has no mode');
    if (b.page !== undefined && !oneOf(PAGES, b.page)) throw bad('unknown page');
    return {
      anonId: b.anonId,
      kind: 'visit',
      mode: null,
      page: (b.page as string | undefined) ?? null,
      device: b.device,
      ref: cleanRef(b.ref, own),
      campaign: cleanCampaign(b.campaign),
    };
  }
  if (!oneOf(MODES, b.mode)) throw bad('a race event needs a mode');
  // A race event never carries a campaign: only the visit says where someone came from.
  return {
    anonId: b.anonId,
    kind: b.kind,
    mode: b.mode,
    page: null,
    device: b.device,
    ref: null,
    campaign: null,
  };
}

/** The day the global cap was last logged for (one console.error per isolate per day). */
let cappedDay = '';

/**
 * Store one event, unless a cap says no. The caps and the insert are one statement, so
 * concurrent pings can't overshoot. Returns whether it was stored.
 */
export async function storeEvent(
  db: D1Database,
  e: EventRow,
  country: string | null,
  now: number,
): Promise<boolean> {
  const at = new Date(now).toISOString();
  const day = at.slice(0, 10);
  const res = await db
    .prepare(
      `INSERT INTO events (at, day, anon_id, kind, mode, page, country, device, referrer, campaign)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?13
       WHERE COALESCE((SELECT n FROM event_days WHERE day = ?2), 0) < ?10
         AND (SELECT COUNT(*) FROM events WHERE anon_id = ?3 AND day = ?2) < ?11
         AND (?4 <> 'visit' OR (SELECT COUNT(*) FROM events
                                WHERE anon_id = ?3 AND day = ?2 AND kind = 'visit') < ?12)`,
    )
    .bind(
      at,
      day,
      e.anonId,
      e.kind,
      e.mode,
      e.page,
      country,
      e.device,
      e.ref,
      EVENTS_PER_DAY,
      EVENTS_PER_ANON,
      VISITS_PER_ANON,
      e.campaign,
    )
    .run();
  const stored = (res.meta.changes ?? 0) > 0;
  if (!stored && cappedDay !== day) {
    const row = await db
      .prepare('SELECT n FROM event_days WHERE day = ?')
      .bind(day)
      .first<{ n: number }>();
    if ((row?.n ?? 0) >= EVENTS_PER_DAY) {
      cappedDay = day;
      console.error(`events: daily cap reached (${EVENTS_PER_DAY} on ${day})`);
    }
  }
  return stored;
}

/** Retention: delete events (and their day counts) older than EVENTS_KEEP_DAYS. */
export async function pruneEvents(db: D1Database, now: number): Promise<void> {
  const before = addDays(todayUtc(now), -EVENTS_KEEP_DAYS);
  await db.batch([
    db.prepare('DELETE FROM events WHERE day < ?').bind(before),
    db.prepare('DELETE FROM event_days WHERE day < ?').bind(before),
  ]);
}

export function registerEvents(app: Hono<{ Bindings: Env }>) {
  app.post('/api/events', async (c) => {
    // The limiter first, before the body is read (as RUNS_LIMITER on /api/runs).
    if (c.env.EVENTS_LIMITER) {
      const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
      const { success } = await c.env.EVENTS_LIMITER.limit({ key: `events:${ip}` });
      if (!success) throw new ApiError(429, 'rate-limited');
    }
    const text = await c.req.text();
    if (text.length > MAX_EVENT_BYTES) throw new ApiError(400, 'bad-request', 'body too large');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new ApiError(400, 'bad-request', 'body must be JSON');
    }
    const event = parseEvent(body, ownHosts(c.env));
    try {
      await storeEvent(c.env.DB, event, countryOf(c.req.raw), Date.now());
    } catch (e) {
      // Never the body or the IP in the log.
      console.error(`events: insert failed (${(e as Error)?.message ?? e})`);
    }
    return c.body(null, 204);
  });
}
