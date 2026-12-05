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
  /** What will be sent, after the sender's footer and link rules (a string; anything else is ignored). */
  preview?: unknown;
  targetInfo?: TargetInfo | null;
  /** The latest metrics snapshot of a sent item. */
  latest_stats?: Record<string, unknown> | null;
  /** Who carries it out (Amendment H1.1): the Chrome run, the platform API, or you. */
  executor?: Executor;
  /** A claimed (sending) browser item's lease (H1.2). */
  lease_expires_at?: string | null;
  claimed_by?: string | null;
  attempts?: number;
  next_attempt_at?: string | null;
}

export type Executor = 'browser' | 'api' | 'manual';

/** An item as the browser run sees it (H1.3 BrowserItem). */
export interface BrowserItem {
  id: string;
  kind: string;
  platform: Platform;
  executor: Executor;
  status: QueueStatus;
  target_label: string;
  target_url: string | null;
  payload: Record<string, unknown>;
  rationale: string;
  risk_note: string | null;
  expires_at: string;
  attempts: number;
  capRemaining: number;
}

/** What to do on the site, worked out by the Worker (H1.3 BrowserTask). */
export interface BrowserTask {
  site: 'x' | 'reddit' | 'gmail';
  action: string;
  open_url: string;
  fields: Partial<
    Record<
      'text' | 'title' | 'body' | 'url' | 'flair_hint' | 'to' | 'subject' | 'thread_url',
      string
    >
  > & { posts?: string[] };
  media?: Array<{ key: string; url: string }>;
  notes: string[];
}

export interface Claim {
  item: BrowserItem;
  lease_id: string;
  lease_expires_at: string;
  task: BrowserTask;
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
  fit_score?: number | null;
  notes?: string | null;
}

/**
 * Who is signed in to the Marketing tab (the game's /api/admin/me): an admin is the owner; the
 * browser run's own account (MARKETING_RUN_EMAILS) is the run, which the marketing Worker keeps
 * away from approve, settings and the other owner actions, so the tab hides those buttons.
 */
export type MarketingRole = 'owner' | 'run';

/** POST /browser/runs (H1.3): the run's ID, or stop with the reason. */
export interface RunStart {
  run_id: string;
  stop: boolean;
  reason?: string | null;
  today_pt?: string;
  weekday?: string;
  x_own_posts_auto?: boolean;
}

