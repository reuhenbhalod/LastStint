// The Marketing tab's pure helpers (laststint-marketing docs/spec.md §11.8): labels, expiry, caps,
// budget, which fields an edit may change, the forgiving readers and the settings patch.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type MarketingSettings,
  type QueueItemView,
  budgetPercent,
  canEdit,
  capText,
  checkList,
  draftText,
  editableFields,
  expiresLabel,
  isHttpsUrl,
  kindLabel,
  marketingCall,
  needsEmail,
  platformsOf,
  readSettings,
  recentSent,
  resultText,
  safeHref,
  settingsPatch,
  statsText,
  usd,
} from './marketing.js';

const NOW = Date.parse('2026-12-04T12:00:00.000Z');

describe('labels', () => {
  it('names every kind, a manual DM by its platform, and leaves unknown kinds alone', () => {
    expect(kindLabel('x_post')).toBe('X post');
    expect(kindLabel('x_dm_first')).toBe('X first DM');
    expect(kindLabel('x_reply_mention')).toBe('X reply (mentioned us)');
    expect(kindLabel('reddit_modmail')).toBe('Reddit modmail');
    expect(kindLabel('email_followup')).toBe('Email follow-up');
    expect(kindLabel('manual_dm', 'tiktok')).toBe('TikTok DM (you send)');
    expect(kindLabel('manual_dm')).toBe('Manual DM');
    expect(kindLabel('carrier_pigeon')).toBe('carrier_pigeon');
  });

  it('expiry in minutes, hours or days, and expired', () => {
    expect(expiresLabel('2026-12-04T12:30:00.000Z', NOW)).toBe('Expires in 30 min');
    expect(expiresLabel('2026-12-04T15:00:00.000Z', NOW)).toBe('Expires in 3 h');
    expect(expiresLabel('2026-12-07T12:00:00.000Z', NOW)).toBe('Expires in 3 days');
    expect(expiresLabel('2026-12-04T11:59:00.000Z', NOW)).toBe('Expired');
    expect(expiresLabel('nope', NOW)).toBe('');
  });

  it('caps and budget', () => {
    expect(capText({ used: 3, max: 5 })).toBe('3 of 5 used today');
    expect(capText({ used: 5, max: 5 })).toBe('5 of 5 used today, full');
    expect(capText({ used: 0, max: 0 })).toBe('0 of 0 used today');
    expect(budgetPercent({ monthUsd: 50, spentUsd: 12.4 })).toBe(25);
    expect(budgetPercent({ monthUsd: 50, spentUsd: 80 })).toBe(100);
    expect(budgetPercent({ monthUsd: 0, spentUsd: 0 })).toBe(0);
    expect(budgetPercent({ monthUsd: 0, spentUsd: 1 })).toBe(100);
    expect(usd(12.4)).toBe('$12.40');
    expect(usd(Number.NaN)).toBe('$0.00');
  });

  it('a result line for each status after Approve', () => {
    expect(resultText({ status: 'sent', status_reason: null, error: null })).toBe('Sent');
    expect(resultText({ status: 'sent', status_reason: 'dry-run', error: null })).toBe(
      'Sent (dry run: nothing posted)',
    );
    expect(resultText({ status: 'blocked', status_reason: 'cap-reached', error: null })).toBe(
      'Blocked: cap-reached',
    );
    expect(resultText({ status: 'failed', status_reason: null, error: 'duplicate' })).toBe(
      'Failed: duplicate',
    );
    expect(resultText({ status: 'needs_owner', status_reason: null, error: null })).toMatch(
      /^Needs you/,
    );
  });
});

describe('editing', () => {
  it('which fields each kind may change', () => {
    expect(editableFields('x_post')).toEqual(['text']);
    expect(editableFields('x_dm_first')).toEqual(['text']);
    expect(editableFields('reddit_post')).toEqual(['title', 'body']);
    expect(editableFields('email_new')).toEqual(['subject', 'body']);
    expect(editableFields('reddit_modmail')).toEqual(['subject', 'body']);
    expect(editableFields('manual_dm')).toEqual(['text']);
    expect(editableFields('x_thread')).toEqual([]);
    expect(canEdit('x_thread')).toBe(false);
    expect(canEdit('reddit_comment')).toBe(true);
    expect(canEdit('unknown')).toBe(false);
  });

  it('the draft text: the preview first, else the payload’s words, a thread’s posts', () => {
    expect(draftText({ preview: 'P', payload: { text: 'T' } })).toBe('P');
    expect(draftText({ payload: { subject: 'S', body: 'B' } })).toBe('S\n\nB');
    expect(draftText({ payload: { posts: ['a', 'b'] } })).toBe('a\n\n— — —\n\nb');
    expect(draftText({ payload: {} })).toBe('');
  });
});

