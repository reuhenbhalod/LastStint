// The admin Marketing tab (/admin/marketing, laststint-marketing docs/spec.md §11.8, §14) against
// the fake admin API (adminApi.ts marketingFixture): the queue renders, approve → sent, edit →
// approve edited (and a refused edit), skip, never this target, the kill switch both ways, the
// needs-you items (copy, mark sent), the settings, a contact's email, the marketing Worker not
// connected, and phone width without a sideways scroll.
import type { Page } from '@playwright/test';
import { expect, test } from '../coverage.js';
import { fakeAdmin, nextDialog, openTab, signIn } from './adminApi.js';

const section = (page: Page, title: string) =>
  page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) });
const card = (page: Page, name: string) => page.getByRole('article', { name });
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

test('approve sends; a capped one says blocked; the log records it', async ({ page }) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await open(page);
  const post = card(page, 'X post to @LastStint');
  await post.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(post.getByRole('status')).toContainText('Sent');
  await expect(post.getByRole('link', { name: 'Open what was sent' })).toHaveAttribute(
    'href',
    'https://x.com/LastStint/status/99',
  );
  expect(api.last('POST', '/api/admin/marketing/queue/q-x/approve')).toEqual({});

  const dm = card(page, 'X first DM to @f1fan');
  await dm.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(dm.getByRole('status')).toHaveText('Blocked: cap-reached');
  expect(api.state.log.entries[0]?.action).toBe('marketing');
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
  await expect(reddit.getByRole('status')).toHaveText('Sent (dry run: nothing posted)');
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
  await expect(sent.locator('tbody tr')).toHaveCount(1);
  await expect(sent.getByText('likes 4 · replies 1')).toBeVisible();
  await expect(sent.getByRole('link', { name: 'Open' })).toBeVisible();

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
