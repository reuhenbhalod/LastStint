import { describe, expect, it } from 'vitest';
import pools from '../../../../data/pools.json';
import { GROUPS, TABS, adminTab } from './AdminPage.js';
import {
  ACTION_LABELS,
  type Pools,
  type VersusMatch,
  carName,
  checkText,
  eraStatusText,
  fitText,
  logSummary,
  matchResult,
  pct,
  phaseText,
  poolsOf,
  releaseBlock,
  releaseMovesLater,
  runsQuery,
  trackName,
  triggerText,
  utcInput,
  utcText,
} from './v2.js';

describe('admin tabs', () => {
  it('lists the eleven tabs in four groups (T5, and Growth for marketing)', () => {
    expect(TABS.map((t) => `${t.group}: ${t.label}`)).toEqual([
      'Players: Overview',
      'Players: Players',
      'Players: Runs',
      'Players: Versus',
      'Players: Stats',
      'Content: Today',
      'Content: Schedule',
      'Content: Eras',
      'Growth: Marketing',
      'Support: Tickets',
      'Support: Log',
    ]);
    expect(GROUPS).toEqual(['Players', 'Content', 'Growth', 'Support']);
    expect(TABS.find((t) => t.id === 'marketing')?.href).toBe('/admin/marketing');
    expect(TABS.find((t) => t.id === 'overview')?.href).toBe('/admin');
    expect(TABS.find((t) => t.id === 'today')?.href).toBe('/admin/today');
  });

  it('routes /admin to the Overview and /admin/<tab> to its tab', () => {
    expect(adminTab('/admin')).toBe('overview');
    expect(adminTab('/admin/')).toBe('overview');
    expect(adminTab('/admin/overview')).toBe('overview');
    expect(adminTab('/admin/overview/')).toBe('overview');
    expect(adminTab('/admin/nope')).toBe('overview');
    expect(adminTab('/admin/today')).toBe('today');
    expect(adminTab('/admin/today/')).toBe('today');
    expect(adminTab('/admin/log/')).toBe('log');
    expect(adminTab('/admin/marketing')).toBe('marketing');
    for (const t of TABS) expect(adminTab(t.href)).toBe(t.id);
    // The old URLs keep their pages.
    expect(adminTab('/admin/stats')).toBe('stats');
    expect(adminTab('/admin/schedule')).toBe('schedule');
  });
});

describe('Eras release', () => {
  it('reads the release state', () => {
    expect(eraStatusText({ status: 'coming-soon', releasedAt: null })).toBe('Coming soon');
    expect(eraStatusText({ status: 'released', releasedAt: '2026-01-01T00:00:00.000Z' })).toBe(
      'Released',
    );
    expect(eraStatusText({ status: 'scheduled', releasedAt: '2027-03-12T00:00:00.000Z' })).toBe(
      'Releases on 12 Mar 2027',
    );
  });

  it('blocks a release under ten published races', () => {
    expect(releaseBlock({ published: 9 }, 10)).toBe('Needs 10 published races to release (9 now).');
    expect(releaseBlock({ published: 10 }, 10)).toBeNull();
  });
});

describe('Runs', () => {
  it('builds the search query', () => {
    expect(runsQuery({ date: '2026-11-11', player: '', mode: '' })).toBe('?date=2026-11-11');
    expect(runsQuery({ date: '', player: ' ann ', mode: 'eras' })).toBe(
      '?date=&player=ann&mode=eras',
    );
  });

  it('reads a run’s check', () => {
    expect(checkText({ verified: false, corrected: false })).toBe('Not checked yet');
    expect(checkText({ verified: true, corrected: false })).toBe('Verified');
    expect(checkText({ verified: true, corrected: true })).toBe('Corrected');
  });
});

describe('Versus', () => {
  const match = (m: Partial<VersusMatch>): VersusMatch => ({
    id: 1,
    code: 'ABCD',
    track: 'bahrain',
    players: ['Alex', 'Sam'],
    cars: [],
    winner: 0,
    gap: 1.42,
    forfeit: null,
    battles: 2,
    startedAt: '',
    finishedAt: '',
    ...m,
  });

  it('shows tracks, cars and phases by name, not id', () => {
    expect(trackName('monza')).toBe('Monza');
    expect(trackName('nowhere')).toBe('nowhere');
    expect(carName('bullet')).toBe('Bullet');
    expect(phaseText('race')).toBe('Racing');
    expect(phaseText('pick')).toBe('Picking cars');
  });

  it('says who won and how', () => {
    expect(matchResult(match({}))).toBe('Alex won by 1.4 s');
    expect(matchResult(match({ winner: 1, forfeit: 0, gap: null }))).toBe('Sam won (Alex left)');
    expect(matchResult(match({ winner: null }))).toBe('No result');
  });
});