describe('forgiving readers', () => {
  it('checks as an array or an object', () => {
    expect(
      checkList([
        { name: 'links', pass: true },
        { id: 'length', ok: false, reason: 'over 280' },
        'junk',
      ]),
    ).toEqual([
      { name: 'links', pass: true },
      { name: 'length', pass: false, detail: 'over 280' },
    ]);
    expect(checkList({ dedupe: true, never_list: { pass: false, detail: 'on the list' } })).toEqual(
      [
        { name: 'dedupe', pass: true },
        { name: 'never_list', pass: false, detail: 'on the list' },
      ],
    );
    expect(checkList(null)).toEqual([]);
    expect(checkList('x')).toEqual([]);
  });

  it('settings wrapped or not, caps as JSON text, defaults for what is missing', () => {
    const s = readSettings({
      settings: {
        x_approval_until: '2026-12-18',
        reddit_mode: 'manual',
        postal_address: 'A',
        monthly_budget_usd: '40',
        caps: '{"x_own":4,"reddit_post":1,"bad":"x"}',
      },
    });
    expect(s).toEqual({
      x_approval_until: '2026-12-18',
      reddit_mode: 'manual',
      postal_address: 'A',
      monthly_budget_usd: 40,
      caps: { x_own: 4, reddit_post: 1 },
    });
    expect(readSettings({ caps: { x_own: 2 } })).toEqual({
      x_approval_until: '',
      reddit_mode: 'api',
      postal_address: '',
      monthly_budget_usd: 50,
      caps: { x_own: 2 },
    });
    expect(readSettings(null).caps).toEqual({});
  });

  it('the settings patch holds only what changed', () => {
    const before: MarketingSettings = {
      x_approval_until: '',
      reddit_mode: 'api',
      postal_address: '',
      monthly_budget_usd: 50,
      caps: { x_own: 4, reddit_post: 1 },
    };
    expect(settingsPatch(before, before)).toEqual({});
    expect(
      settingsPatch(before, {
        ...before,
        reddit_mode: 'manual',
        caps: { x_own: 2, reddit_post: 1 },
      }),
    ).toEqual({ reddit_mode: 'manual', caps: { x_own: 2 } });
  });
});

describe('lists', () => {
  const item = (over: Partial<QueueItemView>) => ({ ...over }) as QueueItemView;

  it('sent in the last 7 days, newest first', () => {
    const list = [
      item({ id: 'a', sent_at: '2026-12-03T10:00:00.000Z' }),
      item({ id: 'b', sent_at: '2026-11-20T10:00:00.000Z' }),
      item({ id: 'c', sent_at: '2026-12-04T10:00:00.000Z' }),
      item({ id: 'd', sent_at: null }),
    ];
    expect(recentSent(list, NOW).map((i) => i.id)).toEqual(['c', 'a']);
  });

  it('contacts waiting for an email; platforms in a fixed order', () => {
    const c = (id: string, route: string, email: string | null) => ({
      id,
      name: id,
      platform: 'youtube',
      url: '',
      contact_route: route,
      email,
      status: 'found',
    });
    expect(
      needsEmail([
        c('a', 'about-page-manual', null),
        c('b', 'about-page-manual', 'b@x.com'),
        c('d', 'public-page', null),
      ]).map((x) => x.id),
    ).toEqual(['a']);
    expect(
      platformsOf([item({ platform: 'email' }), item({ platform: 'x' }), item({ platform: 'x' })]),
    ).toEqual(['x', 'email']);
  });

  it('stats in a line; links only when http(s)', () => {
    expect(statsText({ likes: 4, reply_count: 1, nested: { a: 1 } })).toBe(
      'likes 4 · reply count 1',
    );
    expect(statsText(null)).toBe('—');
    expect(safeHref('https://x.com/a')).toBe('https://x.com/a');
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref(null)).toBeUndefined();
    expect(isHttpsUrl('https://reddit.com/r/a')).toBe(true);
    expect(isHttpsUrl('http://reddit.com')).toBe(false);
    expect(isHttpsUrl('nope')).toBe(false);
  });
});

describe('marketingCall', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('calls through the proxy with the admin token, and keeps a refusal’s reasons', async () => {
    const exp = Math.floor(Date.UTC(2100, 0, 1) / 1000);
    const token = `x.${btoa(JSON.stringify({ exp }))}.y`;
    vi.stubGlobal('sessionStorage', { getItem: () => token });
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        Response.json(
          { error: 'checks-failed', detail: 'edit refused', reasons: ['a link', 7] },
          { status: 400 },
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const err = (await marketingCall('/queue/q1/approve', { payload: { text: 'x' } }).catch(
      (e) => e,
    )) as { status: number; code: string; detail: string; reasons: string[] };
    expect(err).toMatchObject({
      status: 400,
      code: 'checks-failed',
      detail: 'edit refused',
      reasons: ['a link', '7'],
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/admin/marketing/queue/q1/approve');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
  });
});
