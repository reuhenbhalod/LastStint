// The admin Marketing tab (/admin/marketing, laststint-marketing docs/spec.md §11.8, §14) against
// the fake admin API (adminApi.ts marketingFixture): the queue renders, approve → sent, edit →
// approve edited (and a refused edit), skip, never this target, the kill switch both ways, the
// needs-you items (copy, mark sent), the settings, a contact's email, the Reddit removal checks
// (still live, mark removed, the two-removals rule), the marketing Worker not connected, and
// phone width without a sideways scroll.
import type { Page } from '@playwright/test';
import { expect, test } from '../coverage.js';
import { fakeAdmin, nextDialog, openTab, signIn } from './adminApi.js';

const section = (page: Page, title: string) =>
  page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) });
const card = (page: Page, name: string) => page.getByRole('article', { name, exact: true });
const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function open(page: Page) {
  await openTab(page, '/admin/marketing');
  await expect(page.getByRole('heading', { name: 'Marketing', level: 1 })).toBeVisible();
  await expect(card(page, 'X post to @LastStint')).toBeVisible();
}

test('the tab: header, tiles, caps and the queue newest first', async ({ page }) => {
  await fakeAdmin(page);
  await signIn(page);
  await open(page);
  await expect(page.getByText('Sender: dry')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Kill switch' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(page.getByText('$12.40 / $50.00')).toBeVisible();
  await expect(page.getByText('$37.60 left')).toBeVisible();
  await expect(page.getByText('✗ Reddit: token expired')).toBeVisible();
  await expect(page.getByText('✓ X (@LastStint)')).toBeVisible();
  await expect(
    section(page, 'Today’s caps (PT)').getByText('5 of 5 used today, full'),
  ).toBeVisible();

  const queue = section(page, 'Queue');
  await expect(queue.getByRole('article')).toHaveCount(4);
  await expect(queue.getByRole('article').first()).toHaveAttribute(
    'aria-label',
    'X post to @LastStint',
  );
  const reddit = card(page, 'Reddit post to r/formulaone');
  await expect(reddit).toContainText('Self-promotion on Saturdays only.');
  await expect(reddit).toContainText('Mods remove low-effort posts.');
  await expect(reddit).toContainText('✗ cooldown');
  await expect(card(page, 'Email to Ann Creates')).toContainText('12,000 subscribers');
  await expect(card(page, 'X first DM to @f1fan')).toContainText('Who else misses refuelling?');
  await expect(card(page, 'X post to @LastStint').getByRole('img')).toBeVisible();

  // The platform chips filter the queue.
  await queue.getByRole('button', { name: 'Reddit', exact: true }).click();
  await expect(queue.getByRole('article')).toHaveCount(1);
  await queue.getByRole('button', { name: 'Email', exact: true }).click();
  await expect(queue.getByRole('article')).toHaveCount(1);
  await queue.getByRole('button', { name: 'X', exact: true }).click();
  await expect(queue.getByRole('article')).toHaveCount(2);
  await queue.getByRole('button', { name: 'All', exact: true }).click();
  await expect(queue.getByRole('article')).toHaveCount(4);
  await queue.getByRole('button', { name: 'Refresh' }).click();

  // The target links out in a new tab.
  await expect(reddit.getByRole('link', { name: 'r/formulaone' })).toHaveAttribute(
    'target',
    '_blank',
  );
});

test('approve: a browser item becomes ready to claim; an API one sends or is blocked', async ({
  page,
}) => {
  const api = await fakeAdmin(page, (s) => {
    const dm = s.marketing.items.find((i) => i.id === 'q-dm');
    if (dm) dm.executor = 'api';
    const email = s.marketing.items.find((i) => i.id === 'q-email');
    if (email) email.executor = 'api';
  });
  await signIn(page);
  await open(page);
  const post = card(page, 'X post to @LastStint');
  await post.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(post.getByRole('status')).toHaveText(
    'Approved: ready for the browser run (Ready to post, below)',
  );
  expect(api.last('POST', '/api/admin/marketing/queue/q-x/approve')).toEqual({});

  const email = card(page, 'Email to Ann Creates');
  await email.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(email.getByRole('status')).toHaveText('Sent (dry run: nothing posted)');

  const dm = card(page, 'X first DM to @f1fan');
  await dm.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(dm.getByRole('status')).toHaveText('Blocked: cap-reached');
  expect(api.state.log.entries[0]?.action).toBe('marketing');

  // On the next load the approved post is in the browser run's list.
  await page.getByRole('button', { name: 'Refresh ready list' }).click();
  await expect(
    section(page, 'Ready to post (browser run)').getByRole('article', {
      name: 'X post to @LastStint',
      exact: true,
    }),
  ).toBeVisible();
});

test('edit, then approve edited; a refused edit shows its reasons; cancel', async ({ page }) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const reddit = card(page, 'Reddit post to r/formulaone');
  await reddit.getByRole('button', { name: 'Edit' }).click();
  await reddit.getByRole('button', { name: 'Cancel edit' }).click();
  await reddit.getByRole('button', { name: 'Edit' }).click();
  await reddit.getByLabel('Title').fill('A daily F1 strategy game I made');
  await reddit.getByLabel('Body').fill('See bad-link here');
  await reddit.getByRole('button', { name: 'Approve edited' }).click();
  await expect(reddit).toContainText('a link to another site');
  await reddit.getByLabel('Body').fill('Hi all, feedback welcome.');
  await reddit.getByRole('button', { name: 'Approve edited' }).click();
  await expect(reddit.getByRole('status')).toHaveText(
    'Approved: ready for the browser run (Ready to post, below)',
  );
  expect(api.last('POST', '/api/admin/marketing/queue/q-reddit/approve')).toEqual({
    payload: { title: 'A daily F1 strategy game I made', body: 'Hi all, feedback welcome.' },
  });
});

