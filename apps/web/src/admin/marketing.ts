// The Marketing tab's data and pure helpers (laststint-marketing docs/spec.md §4.4, §11.8). The
// tab talks to /api/admin/marketing/*, which the game Worker forwards to the marketing Worker
// (apps/worker/src/adminMarketing.ts). The shapes follow the marketing Worker's admin API; the
// readers below are forgiving where that spec leaves a shape open (settings, contacts, checks),
// so a small difference shows as a blank, not a broken page. Tested in marketing.test.ts.

import { ApiError, apiUrl } from '../api.js';
import { adminToken } from './session.js';

export type SenderMode = 'dry' | 'live' | 'fixtures';
export type Platform = 'x' | 'reddit' | 'email' | 'discord' | 'tiktok' | 'instagram';
export type QueueStatus =
  | 'pending'
  | 'approved'
  | 'sending'
  | 'sent'
  | 'needs_owner'
  | 'failed'
  | 'skipped'
  | 'expired'
  | 'blocked';

export interface Connection {
  connected: boolean;
  account?: string | null;
  problem?: string | null;
}

export interface MarketingSummary {
  today_pt: string;
  killSwitch: boolean;
  senderMode: SenderMode;
  budget: { monthUsd: number; spentUsd: number; reservedUsd: number; remainingUsd: number };
  caps: Array<{ bucket: string; used: number; max: number }>;
  pending: number;
  needsOwner: number;
  expiringToday: number;
  connections: Partial<Record<'x' | 'reddit' | 'google' | 'youtube', Connection>>;
  lastRun?: { kind: string; startedAt: string; endedAt?: string | null } | null;
}

export interface Check {
  name: string;
  pass: boolean;
  detail?: string;
}

export interface TargetInfo {
  subreddit?: { name: string; rulesSummary?: string | null; rulesFetchedAt?: string | null };
  x?: { author?: string | null; text?: string | null };
  creator?: {
    name?: string | null;
    audience?: number | null;
    fit?: number | null;
    hook?: string | null;
  };
}

export interface QueueItemView {
  id: string;
  created_at: string;
  platform: Platform;
  kind: string;
  lane: 'auto' | 'approve';
  target_key: string;
  target_url: string | null;
  target_label: string;
  payload: Record<string, unknown>;
  rationale: string;
  risk_note: string | null;
  /** Deterministic check results (an array of checks, or a name → result object). */
  checks: unknown;
  campaign: string | null;
  status: QueueStatus;
  status_reason: string | null;
  edited: number | boolean;
  expires_at: string;
  sent_at: string | null;
  result_url: string | null;
  error: string | null;
  /** What will be sent, after the sender's footer and link rules. */
  preview?: string | null;
  targetInfo?: TargetInfo | null;
  /** The latest metrics snapshot of a sent item. */
  latest_stats?: Record<string, unknown> | null;
}

export interface Contact {
  id: string;
  name: string;
  platform: string;
  url: string;
  contact_route: string;
  email: string | null;
  audience?: number | null;
  status: string;
}

/** The editable settings the tab shows (the marketing spec §5 settings). */
export interface MarketingSettings {
  x_approval_until: string;
  reddit_mode: 'api' | 'manual';
  postal_address: string;
  monthly_budget_usd: number;
  caps: Record<string, number>;
}

// ---- Calls ---------------------------------------------------------------------------------

/** An error from the marketing Worker, with the reasons a check refused an edit. */
export class MarketingError extends ApiError {
  constructor(
    status: number,
    code: string,
    detail?: string,
    readonly reasons: string[] = [],
  ) {
    super(status, code, detail);
  }
}

const BASE = '/api/admin/marketing';

/** One call through the proxy (adminCall's rules, plus `reasons` on a refusal). */
export async function marketingCall<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const token = adminToken();
  if (!token) throw new ApiError(401, 'sign-in-required');
  let res: Response;
  try {
    res = await fetch(apiUrl(`${BASE}${path}`), {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'offline');
  }
  if (res.ok) return res.json() as Promise<T>;
  let code = 'http-error';
  let detail: string | undefined;
  let reasons: string[] = [];
  try {
    const err = (await res.json()) as { error?: string; detail?: string; reasons?: unknown };
    code = err.error ?? code;
    detail = err.detail;
    if (Array.isArray(err.reasons)) reasons = err.reasons.map(String);
  } catch {
    // not JSON
  }
  throw new MarketingError(res.status, code, detail, reasons);
}

