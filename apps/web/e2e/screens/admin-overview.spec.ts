// The admin Overview (/admin, docs/admin-tracking-spec.md T5): the tracking line, the daily's
// health card and Open Today, the players tiles per window, the trend and its table, the funnel,
// the modes and the Stats link, where visitors come from, the recent players (every filter, Show
// more, an account opened and closed), Refresh, the health call failing, and every admin page at
// phone width without a sideways scroll. The API is the fake one (adminApi.ts overviewFixture).
import type { Page } from '@playwright/test';
import { expect, test } from '../coverage.js';
import { fakeAdmin, openTab, signIn } from './adminApi.js';

/** A Section card by its h2. */
const section = (page: Page, title: string) =>
  page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) });

/** A tile's value inside `scope`. */
const tile = (scope: ReturnType<Page['locator']>, page: Page, label: string) =>
  scope.locator('dl > div', { has: page.getByText(label, { exact: true }) }).locator('dd');

/** The players row for a window ("Today (UTC)", "7 days", "30 days"). */
const windowRow = (page: Page, name: string) =>
  page.getByRole('heading', { name, exact: true }).locator('xpath=..');

const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('the Overview: tracking line, health, players, trend, funnel, modes and where from', async ({
  page,
}) => {
  const api = await fakeAdmin(page);
  await signIn(page);
  await openTab(page, '/admin');
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  await expect(
    page.getByText(
      'UTC days. Visits and the funnel are counted from 5 Nov 2026; plays before then come from stored runs.',
    ),
  ).toBeVisible();

  // The daily's health, from /api/admin/today.
  const daily = section(page, 'The daily');
  await expect(tile(daily, page, 'Today’s race')).toHaveText(
    '#40 Abu Dhabi 2021: Hamilton vs Verstappen',
  );
  await expect(tile(daily, page, 'Days queued (warn under 7)')).toHaveText('3');
  await expect(tile(daily, page, 'Stale days')).toHaveText('2');

  // Players per window, with and without an account.
  const today = windowRow(page, 'Today (UTC)');
  await expect(tile(today, page, 'Players')).toHaveText('14');
  await expect(today.getByText('4 with an account · 10 without')).toBeVisible();
  await expect(tile(today, page, 'Visitors')).toHaveText('21');
  await expect(tile(today, page, 'New')).toHaveText('6');
  await expect(tile(today, page, 'Returning')).toHaveText('8');
  const week = windowRow(page, '7 days');
  await expect(tile(week, page, 'Players')).toHaveText('48');
  await expect(week.getByText('9 with an account · 39 without')).toBeVisible();
  const month = windowRow(page, '30 days');
  await expect(tile(month, page, 'Players')).toHaveText('95');
  // Tracking began inside the 30 days.
  await expect(month.getByText('since 5 Nov 2026')).toBeVisible();
  await expect(week.getByText('since 5 Nov 2026')).toHaveCount(0);
  await expect(page.getByText('A player is one browser.', { exact: false })).toBeVisible();

  // The trend, and its numbers as a table.
  const trend = section(page, 'Daily trend (30 days)');
  await expect(trend.getByRole('img', { name: /Players a day/ })).toBeVisible();
  const table = trend.locator('details table');
  await expect(table).toBeHidden();
  await trend.locator('summary', { hasText: 'Show as a table' }).click();
  await expect(table.locator('tbody tr')).toHaveCount(30);
  await expect(table.locator('tbody tr').first()).toHaveText(/^2026-11-11/);
  // Before tracking: not tracked.
  await expect(table.locator('tbody tr').last().locator('td').nth(3)).toHaveText('—');

  // The funnel.
  const funnel = section(page, 'Funnel (30 days)');
  await expect(tile(funnel, page, 'Visitors')).toHaveText('70');
  await expect(tile(funnel, page, 'Started a race')).toHaveText('49');
  await expect(funnel.getByText('70% of visitors')).toBeVisible();
  await expect(tile(funnel, page, 'Reached the flag')).toHaveText('35');
  await expect(funnel.getByText('71% of starters')).toBeVisible();
  await expect(funnel.locator('tbody tr').first()).toHaveText(/Daily\s*40\s*32\s*80%/);
  await expect(funnel.locator('tbody tr', { hasText: 'Versus' })).toContainText('—');

  // The modes.
  const modes = section(page, 'Modes');
  await expect(modes.locator('tbody tr').first()).toHaveText(
    /Daily\s*12\s*40\s*80\s*120\s*—\s*210/,
  );
  await expect(
    modes.getByText('Daily starts are counted from 5 Nov 2026.', { exact: false }),
  ).toBeVisible();
  await expect(modes.locator('tbody tr', { hasText: 'Versus' })).toContainText('0 matches');

  // Where visitors come from.
  const where = section(page, 'Where visitors come from (30 days)');
  await expect(where.getByText('United Kingdom (GB)')).toBeVisible();
  await expect(where.getByText('Unknown', { exact: true })).toBeVisible();
  await expect(where.getByText('Phone', { exact: true })).toBeVisible();
  await expect(where.getByText('Direct or unknown')).toBeVisible();
  await expect(where.getByText('instagram.com')).toBeVisible();

  // Campaigns: a cohort per ?c= code, its platform from the prefix, the finish rate of visitors.
  const campaigns = section(page, 'Campaigns (30 days)');
  const crow = campaigns.locator('tbody tr');
  await expect(crow).toHaveCount(3);
  await expect(crow.nth(0)).toHaveText(/x-daily-34\s*X\s*12\s*9\s*6\s*50%/);
  await expect(crow.nth(1)).toHaveText(/rd-formulaone-1204\s*Reddit\s*8\s*4\s*2\s*25%/);
  await expect(crow.nth(2)).toHaveText(/em-missedapex\s*Email\s*3\s*0\s*0\s*0%/);

  // Refresh reads the server again.
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(() => api.calls('GET', '/api/admin/overview')).toHaveLength(2);

  // The Stats link.
  await modes.getByRole('link', { name: 'More per mode on Stats' }).click();
  await expect(page).toHaveURL(/\/admin\/stats$/);
  await expect(page.getByRole('heading', { name: 'Stats', level: 1 })).toBeVisible();
});