test('skip, and never this target (asks first)', async ({ page }) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const email = card(page, 'Email to Ann Creates');
  await email.getByRole('button', { name: 'Skip' }).click();
  await expect(email.getByRole('status')).toHaveText('Skipped');

  const dm = card(page, 'X first DM to @f1fan');
  let asked = nextDialog(page, false);
  await dm.getByRole('button', { name: 'Never this target' }).click();
  expect(await asked).toContain('Never contact @f1fan again?');
  expect(api.calls('POST', '/api/admin/marketing/queue/q-dm/never')).toHaveLength(0);
  asked = nextDialog(page, true);
  await dm.getByRole('button', { name: 'Never this target' }).click();
  await asked;
  await expect(dm.getByRole('status')).toHaveText('Skipped, and this target is on the never list');
  expect(api.state.marketing.items.find((i) => i.id === 'q-dm')?.status).toBe('skipped');
});

test('the kill switch: on and off, each confirmed', async ({ page }) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const kill = page.getByRole('button', { name: 'Kill switch' });
  let asked = nextDialog(page, false);
  await kill.click();
  expect(await asked).toContain('Turn the kill switch on?');
  expect(api.calls('POST', '/api/admin/marketing/kill')).toHaveLength(0);
  asked = nextDialog(page, true);
  await kill.click();
  await asked;
  const on = page.getByRole('button', { name: 'Kill switch is on' });
  await expect(on).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('The kill switch is on: nothing is sent')).toBeVisible();
  expect(api.last('POST', '/api/admin/marketing/kill')).toEqual({ on: true });
  asked = nextDialog(page, true);
  await on.click();
  expect(await asked).toContain('Turn the kill switch off?');
  await expect(page.getByRole('button', { name: 'Kill switch' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(api.last('POST', '/api/admin/marketing/kill')).toEqual({ on: false });
});

test('needs you: the prefilled link, copy, and mark sent with its link', async ({ page }) => {
  const api = await fakeAdmin(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page);
  await open(page);
  const needs = section(page, 'Needs you');
  const manual = needs.getByRole('article', { name: 'Reddit post to r/F1Game' });
  await expect(manual.getByRole('link', { name: 'Open the prefilled page' })).toHaveAttribute(
    'href',
    'https://www.reddit.com/r/F1Game/submit?title=Hi',
  );
  await manual.getByRole('button', { name: 'Copy text' }).click();
  await expect(manual.getByText(/Copied\.|Couldn’t copy/)).toBeVisible();

  // A link that isn't https is refused here; a good one is sent.
  page.once('dialog', (d) => d.accept('http://reddit.com/x'));
  await manual.getByRole('button', { name: 'Mark sent' }).click();
  await expect(manual.getByText('That isn’t an https:// link.')).toBeVisible();
  page.once('dialog', (d) => d.accept('https://www.reddit.com/r/F1Game/comments/abc'));
  await manual.getByRole('button', { name: 'Mark sent' }).click();
  await expect(manual.getByText('Marked sent.')).toBeVisible();
  expect(api.last('POST', '/api/admin/marketing/queue/q-manual/mark-sent')).toEqual({
    url: 'https://www.reddit.com/r/F1Game/comments/abc',
  });
  await expect(
    needs.getByRole('article', { name: 'Discord DM (you send) to F1 Strategy server' }),
  ).toBeVisible();
});

test('sent this week, settings (caps lower only) and a contact’s email', async ({ page }) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const sent = section(page, 'Sent (7 days)');
  await expect(sent.locator('tbody tr')).toHaveCount(2);
  await expect(sent.getByText('likes 4 · replies 1')).toBeVisible();
  await expect(sent.getByRole('link', { name: 'Open', exact: true })).toBeVisible();

  const settings = section(page, 'Settings');
  const save = settings.getByRole('button', { name: 'Save settings' });
  await expect(save).toBeDisabled();
  await settings.getByLabel('Reddit mode').selectOption('manual');
  await settings.getByLabel('Lower Own X posts').fill('2');
  await settings.getByLabel(/Postal address/).fill('1 Pit Lane');
  await settings.getByLabel(/Own X posts need approval until/).fill('2026-11-30');
  await settings.getByLabel('Monthly budget (USD)').fill('40');
  await save.click();
  await expect(settings.getByText('Saved.')).toBeVisible();
  expect(api.last('PATCH', '/api/admin/marketing/settings')).toEqual({
    x_approval_until: '2026-11-30',
    reddit_mode: 'manual',
    postal_address: '1 Pit Lane',
    monthly_budget_usd: 40,
    caps: { x_own: 2 },
  });

  const contacts = section(page, 'Contacts needing an email');
  await expect(contacts.getByText('Has Email')).toHaveCount(0);
  await contacts.getByLabel('Email for Bo Laps').fill('bo@laps.test');
  await contacts.getByRole('button', { name: 'Save email' }).click();
  await expect(contacts.getByText('Saved.')).toBeVisible();
  expect(api.last('PATCH', '/api/admin/marketing/contacts/c1')).toEqual({ email: 'bo@laps.test' });
});