/** A media key's image (a share card) as an object URL, or null. */
export async function mediaUrl(key: string): Promise<string | null> {
  const token = adminToken();
  if (!token || !/^[a-z0-9_-]+$/.test(key)) return null;
  try {
    const res = await fetch(apiUrl(`${BASE}/media/${key}`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok || !(res.headers.get('Content-Type') ?? '').startsWith('image/')) return null;
    return URL.createObjectURL(await res.blob());
  } catch {
    return null;
  }
}

const listOf = <T>(r: unknown, key: string): T[] =>
  Array.isArray(r) ? (r as T[]) : (((r as Record<string, unknown>)?.[key] as T[]) ?? []);

export const getSummary = () => marketingCall<MarketingSummary>('/summary');
export const getQueue = async (status: QueueStatus, limit = 50) =>
  listOf<QueueItemView>(await marketingCall(`/queue?status=${status}&limit=${limit}`), 'items');
export const approveItem = (id: string, payload?: Record<string, string>) =>
  marketingCall<QueueItemView>(
    `/queue/${encodeURIComponent(id)}/approve`,
    payload ? { payload } : {},
  );
export const skipItem = (id: string) =>
  marketingCall<QueueItemView>(`/queue/${encodeURIComponent(id)}/skip`, {});
export const neverTarget = (id: string) =>
  marketingCall<QueueItemView>(`/queue/${encodeURIComponent(id)}/never`, {});
export const markSent = (id: string, url: string) =>
  marketingCall<QueueItemView>(`/queue/${encodeURIComponent(id)}/mark-sent`, { url });
export const setKill = (on: boolean) => marketingCall<unknown>('/kill', { on });
export const getSettings = async () => readSettings(await marketingCall<unknown>('/settings'));
export const saveSettings = (patch: Partial<MarketingSettings>) =>
  marketingCall<unknown>('/settings', patch, 'PATCH');
export const getContacts = async () =>
  listOf<Contact>(await marketingCall('/contacts'), 'contacts');
export const saveContactEmail = (id: string, email: string) =>
  marketingCall<unknown>(`/contacts/${encodeURIComponent(id)}`, { email }, 'PATCH');

// ---- Helpers -------------------------------------------------------------------------------

const KINDS: Record<string, string> = {
  x_post: 'X post',
  x_thread: 'X thread',
  x_reply_mention: 'X reply (mentioned us)',
  x_reply_other: 'X reply',
  x_quote: 'X quote',
  x_dm_reply: 'X DM reply',
  x_dm_first: 'X first DM',
  reddit_post: 'Reddit post',
  reddit_comment: 'Reddit comment',
  reddit_modmail: 'Reddit modmail',
  email_new: 'Email',
  email_followup: 'Email follow-up',
  manual_dm: 'Manual DM',
};

export const PLATFORM_NAMES: Record<string, string> = {
  x: 'X',
  reddit: 'Reddit',
  email: 'Email',
  discord: 'Discord',
  tiktok: 'TikTok',
  instagram: 'Instagram',
};

/** A kind's label ("X first DM"); a manual DM names its platform; unknown kinds as they are. */
export function kindLabel(kind: string, platform?: string): string {
  if (kind === 'manual_dm' && platform && PLATFORM_NAMES[platform]) {
    return `${PLATFORM_NAMES[platform]} DM (you send)`;
  }
  return KINDS[kind] ?? kind;
}

/** "Expires in 3 h", "Expires in 2 days", "Expired". */
export function expiresLabel(expiresAt: string, now: number): string {
  const ms = Date.parse(expiresAt) - now;
  if (Number.isNaN(ms)) return '';
  if (ms <= 0) return 'Expired';
  const min = Math.ceil(ms / 60_000);
  if (min < 60) return `Expires in ${min} min`;
  const h = Math.round(ms / 3_600_000);
  if (h < 48) return `Expires in ${h} h`;
  return `Expires in ${Math.round(ms / 86_400_000)} days`;
}

const BUCKETS: Record<string, string> = {
  x_own: 'Own X posts',
  x_mention_reply: 'X replies to mentions',
  x_other: 'X replies and quotes to others',
  x_dm_reply: 'X DM replies',
  x_dm_first: 'X first DMs',
  reddit_post: 'Reddit posts',
  reddit_comment: 'Reddit comments',
  email_new: 'New emails',
  email_followup: 'Email follow-ups',
  manual: 'Manual (you send)',
};

/** A cap bucket's label. */
export const bucketLabel = (bucket: string) => BUCKETS[bucket] ?? bucket;

/** "3 of 5 used today" (full: "5 of 5 used today, full"). */
export function capText(c: { used: number; max: number }): string {
  return `${c.used} of ${c.max} used today${c.max > 0 && c.used >= c.max ? ', full' : ''}`;
}

/** The share of the month's budget spent, 0–100 (whole numbers; 100 when over). */
export function budgetPercent(b: { monthUsd: number; spentUsd: number }): number {
  if (!(b.monthUsd > 0)) return b.spentUsd > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, Math.round((b.spentUsd / b.monthUsd) * 100)));
}