test('the recent players: filters, Show more, an account opened and closed', async ({ page }) => {
  await fakeAdmin(page);
  await signIn(page);
  await openTab(page, '/admin');
  const recent = section(page, 'Recent players');
  const rows = recent.locator('tbody tr');
  await expect(rows).toHaveCount(50);
  // An account by name, an anonymous player by alias and short ID.
  await expect(rows.first()).toContainText('Fast Ann');
  await expect(rows.first()).toContainText('Account');
  await expect(rows.nth(1)).toContainText('Late Apex');
  await expect(rows.nth(1)).toContainText('Anonymous');
  await expect(rows.nth(1)).toContainText('7f3a9c21');
  await expect(rows.nth(1)).not.toContainText('7f3a9c21-1111');
  await expect(rows.nth(2)).toContainText('Hidden');

  await recent.getByRole('button', { name: 'Show more' }).click();
  await expect(rows).toHaveCount(62);
  await expect(recent.getByRole('button', { name: 'Show more' })).toHaveCount(0);

  const filter = (name: string) => recent.getByRole('button', { name, exact: true });
  await filter('With an account').click();
  await expect(filter('With an account')).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(2);
  await filter('Anonymous').click();
  await expect(filter('Anonymous')).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(50);
  await expect(rows.first()).toContainText('Late Apex');
  await filter('All').click();
  await expect(filter('All')).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(50);

  // An account opens its page; Close shuts it. Anonymous rows have no button.
  await expect(rows.nth(1).getByRole('button')).toHaveCount(0);
  await recent.getByRole('button', { name: 'Open Fast Ann' }).click();
  const panel = page.getByRole('region', { name: 'Player' });
  await expect(panel.getByRole('heading', { name: 'Fast Ann' })).toBeVisible();
  // The same player page as the Players tab: rename, clear, hide work from here too.
  await panel.getByRole('textbox', { name: 'Display name' }).fill('Quick Ann');
  await panel.getByRole('button', { name: 'Save name' }).click();
  await expect(panel.getByText('Display name set to Quick Ann.')).toBeVisible();
  await panel.getByRole('button', { name: 'Clear name' }).click();
  await expect(panel.getByText('Display name cleared.')).toBeVisible();
  await panel.getByRole('button', { name: 'Hide from leaderboards' }).click();
  await expect(
    panel.getByText('Hidden from every leaderboard. They can still play.'),
  ).toBeVisible();
  await panel.getByRole('button', { name: 'Show on leaderboards' }).click();
  await expect(panel.getByText('Shown on the leaderboards again.')).toBeVisible();
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(panel).toHaveCount(0);
});

test('Open Today goes to the Today tab', async ({ page }) => {
  await fakeAdmin(page);
  await signIn(page);
  await openTab(page, '/admin');
  await section(page, 'The daily').getByRole('link', { name: 'Open Today' }).click();
  await expect(page).toHaveURL(/\/admin\/today$/);
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
});

test('the health call failing shows its error, and the rest still loads', async ({ page }) => {
  const api = await fakeAdmin(page);
  api.fail('GET', '/api/admin/today', { status: 500, error: 'db-error' });
  await signIn(page);
  await openTab(page, '/admin');
  await expect(
    section(page, 'The daily').getByText('The server said db-error (500).'),
  ).toBeVisible();
  await expect(tile(windowRow(page, 'Today (UTC)'), page, 'Players')).toHaveText('14');
});

test('no tracking yet: the line says so, and empty lists say so', async ({ page }) => {
  await fakeAdmin(page, (s) => {
    s.overview.trackingFrom = null;
    s.overview.countries = [];
    s.overview.recent = [];
    s.overview.campaigns = [];
  });
  await signIn(page);
  await openTab(page, '/admin');
  await expect(
    page.getByText('Visits and the funnel start with the first visit after this update', {
      exact: false,
    }),
  ).toBeVisible();
  await expect(section(page, 'Recent players').getByText('Nobody yet.')).toBeVisible();
  await expect(page.getByText('No visits yet.')).toBeVisible();
  await expect(
    section(page, 'Campaigns (30 days)').getByText(
      'No campaign links yet. Links with ?c= show here.',
    ),
  ).toBeVisible();
});

test('the overview failing to load says so', async ({ page }) => {
  const api = await fakeAdmin(page);
  api.fail('GET', '/api/admin/overview', { status: 500, error: 'db-error' });
  await signIn(page);
  await openTab(page, '/admin');
  await expect(page.getByText('The server said db-error (500).')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recent players' })).toHaveCount(0);
});

test('every admin page fits the width without a sideways scroll', async ({ page }) => {
  await fakeAdmin(page);
  await signIn(page);
  for (const href of [
    '/admin',
    '/admin/players',
    '/admin/runs',
    '/admin/stats',
    '/admin/today',
    '/admin/schedule',
    '/admin/eras',
    '/admin/marketing',
    '/admin/tickets',
    '/admin/log',
  ]) {
    await openTab(page, href);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await noSideScroll(page), href).toBeLessThanOrEqual(0);
  }
});