test('the marketing Worker not connected shows a notice, not an error', async ({ page }) => {
  await fakeAdmin(page, (s) => {
    s.marketing.off = true;
  });
  await signIn(page);
  await openTab(page, '/admin/marketing');
  await expect(
    page.getByText(
      'The marketing Worker isn’t connected yet (docs: laststint-marketing setup.md).',
    ),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Kill switch' })).toHaveCount(0);
});

test('the summary failing says so', async ({ page }) => {
  const api = await fakeAdmin(page);
  api.fail('GET', '/api/admin/marketing/summary', { status: 502, error: 'marketing-down' });
  await signIn(page);
  await openTab(page, '/admin/marketing');
  await expect(page.getByText('The server said marketing-down (502).')).toBeVisible();
});

test('phone width: no sideways scroll', async ({ page }) => {
  await fakeAdmin(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await open(page);
  await page.waitForLoadState('networkidle');
  expect(await noSideScroll(page)).toBeLessThanOrEqual(0);
});

// ---- The browser run (Amendment H1) ---------------------------------------------------------

const ready = (page: Page) => section(page, 'Ready to post (browser run)');

test('browser run: claim shows the exact text and link, then mark posted', async ({ page }) => {
  const api = await fakeAdmin(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page);
  await open(page);
  const item = ready(page).getByRole('article', { name: 'X post to @LastStint (results)' });
  await expect(item.getByRole('status', { name: 'State' })).toHaveText('Ready to claim');
  await expect(item).toContainText('3 left in today’s cap');
  await item.getByRole('button', { name: 'Claim' }).click();
  await expect(item.getByRole('status', { name: 'State' })).toHaveText('Claimed');
  await expect(item.getByText('Lease ends 12:15 UTC (in 15 min)')).toBeVisible();
  await expect(item.getByRole('link', { name: 'Open the page to post' })).toHaveAttribute(
    'href',
    'https://x.com/compose/post',
  );
  await expect(item.getByLabel('Text', { exact: true })).toHaveValue(
    'Can you beat the real call today? laststint.com/?c=x-daily-41',
  );
  await item.getByRole('button', { name: 'Copy text' }).click();
  await expect(item.getByText(/Copied\.|Couldn’t copy/)).toBeVisible();
  await expect(item.getByText('Post as @LastStint.')).toBeVisible();

  // An http link is refused here; an https one is recorded.
  await item.getByLabel('Posted URL').fill('http://x.com/a');
  await item.getByRole('button', { name: 'Mark posted' }).click();
  await expect(item.getByText('The posted URL must be an https:// link.')).toBeVisible();
  await item.getByLabel('Posted URL').fill('https://x.com/LastStint/status/123');
  await item.getByRole('button', { name: 'Mark posted' }).click();
  await expect(item.getByRole('status', { name: 'State' })).toHaveText('Posted');
  await expect(item.getByRole('link', { name: 'Open what was posted' })).toBeVisible();
  expect(api.last('POST', '/api/admin/marketing/browser/items/q-ready-x/posted')).toEqual({
    lease_id: 'lease-q-ready-x',
    url: 'https://x.com/LastStint/status/123',
  });
});

test('browser run: mark failed (not sure it posted), and release', async ({ page }) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const email = ready(page).getByRole('article', { name: 'Email to Cy Racing' });
  await email.getByRole('button', { name: 'Claim' }).click();
  await expect(email.getByLabel('To', { exact: true })).toHaveValue('cy@creator.test');
  await expect(email.getByLabel('Subject', { exact: true })).toHaveValue('A strategy game');
  await expect(email.getByLabel('Body', { exact: true })).toHaveValue('Hi Cy,\n\n1 Pit Lane');
  // Each field is copied on its own (the run pastes them into Gmail one by one).
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  for (const f of ['To', 'Subject', 'Body']) {
    await email.getByLabel(f, { exact: true }).click();
    await email.getByRole('button', { name: `Copy ${f.toLowerCase()}` }).click();
  }
  await expect(email.getByText(/Copied\.|Couldn’t copy/)).toHaveCount(3);
  await email.getByRole('button', { name: 'Mark failed' }).click();
  await expect(email.getByText('Say what went wrong first.')).toBeVisible();
  await email.getByLabel('Failure reason').fill('Gmail froze after Send');
  await email.getByRole('button', { name: 'Mark failed' }).click();
  await expect(email.getByRole('status', { name: 'State' })).toHaveText('Needs you');
  expect(api.last('POST', '/api/admin/marketing/browser/items/q-ready-email/failed')).toEqual({
    lease_id: 'lease-q-ready-email',
    reason: 'Gmail froze after Send',
    landed: 'unknown',
  });

  const post = ready(page).getByRole('article', { name: 'X post to @LastStint (results)' });
  await post.getByRole('button', { name: 'Claim' }).click();
  await post.getByLabel('Did anything get published?').selectOption('no');
  await post.getByRole('button', { name: 'Release (nothing was tried)' }).click();
  await expect(post.getByRole('status', { name: 'State' })).toHaveText('Ready to claim');
  expect(api.last('POST', '/api/admin/marketing/browser/items/q-ready-x/release')).toEqual({
    lease_id: 'lease-q-ready-x',
    reason: 'stopped before posting',
  });
  // The item claimed elsewhere shows its lease, with no buttons.
  const other = ready(page).getByRole('article', {
    name: 'Reddit comment to r/F1Technical thread',
  });
  await expect(other.getByRole('status', { name: 'State' })).toHaveText('Claimed');
  await expect(other).toContainText('Lease ends 12:10 UTC');
  await expect(other).toContainText('by browser:other@example.com');
  await expect(other.getByRole('button')).toHaveCount(0);
});

test('browser run: a full cap and a failed-but-not-posted', async ({ page }) => {
  const api = await fakeAdmin(page, (s) => {
    s.marketing.capFull = ['q-ready-email'];
  });
  await signIn(page);
  await open(page);
  const email = ready(page).getByRole('article', { name: 'Email to Cy Racing' });
  await email.getByRole('button', { name: 'Claim' }).click();
  await expect(email.getByText('today’s cap is full (429)')).toBeVisible();
  const post = ready(page).getByRole('article', { name: 'X post to @LastStint (results)' });
  await post.getByRole('button', { name: 'Claim' }).click();
  await post.getByLabel('Failure reason').fill('Composer showed an error');
  await post.getByLabel('Did anything get published?').selectOption('no');
  await post.getByRole('button', { name: 'Mark failed' }).click();
  await expect(post.getByRole('status', { name: 'State' })).toHaveText('Ready to claim');
  expect(api.last('POST', '/api/admin/marketing/browser/items/q-ready-x/failed')).toMatchObject({
    landed: 'no',
  });
});

test('the kill switch empties the ready list', async ({ page }) => {
  await fakeAdmin(page, (s) => {
    s.marketing.summary.killSwitch = true;
  });
  await signIn(page);
  await openTab(page, '/admin/marketing');
  await expect(
    ready(page).getByText('The kill switch is on: nothing can be claimed.'),
  ).toBeVisible();
  await expect(ready(page).getByRole('button', { name: 'Claim' })).toHaveCount(0);
});

test('new draft: kinds per platform, problems first, then queued', async ({ page }) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const form = page.getByRole('form', { name: 'New draft' });
  await form.getByLabel('Draft platform').selectOption('reddit');
  await form.getByLabel('Draft kind').selectOption('reddit_comment');
  await form.getByRole('button', { name: 'Queue draft' }).click();
  await expect(form.getByText(/Thread URL is needed/)).toBeVisible();
  await form.getByLabel('Thread URL').fill('https://www.reddit.com/r/F1Technical/comments/abc/x');
  await form.getByLabel('Thread title').fill('Undercut vs overcut');
  await form.getByLabel('Subreddit (no r/)').fill('F1Technical');
  await form.getByLabel('Thread posted at (UTC)').fill('2026-11-11T09:00');
  await form
    .getByLabel('Text', { exact: true })
    .fill('The undercut works when the tyre delta is big.');
  await form.getByLabel('Rules read at (UTC)').fill('2026-11-11T11:55');
  await form.getByLabel('Why (rationale)').fill('A strategy question we can answer.');
  await form.getByLabel('Campaign code (optional, e.g. x-daily-41)').fill('rd-f1technical-1111');
  await form.getByRole('button', { name: 'Queue draft' }).click();
  await expect(form.getByText(/Draft q-new-\d+ queued: approve lane, pending\./)).toBeVisible();
  expect(api.last('POST', '/api/admin/marketing/browser/drafts')).toEqual({
    kind: 'reddit_comment',
    thread_url: 'https://www.reddit.com/r/F1Technical/comments/abc/x',
    thread_title: 'Undercut vs overcut',
    sub: 'F1Technical',
    thread_created_at: '2026-11-11T09:00:00.000Z',
    text: 'The undercut works when the tyre delta is big.',
    rules_checked_at: '2026-11-11T11:55:00.000Z',
    rationale: 'A strategy question we can answer.',
    campaign: 'rd-f1technical-1111',
  });

  // An X post the Worker refuses shows its reasons.
  await form.getByLabel('Draft platform').selectOption('x');
  await form.getByLabel('Draft kind').selectOption('x_post');
  await form.getByLabel('Text', { exact: true }).fill('Thanks @someone');
  await form.getByLabel('Slot').selectOption('news');
  await form.getByLabel('Why (rationale)').fill('News.');
  await form.getByRole('button', { name: 'Queue draft' }).click();
  await expect(form.getByText('mentions-other-account')).toBeVisible();
});