/** "$12.40" */
export const usd = (n: number) => `$${(Number.isFinite(n) ? n : 0).toFixed(2)}`;

/** The payload fields the owner may edit before approving (the marketing spec §4.4). */
export function editableFields(kind: string): string[] {
  switch (kind) {
    case 'x_post':
    case 'x_reply_mention':
    case 'x_reply_other':
    case 'x_quote':
    case 'x_dm_reply':
    case 'x_dm_first':
    case 'reddit_comment':
    case 'manual_dm':
      return ['text'];
    case 'reddit_post':
      return ['title', 'body'];
    case 'reddit_modmail':
    case 'email_new':
    case 'email_followup':
      return ['subject', 'body'];
    default:
      // x_thread (several posts) and unknown kinds: approve or skip as drafted.
      return [];
  }
}

export const canEdit = (kind: string) => editableFields(kind).length > 0;

/** A field's label. */
export const fieldLabel = (f: string) =>
  ({ text: 'Text', title: 'Title', body: 'Body', subject: 'Subject' })[f] ?? f;

/** The draft as text: the preview when the Worker gives one, else the payload's own words. */
export function draftText(item: Pick<QueueItemView, 'preview' | 'payload'>): string {
  if (item.preview) return item.preview;
  const p = item.payload ?? {};
  if (Array.isArray(p.posts)) return (p.posts as unknown[]).map(String).join('\n\n— — —\n\n');
  return ['subject', 'title', 'text', 'body']
    .map((k) => p[k])
    .filter((v): v is string => typeof v === 'string' && v !== '')
    .join('\n\n');
}

/** The checks as a list: an array of {name|id, pass, detail}, or an object of name → result. */
export function checkList(checks: unknown): Check[] {
  const one = (name: string, v: unknown): Check | null => {
    if (typeof v === 'boolean') return { name, pass: v };
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.pass === 'boolean' || typeof o.ok === 'boolean') {
        const detail = o.detail ?? o.reason;
        return {
          name: String(o.name ?? o.id ?? name),
          pass: (o.pass ?? o.ok) as boolean,
          ...(typeof detail === 'string' && detail ? { detail } : {}),
        };
      }
    }
    return null;
  };
  if (Array.isArray(checks)) {
    return checks.map((c, i) => one(`check ${i + 1}`, c)).filter((c): c is Check => !!c);
  }
  if (checks && typeof checks === 'object') {
    return Object.entries(checks as Record<string, unknown>)
      .map(([k, v]) => one(k, v))
      .filter((c): c is Check => !!c);
  }
  return [];
}

