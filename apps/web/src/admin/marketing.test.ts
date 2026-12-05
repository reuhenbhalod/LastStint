// The Marketing tab's pure helpers (laststint-marketing docs/spec.md §11.8): labels, expiry, caps,
// budget, which fields an edit may change, the forgiving readers and the settings patch.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type BrowserTask,
  type MarketingSettings,
  type QueueItemView,
  browserState,
  budgetPercent,
  canEdit,
  capText,
  checkList,
  contactInput,
  draftInput,
  draftText,
  editableFields,
  expiresLabel,
  isHttpsUrl,
  keepClaim,
  kindLabel,
  leaseText,
  marketingCall,
  needsEmail,
  platformsOf,
  readSettings,
  recentSent,
  redditChecks,
  resultText,
  safeHref,
  savedClaims,
  settingsPatch,
  statsText,
  taskFields,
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
    expect(resultText({ status: 'approved', status_reason: null, error: null })).toMatch(
      /ready for the browser run/,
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
    // A preview that isn't a string (an older Worker sent the payload object) is never rendered.
    expect(draftText({ preview: { text: 'obj' }, payload: { text: 'T' } })).toBe('T');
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

describe('the browser run (Amendment H1)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('states and the lease line', () => {
    expect(browserState('approved')).toBe('Ready to claim');
    expect(browserState('sending')).toBe('Claimed');
    expect(browserState('sent')).toBe('Posted');
    expect(browserState('failed')).toBe('Failed');
    expect(leaseText('2026-12-04T12:15:00.000Z', NOW)).toBe('Lease ends 12:15 UTC (in 15 min)');
    expect(leaseText('2026-12-04T11:00:00.000Z', NOW)).toMatch(/^Lease expired/);
    expect(leaseText(null, NOW)).toBe('');
  });

  it('a task’s fields in order, a thread post by post', () => {
    const t: BrowserTask = {
      site: 'gmail',
      action: 'compose_email',
      open_url: 'https://mail.google.com/',
      fields: { body: 'B', to: 'a@b.c', subject: 'S' },
      notes: [],
    };
    expect(taskFields(t).map((f) => f.label)).toEqual(['To', 'Subject', 'Body']);
    expect(
      taskFields({ ...t, fields: { posts: ['one', 'two'] } }).map((f) => [f.label, f.value]),
    ).toEqual([
      ['Post 1', 'one'],
      ['Post 2', 'two'],
    ]);
  });

  it('keeps a claim for the tab, and forgets it', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    const claim = { lease_id: 'L1' } as never;
    keepClaim('A', claim);
    expect(savedClaims().A).toEqual({ lease_id: 'L1' });
    keepClaim('A', null);
    expect(savedClaims()).toEqual({});
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
    });
    expect(savedClaims()).toEqual({});
  });

  it('the new-draft body per kind, with its problems', () => {
    expect(draftInput('x_post', { text: 'Hi' }, 'why', '')).toEqual({
      input: { kind: 'x_post', text: 'Hi', slot: 'daily_prompt', rationale: 'why' },
    });
    expect(draftInput('x_post', { text: 'Hi', slot: 'news' }, 'why', 'x-daily-41')).toEqual({
      input: { kind: 'x_post', text: 'Hi', slot: 'news', rationale: 'why', campaign: 'x-daily-41' },
    });
    expect(draftInput('x_thread', { posts: 'a\n---\nb' }, 'w', '')).toEqual({
      input: { kind: 'x_thread', posts: ['a', 'b'], rationale: 'w' },
    });
    expect(draftInput('x_dm_first', { username: '@F1fan', text: 'Hi' }, 'w', '')).toMatchObject({
      input: { username: 'F1fan' },
    });
    expect(
      draftInput(
        'reddit_comment',
        {
          thread_url: 'https://www.reddit.com/r/a/comments/x',
          thread_title: 'T',
          sub: 'a',
          thread_created_at: '2026-12-04T10:00',
          text: 'c',
          rules_checked_at: '2026-12-04T11:50',
        },
        'w',
        '',
      ),
    ).toMatchObject({
      input: {
        thread_created_at: '2026-12-04T10:00:00.000Z',
        rules_checked_at: '2026-12-04T11:50:00.000Z',
      },
    });
    expect(draftInput('x_thread', { posts: 'only one' }, '', 'Bad')).toEqual({
      problems: [
        'A thread has 2 to 5 posts',
        'Why (rationale) is needed',
        'The campaign code isn’t valid',
      ],
    });
    expect(draftInput('reddit_post', { sub: 'a', title: 't', url: 'http://x' }, 'w', '')).toEqual({
      problems: [
        'Link URL must be an https:// link',
        'Rules read at is needed',
        'Own-content ratio (0 to 1) is needed',
      ],
    });
    expect(
      draftInput(
        'reddit_post',
        {
          sub: 'a',
          post_kind: 'self',
          title: 't',
          body: 'b',
          rules_checked_at: '2026-12-04T11:50',
          own_content_ratio: '0.05',
        },
        'w',
        '',
      ),
    ).toMatchObject({ input: { own_content_ratio: 0.05 } });
    expect(
      draftInput(
        'reddit_comment',
        {
          thread_url: 'https://www.reddit.com/r/a/comments/x',
          thread_title: 'T',
          sub: 'a',
          thread_created_at: '2026-12-04T10:00',
          text: 'c',
          rules_checked_at: '2026-12-04T11:50',
          own_content_ratio: '2',
        },
        'w',
        '',
      ),
    ).toEqual({ problems: ['Own-content ratio (0 to 1, needed with a link) must be from 0 to 1'] });
    expect(draftInput('email_new', { contact_id: 'c1', subject: 's', body: 'b' }, 'w', '')).toEqual(
      {
        problems: [
          'Video title it mentions (exact, from the contact’s recent videos; the Why must name it too) is needed',
        ],
      },
    );
    // The Worker refuses a new email whose Why doesn't name its video.
    const email = { contact_id: 'c1', subject: 's', body: 'b', video_ref: 'Monaco 1988' };
    expect(draftInput('email_new', email, 'They cover strategy', '')).toEqual({
      problems: ['Why must name the video title (video_ref) exactly'],
    });
    expect(draftInput('email_new', email, 'Their Monaco 1988 video fits', '')).toMatchObject({
      input: { video_ref: 'Monaco 1988' },
    });
    expect(
      draftInput('reddit_modmail', { sub: 'formula1', subject: 's', body: 'b' }, 'w', ''),
    ).toEqual({
      input: { kind: 'reddit_modmail', sub: 'formula1', subject: 's', body: 'b', rationale: 'w' },
    });
    expect(draftInput('nope', {}, 'w', '')).toEqual({ problems: ['unknown kind nope'] });
  });
});