test('email replies: mark replied, and opted out', async ({ page }) => {
  const api = await fakeAdmin(page, (s) => {
    s.marketing.items.push({
      ...(s.marketing.items.find((i) => i.id === 'q-sent-email') as never),
      id: 'q-sent-email-2',
      target_label: 'Eve Laps',
      payload: { contact_id: 'c5', subject: 'Hi', body: 'Hi Eve,' },
    });
  });
  await signIn(page);
  await open(page);
  const replies = section(page, 'Email replies');
  const dee = replies.getByRole('group', { name: 'Email to Dee Pits' });
  await dee.getByRole('button', { name: 'Mark replied', exact: true }).click();
  await expect(dee.getByText('Marked replied')).toBeVisible();
  const eve = replies.getByRole('group', { name: 'Email to Eve Laps' });
  await eve.getByRole('button', { name: 'Mark replied: opted out' }).click();
  await expect(eve.getByText('Opted out: never emailed again')).toBeVisible();
  expect(api.state.marketing.replied).toEqual([
    { id: 'c3', opt_out: false },
    { id: 'c5', opt_out: true },
  ]);
});

test('reddit removal checks: due items, still live, mark removed (asks first), two removals → never', async ({
  page,
}) => {
  const reddit = (id: string, sub: string, label: string) =>
    ({
      id,
      created_at: '2026-11-10T09:00:00.000Z',
      platform: 'reddit',
      kind: 'reddit_comment',
      lane: 'approve',
      target_key: `reddit:thread:t3_${id}`,
      target_url: null,
      target_label: label,
      payload: { sub, text: 'A helpful answer. I made a game about it.' },
      rationale: 'r',
      risk_note: null,
      checks: [],
      campaign: null,
      status: 'sent',
      status_reason: null,
      edited: 0,
      expires_at: '2026-11-14T09:00:00.000Z',
      sent_at: '2026-11-10T10:00:00.000Z',
      result_url: `https://www.reddit.com/r/${sub}/comments/${id}/x/`,
      error: null,
      executor: 'browser',
    }) as never;
  const api = await fakeAdmin(page, (s) => {
    s.marketing.items.push(
      reddit('rd1', 'formulaone', 'r/formulaone: off-season games'),
      reddit('rd2', 'formulaone', 'r/formulaone: undercut maths'),
      reddit('rd3', 'f1technical', 'r/f1technical: pit loss'),
    );
    s.marketing.checksDue = ['rd1', 'rd3'];
  });
  await signIn(page);
  await open(page);
  const checks = section(page, 'Reddit removal checks');
  await expect(checks.getByRole('group')).toHaveCount(3);
  const rd1 = checks.getByRole('group', { name: 'Check r/formulaone: off-season games' });
  const rd2 = checks.getByRole('group', { name: 'Check r/formulaone: undercut maths' });
  const rd3 = checks.getByRole('group', { name: 'Check r/f1technical: pit loss' });
  await expect(rd1).toContainText('due a check');
  await expect(rd2).not.toContainText('due a check');
  await expect(rd2.getByRole('button', { name: 'Still live' })).toHaveCount(0);
  const onReddit = rd1.getByRole('link', { name: 'Open on Reddit' });
  await expect(onReddit).toHaveAttribute(
    'href',
    'https://www.reddit.com/r/formulaone/comments/rd1/x/',
  );
  await expect(onReddit).toHaveAttribute('target', '_blank');
  const [tab] = await Promise.all([page.waitForEvent('popup'), onReddit.click()]);
  await tab.close();

  await rd3.getByRole('button', { name: 'Still live' }).click();
  await expect(rd3.getByText('Checked: still live')).toBeVisible();

  let asked = nextDialog(page, false);
  await rd1.getByRole('button', { name: 'Mark removed' }).click();
  expect(await asked).toContain('Two removals in one subreddit');
  expect(api.calls('POST', '/api/admin/marketing/browser/items/rd1/check')).toHaveLength(0);
  asked = nextDialog(page, true);
  await rd1.getByRole('button', { name: 'Mark removed' }).click();
  await asked;
  await expect(rd1.getByText('Marked removed', { exact: true })).toBeVisible();
  asked = nextDialog(page, true);
  await rd2.getByRole('button', { name: 'Mark removed' }).click();
  await asked;
  await expect(rd2.getByText('Marked removed: r/formulaone is now never')).toBeVisible();
  expect(api.last('POST', '/api/admin/marketing/browser/items/rd2/check')).toEqual({
    removed: true,
  });
  expect(api.state.marketing.checked).toEqual([
    { id: 'rd3', removed: false },
    { id: 'rd1', removed: true },
    { id: 'rd2', removed: true },
  ]);
});

