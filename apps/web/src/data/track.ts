// Player tracking (docs/admin-tracking-spec.md T3): the anonymous event ping. A visit when the
// site opens, and a start and a finish per race (game/useRaceTracking.ts), sent to the Worker's
// POST /api/events for the admin Overview. Fire-and-forget: it never throws, never blocks a
// render or a click, and the game behaves the same if it fails. Sent: the random player ID, the
// event, the mode or landing page, a device class worked out here (the user agent never leaves
// the browser) and, on a visit, the referring site's domain only.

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

export interface Ping {
  anonId: string;
  kind: 'visit' | 'start' | 'finish';
  mode?: TrackMode;
  page?: string;
  device: Device;
  ref?: string;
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
    send({
      anonId: anonId(),
      kind: 'visit',
      ...((VISIT_PAGES as readonly string[]).includes(page) ? { page } : {}),
      device: device(),
      ...(ref ? { ref } : {}),
    });
  } catch {
    // tracking never breaks the game
  }
}

/** A race's start or finish. */
export function trackRace(kind: 'start' | 'finish', mode: TrackMode): void {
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