/** The line a card shows after Approve: what happened to the item. */
export function resultText(
  item: Pick<QueueItemView, 'status' | 'status_reason' | 'error'>,
): string {
  const why = item.status_reason || item.error;
  switch (item.status) {
    case 'sent':
      return item.status_reason === 'dry-run' ? 'Sent (dry run: nothing posted)' : 'Sent';
    case 'needs_owner':
      return 'Needs you: send it by hand (Needs you, below)';
    case 'blocked':
      return `Blocked${why ? `: ${why}` : ''}`;
    case 'failed':
      return `Failed${why ? `: ${why}` : ''}`;
    case 'skipped':
      return 'Skipped';
    case 'expired':
      return 'Expired';
    default:
      return `Now ${item.status}${why ? `: ${why}` : ''}`;
  }
}

/** The settings from GET /admin/settings: `{ settings: {...} }` or the object itself. */
export function readSettings(r: unknown): MarketingSettings {
  const o = ((r as { settings?: unknown })?.settings ?? r ?? {}) as Record<string, unknown>;
  let caps: unknown = o.caps;
  if (typeof caps === 'string') {
    try {
      caps = JSON.parse(caps);
    } catch {
      caps = {};
    }
  }
  const capsOut: Record<string, number> = {};
  if (caps && typeof caps === 'object') {
    for (const [k, v] of Object.entries(caps as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n)) capsOut[k] = n;
    }
  }
  const budget = Number(o.monthly_budget_usd);
  return {
    x_approval_until: typeof o.x_approval_until === 'string' ? o.x_approval_until : '',
    reddit_mode: o.reddit_mode === 'manual' ? 'manual' : 'api',
    postal_address: typeof o.postal_address === 'string' ? o.postal_address : '',
    monthly_budget_usd: Number.isFinite(budget) ? budget : 50,
    caps: capsOut,
  };
}

/** The changed settings only (caps: the buckets whose number changed). */
export function settingsPatch(
  before: MarketingSettings,
  after: MarketingSettings,
): Partial<MarketingSettings> {
  const patch: Partial<MarketingSettings> = {};
  if (after.x_approval_until !== before.x_approval_until) {
    patch.x_approval_until = after.x_approval_until;
  }
  if (after.reddit_mode !== before.reddit_mode) patch.reddit_mode = after.reddit_mode;
  if (after.postal_address !== before.postal_address) patch.postal_address = after.postal_address;
  if (after.monthly_budget_usd !== before.monthly_budget_usd) {
    patch.monthly_budget_usd = after.monthly_budget_usd;
  }
  const caps = Object.fromEntries(
    Object.entries(after.caps).filter(([k, v]) => before.caps[k] !== v),
  );
  if (Object.keys(caps).length) patch.caps = caps;
  return patch;
}

/** The contacts waiting for the owner to find an email (behind YouTube's captcha). */
export const needsEmail = (list: Contact[]) =>
  list.filter((c) => c.contact_route === 'about-page-manual' && !c.email);

/** Sent in the last `days` days, newest first. */
export function recentSent(items: QueueItemView[], now: number, days = 7): QueueItemView[] {
  const from = now - days * 86_400_000;
  return items
    .filter((i) => i.sent_at && Date.parse(i.sent_at) >= from)
    .sort((a, b) => Date.parse(b.sent_at ?? '') - Date.parse(a.sent_at ?? ''));
}

/** A sent item's latest stats in a line ("likes 4 · replies 1"). */
export function statsText(s: Record<string, unknown> | null | undefined): string {
  if (!s) return '—';
  const parts = Object.entries(s)
    .filter(([, v]) => typeof v === 'number' || typeof v === 'string')
    .map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`);
  return parts.length ? parts.join(' · ') : '—';
}

/** A URL the owner pasted for Mark sent: https only. */
export function isHttpsUrl(s: string): boolean {
  try {
    return new URL(s).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Whether a link is safe to show as a link (http or https). */
export function safeHref(s: string | null | undefined): string | undefined {
  if (!s) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** The ordered platforms of a list, for the filter chips. */
export function platformsOf(items: Pick<QueueItemView, 'platform'>[]): string[] {
  const order = Object.keys(PLATFORM_NAMES);
  return [...new Set(items.map((i) => i.platform))].sort(
    (a, b) => order.indexOf(a) - order.indexOf(b),
  );
}

/** The text the owner copies for a manual item. */
export function copyText(item: Pick<QueueItemView, 'payload' | 'preview'>): string {
  return draftText(item);
}