test('every link out opens in a new tab; every cap can be lowered', async ({ page }) => {
  await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const popup = async (link: ReturnType<Page['getByRole']>, href: string) => {
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('target', '_blank');
    const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    await tab.close();
  };
  await popup(
    card(page, 'X first DM to @f1fan').getByRole('link', { name: '@f1fan' }),
    'https://x.com/f1fan',
  );
  await popup(
    card(page, 'Email to Ann Creates').getByRole('link', { name: 'Ann Creates' }),
    'https://www.youtube.com/@anncreates',
  );
  await popup(
    card(page, 'Reddit post to r/formulaone').getByRole('link', { name: 'r/formulaone' }),
    'https://www.reddit.com/r/formulaone',
  );
  await popup(
    section(page, 'Contacts needing an email').getByRole('link', { name: 'Bo Laps' }),
    'https://www.youtube.com/@bolaps',
  );
  await popup(
    section(page, 'Sent (7 days)').getByRole('link', { name: 'Open', exact: true }),
    'https://x.com/LastStint/status/1',
  );
  await popup(
    section(page, 'Needs you')
      .getByRole('article', { name: 'Reddit post to r/F1Game' })
      .getByRole('link', { name: 'Open the prefilled page' }),
    'https://www.reddit.com/r/F1Game/submit?title=Hi',
  );
  const post = section(page, 'Ready to post (browser run)').getByRole('article', {
    name: 'X post to @LastStint (results)',
  });
  await post.getByRole('button', { name: 'Claim' }).click();
  await popup(
    post.getByRole('link', { name: 'Open the page to post' }),
    'https://x.com/compose/post',
  );

  // Caps: each can be lowered, none raised past its default.
  const settings = section(page, 'Settings');
  for (const [name, to] of [
    ['Lower X first DMs', '3'],
    ['Lower Reddit posts', '0'],
  ] as const) {
    await settings.getByLabel(name).fill(to);
    await expect(settings.getByLabel(name)).toHaveValue(to);
  }
  await settings.getByLabel('Lower Reddit posts').fill('9');
  await expect(settings.getByLabel('Lower Reddit posts')).toHaveValue('1');
});

