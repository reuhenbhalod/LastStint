// Player tracking (docs/admin-tracking-spec.md T3): the anonymous event ping. A visit when the
// site opens, and a start and a finish per race (game/useRaceTracking.ts), sent to the Worker's
// POST /api/events for the admin Overview. Fire-and-forget: it never throws, never blocks a
// render or a click, and the game behaves the same if it fails. Sent: the random player ID, the
// event, the mode or landing page, a device class worked out here (the user agent never leaves
// the browser) and, on a visit, the referring site's domain only, plus the short campaign tag of
// a marketing link (?c=, laststint-marketing docs/spec.md §11.5), which main.tsx then removes
// from the address bar.

import { apiUrl } from '../api.js';
import { anonId } from './player.js';

export type TrackMode = 'daily' | 'gauntlet' | 'eras' | 'versus' | 'practice' | 'tutorial';
export type Device = 'phone' | 'tablet' | 'desktop';
const VISIT_PAGES = [
  'daily',
  'gauntlet',
  'eras',
  'versus',
  'tutorial',
  'privacy',
  'terms',
  'credits',
] as const;

/**
 * A campaign code (the Worker's CAMPAIGN_RE in apps/worker/src/events.ts, and the marketing repo's
 * packages/shared/campaign.ts): a platform prefix, then lower-case words joined by single hyphens.
 */
export const CAMPAIGN_RE = /^(x|rd|em|dc|pr|tt|ig)-[a-z0-9]+(-[a-z0-9]+)*$/;
export const CAMPAIGN_MAX = 40;

/** The valid campaign code in a query string ('?c=x-daily-34'), or null. */
export function campaignFrom(search: string): string | null {
  try {
    const c = new URLSearchParams(search).get('c');
    return c !== null && c.length <= CAMPAIGN_MAX && CAMPAIGN_RE.test(c) ? c : null;
  } catch {
    return null;
  }
}

/**
 * Take a `c` parameter (valid or not) out of the address bar, keeping the path, the other
 * parameters and the hash, so a shared or bookmarked page doesn't carry the tag on. Returns
 * whether it changed anything.
 */
export function stripCampaign(
  loc: { href: string },
  hist: { state: unknown; replaceState: (data: unknown, unused: string, url?: string) => void },
): boolean {
  try {
    const url = new URL(loc.href);
    if (!url.searchParams.has('c')) return false;
    url.searchParams.delete('c');
    hist.replaceState(hist.state, '', `${url.pathname}${url.search}${url.hash}`);
    return true;
  } catch {
    return false;
  }
}

/** A race's events: started, a call made (a decision answered), finished, or picked up mid-way. */
export type RaceKind = 'start' | 'call' | 'finish' | 'resume';

export interface Ping {
  anonId: string;
  kind: 'visit' | RaceKind;
  mode?: TrackMode;
  page?: string;
  device: Device;
  ref?: string;
  /** A visit's campaign code (campaignFrom). */
  campaign?: string;
}

/** The device class from the browser's own navigator (iPadOS reports as a Mac with touch). */
export function deviceClass(nav: { userAgent?: string; maxTouchPoints?: number }): Device {
  const ua = nav.userAgent ?? '';
  if (/iPad|Tablet/i.test(ua)) return 'tablet';
  if (/Android/i.test(ua) && !/Mobile/i.test(ua)) return 'tablet';
  if (/Macintosh/i.test(ua) && (nav.maxTouchPoints ?? 0) > 1) return 'tablet';
  if (/Mobi|iPhone|iPod|Android/i.test(ua)) return 'phone';
  return 'desktop';
}

/** The referring site's domain (lower case, no www.), or null: none, unreadable, or this site. */
export function referrerDomain(referrer: string, ownHost: string): string | null {
  if (!referrer) return null;
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
  const bare = (h: string) => h.toLowerCase().replace(/^www\./, '');
  if (!host || bare(host) === bare(ownHost)) return null;
  return bare(host);
}

/** Pings are off in a dev build talking to a remote API (`pnpm dev:live`): not real players. */
function enabled(): boolean {
  return !(import.meta.env.DEV && import.meta.env.VITE_API_BASE);
}

const later = (f: () => void) =>
  typeof queueMicrotask === 'function' ? queueMicrotask(f) : setTimeout(f, 0);

/** Post one ping, after the current task: fetch first, sendBeacon if fetch can't. */
export function send(ping: Ping): void {
  try {
    if (!enabled()) return;
    later(() => {
      try {
        const url = apiUrl('/api/events');
        const body = JSON.stringify(ping);
        try {
          fetch(url, {
            method: 'POST',
            body,
            keepalive: true,
            credentials: 'omit',
            mode: 'cors',
            headers: { 'Content-Type': 'text/plain' },
          }).catch(() => {});
        } catch {
          navigator.sendBeacon?.(url, new Blob([body], { type: 'text/plain' }));
        }
      } catch {
        // tracking never breaks the game
      }
    });
  } catch {
    // tracking never breaks the game
  }
}

function device(): Device {
  try {
    return deviceClass(navigator);
  } catch {
    return 'desktop';
  }
}

let visited = false;

/** The visit, once per page load; never from the admin page. */
export function trackVisit(page: string): void {
  if (visited || page === 'admin') return;
  visited = true;
  try {
    const ref = referrerDomain(document.referrer, location.hostname);
    // Read now: main.tsx strips it from the address bar right after this call.
    const campaign = campaignFrom(location.search ?? '');
    send({
      anonId: anonId(),
      kind: 'visit',
      ...((VISIT_PAGES as readonly string[]).includes(page) ? { page } : {}),
      device: device(),
      ...(ref ? { ref } : {}),
      ...(campaign ? { campaign } : {}),
    });
  } catch {
    // tracking never breaks the game
  }
}

/** A race's start, call, finish or resume. */
export function trackRace(kind: RaceKind, mode: TrackMode): void {
  try {
    send({ anonId: anonId(), kind, mode, device: device() });
  } catch {
    // tracking never breaks the game
  }
}

/** Tests only: forget the page load's visit. */
export function resetVisitForTests(): void {
  visited = false;
}
