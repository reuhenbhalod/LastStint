// The Overview's data and pure helpers (docs/admin-tracking-spec.md T4, T5): the response's
// shape (apps/worker/src/adminOverview.ts), the call, and the bits of text and arithmetic the
// page shows, kept here so they're unit tested (overview.test.ts).

import { adminCall } from './session.js';

export type Mode = 'daily' | 'gauntlet' | 'eras' | 'versus' | 'practice' | 'tutorial';
export const MODES: Mode[] = ['daily', 'gauntlet', 'eras', 'versus', 'practice', 'tutorial'];
export const MODE_NAMES: Record<Mode, string> = {
  daily: 'Daily',
  gauntlet: 'Gauntlet',
  eras: 'Eras',
  versus: 'Versus',
  practice: 'Practice',
  tutorial: 'Tutorial',
};

export interface OverviewWindow {
  days: 1 | 7 | 30;
  from: string;
  players: number;
  withAccount: number;
  anonymous: number;
  newPlayers: number;
  returning: number;
  visitors: number;
}

export interface RecentPlayer {
  key: string;
  account: boolean;
  name: string;
  alias: string;
  hidden: boolean;
  firstSeen: string;
  lastSeen: string;
  plays: Record<Mode, number>;
  /** Decisions made in races (tracked from Dec 2026); absent from an older API. */
  calls?: number;
  /** Estimated minutes played; absent from an older API. */
  minutes?: number;
  country: string | null;
  device: string | null;
}

/** Minutes as "45m" or "1h 20m"; "0m" for none. */
export function playTime(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

export interface AdminOverview {
  today: string;
  trackingFrom: string | null;
  windows: OverviewWindow[];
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
    starts30: number | null;
    finishes30: number;
    matches30?: number;
  }>;
  trend: Array<{
    date: string;
    players: number;
    withAccount: number;
    visitors: number | null;
    starts: number | null;
    finishes: number | null;
  }>;
  countries: Array<{ key: string; visitors: number }>;
  devices: Array<{ key: string; visitors: number }>;
  referrers: Array<{ key: string; visitors: number }>;
  /** Marketing links (?c=), the last 30 days, a cohort per code (adminOverview.ts). */
  campaigns: CampaignRow[];
  recent: RecentPlayer[];
}

export interface CampaignRow {
  code: string;
  visitors: number;
  starters: number;
  finishers: number;
}

export const getOverview = () => adminCall<AdminOverview>('/api/admin/overview');

/** A step's share of the step before, as a whole percentage, or '—' when there's no step before. */
export function share(part: number, whole: number): string {
  if (!whole) return '—';
  return `${Math.round((part / whole) * 100)}%`;
}

/** A country's name from its code (the browser's own list), or the code; 'unknown', 'other'. */
export function countryName(code: string, locale = 'en-GB'): string {
  if (code === 'unknown') return 'Unknown';
  if (code === 'other') return 'Other';
  try {
    const name = new Intl.DisplayNames([locale], { type: 'region' }).of(code);
    return name && name !== code ? `${name} (${code})` : code;
  } catch {
    return code;
  }
}

/** A referrer's label. */
export function referrerName(key: string): string {
  if (key === 'direct') return 'Direct or unknown';
  if (key === 'other') return 'Other';
  return key;
}

/** A device class's label. */
export function deviceName(key: string): string {
  return (
    ({ phone: 'Phone', tablet: 'Tablet', desktop: 'Computer' } as Record<string, string>)[key] ??
    key
  );
}

/** "12 Mar 2026" for a YYYY-MM-DD date. */
export function dayText(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** The Visitors tile's sub line: tracking started inside the window, or nothing. */
export function sinceText(windowFrom: string, trackingFrom: string | null): string | undefined {
  if (!trackingFrom) return 'not tracked yet';
  return trackingFrom > windowFrom ? `since ${dayText(trackingFrom)}` : undefined;
}

/** The page's sub line: UTC days, and where visit and funnel tracking starts. */
export function trackingLine(trackingFrom: string | null): string {
  return trackingFrom
    ? `UTC days. Visits and the funnel are counted from ${dayText(trackingFrom)}; plays before then come from stored runs.`
    : 'UTC days. Visits and the funnel start with the first visit after this update; plays come from stored runs.';
}

/** An anonymous player's short ID: the first 8 characters. */
export const shortId = (key: string) => key.slice(0, 8);

export type RecentFilter = 'all' | 'account' | 'anonymous';
export const FILTER_LABELS: Record<RecentFilter, string> = {
  all: 'All',
  account: 'With an account',
  anonymous: 'Anonymous',
};

export function filterRecent(list: RecentPlayer[], filter: RecentFilter): RecentPlayer[] {
  if (filter === 'all') return list;
  return list.filter((p) => (filter === 'account' ? p.account : !p.account));
}

/** Where a campaign code's links were shared, from its prefix (laststint-marketing spec §11.1). */
export function campaignPlatform(code: string): string {
  const prefix = code.split('-', 1)[0] ?? '';
  return (
    (
      {
        x: 'X',
        rd: 'Reddit',
        em: 'Email',
        dc: 'Discord',
        pr: 'Press',
        tt: 'TikTok',
        ig: 'Instagram',
      } as Record<string, string>
    )[prefix] ?? 'Other'
  );
}