test('a preview that isn’t text (an older Worker’s payload object) shows the draft, no crash', async ({
  page,
}) => {
  await fakeAdmin(page);
  await signIn(page);
  await open(page);
  await expect(card(page, 'Reddit post to r/formulaone')).toContainText('I made a strategy game');
});

test('the run: start (run ID), end with its summary; a stop answer says why', async ({ page }) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const run = section(page, 'Run');
  await run.getByLabel('Run kind').selectOption('evening');
  await run.getByRole('button', { name: 'Start run' }).click();
  await expect(run.getByRole('status').first()).toBeVisible();
  await expect(run.getByLabel('Run', { exact: true })).toContainText('Run run-1 is on');
  expect(api.last('POST', '/api/admin/marketing/browser/runs')).toEqual({ kind: 'evening' });
  await run.getByLabel('Summary (up to 2,000 characters)').fill('Posted 1, queued 3.');
  await run.getByRole('button', { name: 'End run' }).click();
  await expect(run.getByText('Run ended.')).toBeVisible();
  expect(api.state.marketing.runs?.[0]?.summary).toBe('Posted 1, queued 3.');

  api.state.marketing.runStop = 'morning already ran today';
  await run.getByRole('button', { name: 'Start run' }).click();
  await expect(run.getByText('Stop: morning already ran today.')).toBeVisible();
  await expect(run.getByRole('button', { name: 'End run' })).toHaveCount(0);
});