describe('reddit removal checks (H1.6)', () => {
  const sent = (id: string, over: Partial<QueueItemView> = {}) =>
    ({
      id,
      platform: 'reddit',
      kind: 'reddit_comment',
      target_label: id,
      payload: { sub: 'formulaone' },
      sent_at: '2026-12-03T10:00:00.000Z',
      result_url: `https://www.reddit.com/r/formulaone/comments/${id}/`,
      ...over,
    }) as QueueItemView;
  it('due items first, then the week’s other posted Reddit items, once each', () => {
    const due = [
      {
        id: 'a',
        kind: 'reddit_post',
        target_label: 'r/webgames',
        result_url: 'https://www.reddit.com/r/webgames/comments/a/',
        sent_at: '2026-12-03T09:00:00.000Z',
        sub: 'webgames',
      },
    ];
    const list = redditChecks(
      due,
      [
        sent('a'),
        sent('b'),
        sent('old', { sent_at: '2026-11-20T10:00:00.000Z' }),
        sent('nourl', { result_url: null }),
        sent('x', { platform: 'x' }),
      ],
      NOW,
    );
    expect(list.map((c) => [c.id, c.due, c.sub])).toEqual([
      ['a', true, 'webgames'],
      ['b', false, 'formulaone'],
    ]);
  });
});

describe('add contact (H1.6)', () => {
  it('needs an https URL and a name; ready only with an email and fit 4-5', () => {
    expect(contactInput({ url: 'http://x', name: '' })).toEqual({
      problems: ['Channel URL must be an https:// link', 'Name is needed'],
    });
    expect(
      contactInput({
        url: 'https://www.youtube.com/@a',
        name: 'A',
        audience: '12,000',
        fit_score: '4',
        email: 'a@b.test',
        recent_videos: 'One\n\n Two ',
      }),
    ).toEqual({
      input: {
        platform: 'youtube',
        url: 'https://www.youtube.com/@a',
        name: 'A',
        audience: 12000,
        fit_score: 4,
        email: 'a@b.test',
        contact_route: 'public-page',
        recent_videos: [{ title: 'One' }, { title: 'Two' }],
        status: 'ready',
      },
    });
    expect(
      contactInput({ url: 'https://www.youtube.com/@a', name: 'A', fit_score: '5' }),
    ).toMatchObject({ input: { status: 'found', contact_route: 'about-page-manual' } });
    expect(
      contactInput({ url: 'https://www.youtube.com/@a', name: 'A', fit_score: '9', email: 'x' }),
    ).toEqual({ problems: ['Fit must be 1 to 5', 'Email isn’t an address'] });
  });
});