describe('Log', () => {
  it('sums up each change in a line', () => {
    expect(
      logSummary({ action: 'publish', detail: { raceId: 'monaco-1988', published: true } }),
    ).toBe('monaco-1988 published');
    expect(logSummary({ action: 'release', detail: { eraId: 2, to: null } })).toBe(
      'Era 2 back to Coming soon',
    );
    expect(logSummary({ action: 'reverify', detail: { date: '2026-11-11', marked: 4 } })).toBe(
      '4 marked for the nightly check (day 2026-11-11)',
    );
    expect(
      logSummary({ action: 'reverify', detail: { date: '2026-11-11', mode: 'eras', marked: 2 } }),
    ).toBe('2 marked for the nightly check (eras runs, day 2026-11-11)');
    expect(logSummary({ action: 'hide', detail: { id: 'p1', hidden: true } })).toBe(
      'p1 hidden from leaderboards',
    );
    expect(logSummary({ action: 'announcement', detail: { set: { text: 'Hi' } } })).toBe('Set: Hi');
    expect(logSummary({ action: 'announcement', detail: { cleared: 3 } })).toBe('Cleared');
    expect(logSummary({ action: 'player-name', detail: { id: 'p1', to: '' } })).toBe(
      'p1: name cleared',
    );
  });

  it('the marketing proxy’s changes: a label for the filter, and the method and path', () => {
    expect(ACTION_LABELS.marketing).toBe('Marketing');
    // Every action the Worker lists has a label, so the filter shows none raw.
    expect(Object.keys(ACTION_LABELS)).toContain('ticket-delete');
    expect(
      logSummary({ action: 'marketing', detail: { method: 'POST', path: '/queue/q1/approve' } }),
    ).toBe('POST /queue/q1/approve');
  });
});

describe('race preview', () => {
  it('names the pools a race is in', () => {
    const p = pools as unknown as Pools;
    const daily = p.daily[0] as string;
    expect(poolsOf(daily, p)).toContain('Daily');
    const gauntlet = Object.keys(p.survivor)[0] as string;
    expect(poolsOf(gauntlet, p)).toContain('Gauntlet');
    const [era, ids] = Object.entries(p.eras)[0] as [string, string[]];
    expect(poolsOf(ids[0] as string, p)).toContain(`Era ${era}`);
    expect(poolsOf('nowhere-1950', p)).toEqual([]);
  });

  it('reads the ground fit, and says the tarmac share isn’t in the data yet', () => {
    expect(fitText(null)).toBe('No ground fit yet.');
    expect(fitText({ err: 3.42 })).toBe(
      'median 3.4 m from the real track (tarmac share not in the data yet)',
    );
    expect(pct(0.5)).toBe('50%');
  });

  it('names what set off each moment', () => {
    expect(triggerText('cliff')).toBe('Tyre cliff');
    expect(triggerText('VSC')).toBe('Virtual safety car');
    expect(triggerText('something-new')).toBe('something-new');
  });
});

describe('Eras release dates', () => {
  const now = Date.parse('2026-11-11T12:00:00Z');
  it('knows when a date would take a released era from players', () => {
    expect(releaseMovesLater({ status: 'released' }, '2026-12-01', now)).toBe(true);
    expect(releaseMovesLater({ status: 'released' }, '2026-11-01', now)).toBe(false);
    expect(releaseMovesLater({ status: 'scheduled' }, '2026-12-01', now)).toBe(false);
    expect(releaseMovesLater({ status: 'coming-soon' }, '2026-12-01', now)).toBe(false);
  });
});

describe('announcement times', () => {
  it('reads and shows the end time in UTC, like the rest of the admin page', () => {
    expect(utcText('2026-11-12T06:00:00.000Z')).toBe('2026-11-12 06:00 UTC');
    expect(utcInput('2026-11-12T06:00')).toBe('2026-11-12T06:00:00.000Z');
  });
});