test('add contact: problems first, then saved; the contacts list shows IDs and Covered', async ({
  page,
}) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const add = section(page, 'Add contact');
  await add.getByRole('button', { name: 'Add contact' }).click();
  await expect(
    add.getByText(/Channel URL must be an https:\/\/ link; Name is needed/),
  ).toBeVisible();
  await add.getByLabel('Channel URL (https://…)').fill('https://www.youtube.com/@stratnerd');
  await add.getByLabel('Name (a seeded creator: the exact same name)').fill('Strat Nerd');
  await add.getByLabel('Fit 1-5 (5: makes F1 strategy content regularly)').fill('5');
  await add.getByLabel(/^Email, only if printed/).fill('hi@stratnerd.test');
  await add
    .getByLabel('Recent video titles, exactly, one per line')
    .fill('Why Ferrari lost Monaco\nThe undercut explained');
  await add.getByRole('button', { name: 'Add contact' }).click();
  await expect(add.getByText(/^Added Strat Nerd/)).toBeVisible();
  // Listed now: its channel opens in a new tab.
  const nerd = page.getByRole('link', { name: 'Strat Nerd' }).first();
  await expect(nerd).toHaveAttribute('href', 'https://www.youtube.com/@stratnerd');
  const [nerdTab] = await Promise.all([page.waitForEvent('popup'), nerd.click()]);
  await nerdTab.close();
  expect(api.state.marketing.added?.[0]).toMatchObject({
    url: 'https://www.youtube.com/@stratnerd',
    name: 'Strat Nerd',
    fit_score: 5,
    email: 'hi@stratnerd.test',
    contact_route: 'public-page',
    status: 'ready',
    recent_videos: [{ title: 'Why Ferrari lost Monaco' }, { title: 'The undercut explained' }],
  });

  const contacts = section(page, 'Contacts');
  const bo = contacts.getByRole('group', { name: 'Contact Bo Laps' });
  await expect(bo).toContainText('ID c1');
  await bo.getByRole('button', { name: 'Covered' }).click();
  await expect(bo).toContainText('covered');
  expect(api.last('PATCH', '/api/admin/marketing/contacts/c1')).toEqual({ status: 'covered' });
});

test('subreddits: the registry, never and modmail-first; the owner toggles never', async ({
  page,
}) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const subs = section(page, 'Subreddits');
  await expect(subs.getByText('Never (two removals)')).toBeVisible();
  await expect(subs.getByText('Modmail first')).toBeVisible();
  const asked = nextDialog(page, true);
  await subs.getByRole('button', { name: 'Allow r/f1game' }).click();
  expect(await asked).toContain('Allow r/f1game again?');
  // And back to never (declined here: it asks first).
  const again = nextDialog(page, false);
  await subs.getByRole('button', { name: 'Never r/f1game' }).click();
  expect(await again).toContain('Never post in r/f1game?');
  expect(api.last('PATCH', '/api/admin/marketing/subreddits/f1game')).toEqual({ never: false });
});