/** A subreddit in the registry (GET /subreddits). */
export interface Subreddit {
  name: string;
  fit?: string | null;
  approach?: string | null;
  cooldown_days?: number | null;
  rules_summary?: string | null;
  rules_fetched_at?: string | null;
  last_post_at?: string | null;
  last_comment_at?: string | null;
  removals?: number | null;
  never: number | boolean;
  never_reason?: string | null;
  modmail_first?: number | boolean | null;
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
    const err = (await res.json()) as {
      error?: string;
      detail?: string;
      message?: string;
      reasons?: unknown;
    };
    code = err.error ?? code;
    // The marketing Worker's errors carry `message` (H1.3); the game's own carry `detail`.
    detail = err.detail ?? err.message;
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
/** A contact's status (the run may only set covered; the Worker refuses the rest to it). */
export const setContactStatus = (id: string, status: string) =>
  marketingCall<{ contact: Contact }>(`/contacts/${encodeURIComponent(id)}`, { status }, 'PATCH');
/** H1.6: create or update (by URL) a creator found by browsing YouTube. */
export const addContact = (input: Record<string, unknown>) =>
  marketingCall<{ contact: Contact; created: boolean }>('/contacts', input);
export const getSubreddits = async () =>
  listOf<Subreddit>(await marketingCall('/subreddits'), 'subreddits');
/** Owner only: mark a subreddit never, or allow it again. */
export const setSubredditNever = (name: string, never: boolean) =>
  marketingCall<{ ok: boolean }>(`/subreddits/${encodeURIComponent(name)}`, { never }, 'PATCH');
/** H1.3: start a run (morning, evening or manual); `stop` says the run must not go on. */
export const startRun = (kind: 'morning' | 'evening' | 'manual') =>
  marketingCall<RunStart>('/browser/runs', { kind });
export const endRun = (runId: string, summary: string) =>
  marketingCall<{ ok: boolean }>(`/browser/runs/${encodeURIComponent(runId)}/end`, {
    summary: summary.slice(0, 2000),
  });

// ---- The browser run (Amendment H1.3) ----------------------------------------------------

const item = (id: string) => `/browser/items/${encodeURIComponent(id)}`;

export const getClaimable = async () => {
  const r = await marketingCall<{ killed?: boolean; items?: BrowserItem[] }>('/browser/claimable');
  return { killed: !!r?.killed, items: r?.items ?? [] };
};
export const claimItem = (id: string) => marketingCall<Claim>(`${item(id)}/claim`, {});
export const markPosted = (id: string, leaseId: string, url: string) =>
  marketingCall<{ item: BrowserItem }>(`${item(id)}/posted`, { lease_id: leaseId, url });
export const markFailed = (id: string, leaseId: string, reason: string, landed: 'no' | 'unknown') =>
  marketingCall<{ item: BrowserItem }>(`${item(id)}/failed`, { lease_id: leaseId, reason, landed });
export const releaseItem = (id: string, leaseId: string, reason: string) =>
  marketingCall<{ item: BrowserItem }>(`${item(id)}/release`, { lease_id: leaseId, reason });
export const createDraft = (input: Record<string, unknown>) =>
  marketingCall<{
    item_id: string;
    lane: string;
    status: string;
    executor: string;
    reason?: string;
  }>('/browser/drafts', input);
/** A posted Reddit item due a removal check (H1.6 GET /browser/checks). */
export interface RedditCheck {
  id: string;
  kind: string;
  target_label: string;
  result_url: string | null;
  sent_at: string | null;
  sub: string | null;
}

export const getChecks = async () =>
  listOf<RedditCheck>(await marketingCall('/browser/checks'), 'items');
/** Records a removal check (H1.6): a removal counts toward the sub's two-removals rule. */
export const recordCheck = (id: string, removed: boolean) =>
  marketingCall<{ ok: boolean; removed: boolean; subNever: boolean }>(`${item(id)}/check`, {
    removed,
  });

/**
 * The Reddit items to check: those the Worker says are due (`due`), then the other Reddit items
 * posted in the last 7 days, newest first, each once.
 */
export function redditChecks(
  due: RedditCheck[],
  sent: QueueItemView[],
  now: number,
): Array<RedditCheck & { due: boolean }> {
  const out = due.map((d) => ({ ...d, due: true }));
  const seen = new Set(due.map((d) => d.id));
  for (const i of recentSent(sent, now)) {
    if (i.platform !== 'reddit' || !i.result_url || seen.has(i.id)) continue;
    const sub = typeof i.payload?.sub === 'string' ? i.payload.sub : null;
    out.push({
      id: i.id,
      kind: i.kind,
      target_label: i.target_label,
      result_url: i.result_url,
      sent_at: i.sent_at,
      sub,
      due: false,
    });
  }
  return out;
}

export const markReplied = (contactId: string, optOut: boolean, note?: string) =>
  marketingCall<{ contact: Contact }>(`/contacts/${encodeURIComponent(contactId)}/replied`, {
    opt_out: optOut,
    ...(note ? { note } : {}),
  });

/** A claim kept for this tab, so a reload still has its lease_id (posted, failed, release). */
const CLAIM_KEY = 'laststint:marketing-claims';

export function savedClaims(): Record<string, Claim> {
  try {
    const raw = sessionStorage.getItem(CLAIM_KEY);
    const o = raw ? (JSON.parse(raw) as Record<string, Claim>) : {};
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
}

export function keepClaim(id: string, claim: Claim | null): void {
  try {
    const all = savedClaims();
    if (claim) all[id] = claim;
    else delete all[id];
    sessionStorage.setItem(CLAIM_KEY, JSON.stringify(all));
  } catch {
    // storage blocked: the claim lives for this page only
  }
}

/** The lease line: "Lease ends 12:15 UTC (in 14 min)", or "Lease expired". */
export function leaseText(expiresAt: string | null | undefined, now: number): string {
  if (!expiresAt) return '';
  const t = Date.parse(expiresAt);
  if (Number.isNaN(t)) return '';
  if (t <= now) return 'Lease expired: check the site before doing anything';
  const hhmm = new Date(t).toISOString().slice(11, 16);
  return `Lease ends ${hhmm} UTC (in ${Math.ceil((t - now) / 60_000)} min)`;
}

/** A browser item's state for its card: waiting to claim, claimed, posted or failed. */
export function browserState(status: QueueStatus): string {
  switch (status) {
    case 'approved':
      return 'Ready to claim';
    case 'sending':
      return 'Claimed';
    case 'sent':
      return 'Posted';
    case 'failed':
      return 'Failed';
    case 'needs_owner':
      return 'Needs you';
    default:
      return status;
  }
}

/** The task's fields worth copying, in order, with labels (a thread's posts one by one). */
export function taskFields(t: BrowserTask): Array<{ key: string; label: string; value: string }> {
  const labels: Record<string, string> = {
    to: 'To',
    subject: 'Subject',
    title: 'Title',
    url: 'Link',
    thread_url: 'Thread',
    flair_hint: 'Flair',
    text: 'Text',
    body: 'Body',
  };
  const out: Array<{ key: string; label: string; value: string }> = [];
  for (const k of ['to', 'subject', 'title', 'url', 'thread_url', 'flair_hint', 'text', 'body']) {
    const v = (t.fields as Record<string, unknown>)[k];
    if (typeof v === 'string' && v) out.push({ key: k, label: labels[k] as string, value: v });
  }
  (t.fields.posts ?? []).forEach((p, i) =>
    out.push({ key: `post-${i + 1}`, label: `Post ${i + 1}`, value: String(p) }),
  );
  return out;
}

// ---- New draft (H1.3 DraftInput) ------------------------------------------------------------

export type DraftField = {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'url' | 'datetime' | 'select';
  options?: string[];
  optional?: boolean;
};

const X_REPLY: DraftField[] = [
  { key: 'tweet_url', label: 'Post URL', type: 'url' },
  { key: 'author_username', label: 'Author username (no @)', type: 'text' },
  { key: 'original_text', label: 'Their post’s text', type: 'textarea' },
  { key: 'text', label: 'Text', type: 'textarea' },
];

/** The kinds a new draft can be, per platform, and each kind's fields (H1.3). */
export const DRAFT_KINDS: Record<string, Record<string, DraftField[]>> = {
  x: {
    x_post: [
      { key: 'text', label: 'Text', type: 'textarea' },
      {
        key: 'slot',
        label: 'Slot',
        type: 'select',
        options: ['daily_prompt', 'daily_results', 'weekly', 'explainer', 'news'],
      },
    ],
    x_thread: [
      {
        key: 'posts',
        label: 'Posts (2 to 5, one per block, split by a line ---)',
        type: 'textarea',
      },
    ],
    x_reply_mention: X_REPLY,
    x_reply_other: X_REPLY,
    x_quote: X_REPLY,
    x_dm_first: [
      { key: 'username', label: 'Username (no @)', type: 'text' },
      { key: 'text', label: 'Text', type: 'textarea' },
    ],
    x_dm_followup: [
      { key: 'username', label: 'Username (no @)', type: 'text' },
      { key: 'text', label: 'Text', type: 'textarea' },
    ],
  },
  reddit: {
    reddit_post: [
      { key: 'sub', label: 'Subreddit (no r/)', type: 'text' },
      { key: 'post_kind', label: 'Post kind', type: 'select', options: ['self', 'link'] },
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'body', label: 'Body', type: 'textarea', optional: true },
      { key: 'url', label: 'Link URL', type: 'url', optional: true },
      { key: 'flair_hint', label: 'Flair', type: 'text', optional: true },
      { key: 'rules_checked_at', label: 'Rules read at', type: 'datetime' },
      { key: 'own_content_ratio', label: 'Own-content ratio (0 to 1)', type: 'text' },
    ],
    reddit_comment: [
      { key: 'thread_url', label: 'Thread URL', type: 'url' },
      { key: 'thread_title', label: 'Thread title', type: 'text' },
      { key: 'sub', label: 'Subreddit (no r/)', type: 'text' },
      { key: 'thread_created_at', label: 'Thread posted at', type: 'datetime' },
      { key: 'text', label: 'Text', type: 'textarea' },
      { key: 'rules_checked_at', label: 'Rules read at', type: 'datetime' },
      {
        key: 'own_content_ratio',
        label: 'Own-content ratio (0 to 1, needed with a link)',
        type: 'text',
        optional: true,
      },
    ],
    reddit_modmail: [
      { key: 'sub', label: 'Subreddit (no r/)', type: 'text' },
      { key: 'subject', label: 'Subject', type: 'text' },
      { key: 'body', label: 'Body', type: 'textarea' },
    ],
  },
  email: {
    email_new: [
      { key: 'contact_id', label: 'Contact ID', type: 'text' },
      { key: 'subject', label: 'Subject', type: 'text' },
      { key: 'body', label: 'Body', type: 'textarea' },
      {
        key: 'video_ref',
        label:
          'Video title it mentions (exact, from the contact’s recent videos; the Why must name it too)',
        type: 'text',
      },
    ],
    email_followup: [
      { key: 'contact_id', label: 'Contact ID', type: 'text' },
      { key: 'subject', label: 'Subject', type: 'text' },
      { key: 'body', label: 'Body', type: 'textarea' },
    ],
  },
};

/** The campaign code rule (track.ts, the Worker's events.ts). */
const CAMPAIGN_RE = /^(x|rd|em|dc|pr|tt|ig)-[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * The create-draft body from the form, or the problems to fix first. Datetimes from a
 * datetime-local field are read as UTC; a thread's posts are split on lines of ---.
 */
export function draftInput(
  kind: string,
  values: Record<string, string>,
  rationale: string,
  campaign: string,
): { input: Record<string, unknown> } | { problems: string[] } {
  const fields = Object.values(DRAFT_KINDS).find((k) => k[kind])?.[kind];
  if (!fields) return { problems: [`unknown kind ${kind}`] };
  const problems: string[] = [];
  const input: Record<string, unknown> = { kind };
  for (const f of fields) {
    // A select shows its first option until changed: that's its value.
    const v = (values[f.key] ?? (f.type === 'select' ? (f.options?.[0] ?? '') : '')).trim();
    if (!v) {
      if (!f.optional) problems.push(`${f.label} is needed`);
      continue;
    }
    if (f.key === 'posts') {
      const posts = v
        .split(/\n\s*---\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (posts.length < 2 || posts.length > 5) problems.push('A thread has 2 to 5 posts');
      input.posts = posts;
    } else if (f.type === 'datetime') {
      const t = Date.parse(/Z$|[+-]\d\d:\d\d$/.test(v) ? v : `${v}Z`);
      if (Number.isNaN(t)) problems.push(`${f.label} isn’t a date and time`);
      else input[f.key] = new Date(t).toISOString();
    } else if (f.key === 'own_content_ratio') {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 1) problems.push(`${f.label} must be from 0 to 1`);
      else input[f.key] = n;
    } else if (f.type === 'url' && !isHttpsUrl(v)) {
      problems.push(`${f.label} must be an https:// link`);
    } else {
      input[f.key] = f.key === 'username' || f.key === 'author_username' ? v.replace(/^@/, '') : v;
    }
  }
  if (!rationale.trim()) problems.push('Why (rationale) is needed');
  // The Worker refuses a new email whose rationale doesn't name its video (video_ref).
  const ref = typeof input.video_ref === 'string' ? input.video_ref : '';
  if (ref && rationale.trim() && !rationale.toLowerCase().includes(ref.toLowerCase())) {
    problems.push('Why must name the video title (video_ref) exactly');
  } else if (rationale.length > 1000) problems.push('Why is at most 1,000 characters');
  input.rationale = rationale.trim();
  const c = campaign.trim();
  if (c) {
    if (c.length > 40 || !CAMPAIGN_RE.test(c)) problems.push('The campaign code isn’t valid');
    // VERIFY: H1.3's DraftInput lists no campaign field; the Worker may ignore it. The code
    // still counts when it's in the text's link (?c=).
    else input.campaign = c;
  }
  return problems.length ? { problems } : { input };
}

// ---- Helpers -------------------------------------------------------------------------------

const KINDS: Record<string, string> = {
  x_post: 'X post',
  x_thread: 'X thread',
  x_reply_mention: 'X reply (mentioned us)',
  x_reply_other: 'X reply',
  x_quote: 'X quote',
  x_dm_reply: 'X DM reply',
  x_dm_first: 'X first DM',
  x_dm_followup: 'X DM follow-up',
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
  // Only a string preview: an older Worker sent the payload object here, which isn't text.
  if (typeof item.preview === 'string' && item.preview) return item.preview;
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
    case 'approved':
      return 'Approved: ready for the browser run (Ready to post, below)';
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

// ---- Contacts (H1.6) and the run ----------------------------------------------------------------

/** The statuses a contact can have (the marketing spec §5 contacts.status). */
export const CONTACT_STATUSES = [
  'found',
  'ready',
  'queued',
  'sent',
  'followed_up',
  'replied',
  'covered',
  'declined',
  'do_not_contact',
] as const;

/**
 * The POST /contacts body from the Add contact form, or the problems to fix first. Recent video
 * titles are one per line (up to 10), copied exactly; status is ready only with an email and fit
 * 4-5 (the run's brief), otherwise found.
 */
export function contactInput(
  v: Record<string, string>,
): { input: Record<string, unknown> } | { problems: string[] } {
  const problems: string[] = [];
  const get = (k: string) => (v[k] ?? '').trim();
  const input: Record<string, unknown> = { platform: get('platform') || 'youtube' };
  if (!isHttpsUrl(get('url'))) problems.push('Channel URL must be an https:// link');
  else input.url = get('url');
  if (!get('name')) problems.push('Name is needed');
  else input.name = get('name').slice(0, 200);
  if (get('audience')) {
    const n = Number(get('audience').replace(/[,\s]/g, ''));
    if (!Number.isInteger(n) || n < 0) problems.push('Subscribers must be a whole number');
    else input.audience = n;
  }
  if (get('fit_score')) {
    const n = Number(get('fit_score'));
    if (!Number.isInteger(n) || n < 1 || n > 5) problems.push('Fit must be 1 to 5');
    else input.fit_score = n;
  }
  for (const k of ['focus', 'hook', 'notes']) if (get(k)) input[k] = get(k);
  const email = get('email');
  if (email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problems.push('Email isn’t an address');
    else input.email = email;
  }
  input.contact_route = email ? 'public-page' : 'about-page-manual';
  const titles = get('recent_videos')
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean);
  if (titles.length > 10) problems.push('At most 10 recent video titles');
  if (titles.length) input.recent_videos = titles.slice(0, 10).map((title) => ({ title }));
  input.status =
    email && typeof input.fit_score === 'number' && input.fit_score >= 4 ? 'ready' : 'found';
  return problems.length ? { problems } : { input };
}

/** The run started in this tab (its ID for End run), kept across a reload. */
const RUN_KEY = 'laststint:marketing-run';

export function savedRun(): RunStart | null {
  try {
    const raw = sessionStorage.getItem(RUN_KEY);
    const r = raw ? (JSON.parse(raw) as RunStart) : null;
    return r && typeof r.run_id === 'string' ? r : null;
  } catch {
    return null;
  }
}

export function keepRun(run: RunStart | null): void {
  try {
    if (run) sessionStorage.setItem(RUN_KEY, JSON.stringify(run));
    else sessionStorage.removeItem(RUN_KEY);
  } catch {
    // storage blocked: the run lives for this page only
  }
}

/** Whether a subreddit is marked never (the registry stores 0/1). */
export const isNever = (s: Pick<Subreddit, 'never'>) => s.never === true || s.never === 1;