test('the run’s own account: only the Marketing tab, no owner buttons', async ({ page }) => {
  await fakeAdmin(page, (s) => {
    s.role = 'run';
  });
  await signIn(page);
  await openTab(page, '/admin');
  const nav = page.getByRole('navigation', { name: 'Admin' });
  await expect(nav.getByRole('link')).toHaveCount(1);
  await expect(nav.getByRole('link', { name: 'Marketing' })).toBeVisible();
  // The address follows: Marketing is all it sees.
  await expect(page).toHaveURL(/\/admin\/marketing$/);
  await expect(page.getByRole('heading', { name: 'Marketing', level: 1 })).toBeVisible();
  const x = card(page, 'X post to @LastStint');
  await expect(x).toBeVisible();
  await expect(x.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(x.getByRole('button', { name: 'Skip' })).toBeVisible();
  await expect(section(page, 'Settings')).toHaveCount(0);
  await expect(
    section(page, 'Subreddits').getByRole('button', { name: /^(Allow|Never) r\// }),
  ).toHaveCount(0);
  await expect(section(page, 'Run').getByRole('button', { name: 'Start run' })).toBeVisible();
});

test('the rest of the forms and lists: contact filter and fields, a link post ratio, subreddit links and never', async ({
  page,
}) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const popup = async (link: ReturnType<Page['getByRole']>, href: string) => {
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('target', '_blank');
    const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    await tab.close();
  };

  // The contacts list: filtered by status, and a contact's channel opens.
  const contacts = section(page, 'Contacts');
  const status = contacts.getByLabel('Contact status');
  await status.selectOption('ready');
  await expect(contacts.getByRole('group', { name: 'Contact Has Email' })).toBeVisible();
  await expect(contacts.getByRole('group', { name: 'Contact Bo Laps' })).toHaveCount(0);
  await status.selectOption('all');
  await expect(contacts.getByRole('group', { name: 'Contact Bo Laps' })).toBeVisible();
  await popup(contacts.getByRole('link', { name: 'Has Email' }), 'https://www.youtube.com/@has');

  // Add contact: the optional fields are sent too.
  const add = section(page, 'Add contact');
  await add.getByLabel('Channel URL (https://…)').fill('https://www.youtube.com/@pitwallpod');
  await add.getByLabel('Name (a seeded creator: the exact same name)').fill('Pit Wall Pod');
  await add.getByLabel('Subscribers (optional)').fill('12000');
  await add.getByLabel('Fit 1-5 (5: makes F1 strategy content regularly)').fill('4');
  await add.getByLabel('Focus (one line, optional)').fill('Race strategy breakdowns');
  await add.getByLabel('Hook: what you’d reference (optional)').fill('Their Monaco undercut video');
  await add.getByLabel('Recent video titles, exactly, one per line').fill('Monaco, explained');
  await add.getByLabel('Notes (optional)').fill('Found through search.');
  await add.getByRole('button', { name: 'Add contact' }).click();
  await expect(add.getByText(/^Added Pit Wall Pod/)).toBeVisible();
  // The new contact is listed: its channel opens, and its email can be filled in.
  await popup(
    page.getByRole('link', { name: 'Pit Wall Pod' }).first(),
    'https://www.youtube.com/@pitwallpod',
  );
  await page.getByRole('textbox', { name: 'Email for Pit Wall Pod' }).fill('pod@pitwall.test');
  expect(api.state.marketing.added?.at(-1)).toMatchObject({
    name: 'Pit Wall Pod',
    focus: 'Race strategy breakdowns',
    hook: 'Their Monaco undercut video',
    notes: 'Found through search.',
  });

  // A Reddit comment with a link takes its own-content ratio.
  const form = page.getByRole('form', { name: 'New draft' });
  await form.getByLabel('Draft platform').selectOption('reddit');
  await form.getByLabel('Draft kind').selectOption('reddit_comment');
  const ratio = form.getByLabel('Own-content ratio (0 to 1, needed with a link)');
  await ratio.fill('0.1');
  await expect(ratio).toHaveValue('0.1');

  // Subreddits: each name opens its rules; Never asks first (declined here, so nothing changes).
  const subs = section(page, 'Subreddits');
  await popup(
    subs.getByRole('link', { name: 'r/formula1' }),
    'https://www.reddit.com/r/formula1/about/rules',
  );
  await popup(
    subs.getByRole('link', { name: 'r/f1game' }),
    'https://www.reddit.com/r/f1game/about/rules',
  );
  for (const name of ['formula1', 'formulaone']) {
    const asked = nextDialog(page, false);
    await subs.getByRole('button', { name: `Never r/${name}` }).click();
    expect(await asked).toContain(`Never post in r/${name}?`);
  }
  expect(api.calls('PATCH', '/api/admin/marketing/subreddits/formula1')).toHaveLength(0);
});
