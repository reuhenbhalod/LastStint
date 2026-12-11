// The admin page's Overview (/admin, docs/admin-tracking-spec.md T5): the daily's health at a
// glance, then who plays (with and without an account), the 30-day trend, the funnel from
// opening the site to the flag, each mode, where visitors come from, and the recent players.
// Numbers come from GET /api/admin/overview (apps/worker/src/adminOverview.ts); days are UTC.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorLine } from './Notice.js';
import { PlayerPanel } from './PlayerPanel.js';
import { Bars, DataTable, Loading, PAGE, PageHeader, Section, StatGrid, Tile } from './kit.js';
import {
  type AdminOverview,
  FILTER_LABELS,
  MODES,
  MODE_NAMES,
  type RecentFilter,
  campaignPlatform,
  countryName,
  dayText,
  deviceName,
  filterRecent,
  getOverview,
  playTime,
  referrerName,
  share,
  shortId,
  sinceText,
  trackingLine,
} from './overview.js';
import { shortDate } from './players.js';
import { errorText } from './tickets.js';
import { btn } from './ui.js';
import { type AdminToday, getToday } from './v2.js';

const WINDOW_LABELS = { 1: 'Today (UTC)', 7: '7 days', 30: '30 days' } as const;
const PAGE_SIZE = 50;
const dash = (n: number | null) => (n === null ? '—' : n);

function Health() {
  const [data, setData] = useState<AdminToday | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getToday().then(setData, (e) => setError(errorText(e)));
  }, []);
  const day = data?.days.today;
  return (
    <Section
      title="The daily"
      right={
        <a href="/admin/today" className={btn}>
          Open Today
        </a>
      }
    >
      <ErrorLine text={error} />
      {!data && !error && <Loading />}
      {data && (
        <StatGrid>
          <Tile
            label="Today’s race"
            small
            value={day ? `#${day.number} ${day.name}` : 'Not scheduled'}
            warn={!day}
          />
          <Tile
            label={`Days queued (warn under ${data.queue.warnUnder})`}
            value={data.queue.days}
            warn={data.queue.low}
          />
          <Tile label="Stale days" value={data.stale.length} warn={data.stale.length > 0} />
          <Tile label="Daily runs today" value={data.runs.total} />
        </StatGrid>
      )}
    </Section>
  );
}

function Players({ o }: { o: AdminOverview }) {
  return (
    <Section title="Players">
      {o.windows.map((w) => (
        <div key={w.days} className="flex flex-col gap-2">
          <h3 className="eyebrow m-0">{WINDOW_LABELS[w.days]}</h3>
          <StatGrid>
            <Tile
              label="Players"
              value={w.players}
              sub={`${w.withAccount} with an account · ${w.anonymous} without`}
            />
            <Tile label="Visitors" value={w.visitors} sub={sinceText(w.from, o.trackingFrom)} />
            <Tile label="New" value={w.newPlayers} />
            <Tile label="Returning" value={w.returning} />
          </StatGrid>
        </div>
      ))}
      <p className="m-0 text-[12px] text-[var(--muted)]">
        A player is one browser. Someone on two devices who hasn’t signed in on both counts twice,
        and an earlier anonymous browser moves to “with an account” once it signs in. Visits and the
        funnel come from the browser, so they’re approximate.
      </p>
    </Section>
  );
}

function Trend({ o }: { o: AdminOverview }) {
  return (
    <Section title="Daily trend (30 days)">
      <Bars
        label={`Players a day, ${dayText(o.trend[0]?.date ?? o.today)} to ${dayText(o.today)}`}
        series={[
          { key: 'account', label: 'With an account', color: 'var(--you)' },
          {
            key: 'anon',
            label: 'Without',
            color: 'color-mix(in srgb, var(--muted) 55%, transparent)',
          },
        ]}
        data={o.trend.map((d) => ({
          label: d.date,
          short: d.date.slice(5),
          values: { account: d.withAccount, anon: d.players - d.withAccount },
        }))}
        table={{
          head: ['Date', 'Players', 'With an account', 'Visitors', 'Starts', 'Finishes'],
          rows: [...o.trend]
            .reverse()
            .map((d) => [
              d.date,
              d.players,
              d.withAccount,
              dash(d.visitors),
              dash(d.starts),
              dash(d.finishes),
            ]),
        }}
      />
      {o.trackingFrom && o.trend[0] && o.trackingFrom > o.trend[0].date && (
        <p className="m-0 text-[12px] text-[var(--muted)]">
          — : not tracked (before {dayText(o.trackingFrom)}).
        </p>
      )}
    </Section>
  );
}

function Funnel({ o }: { o: AdminOverview }) {
  const f = o.funnel;
  return (
    <Section
      title="Funnel (30 days)"
      sub={`Visitors since ${dayText(f.from)}, then those of them who started a race, then those who also reached the flag.`}
    >
      <StatGrid>
        <Tile label="Visitors" value={f.visitors} />
        <Tile
          label="Started a race"
          value={f.starters}
          sub={`${share(f.starters, f.visitors)} of visitors`}
        />
        <Tile
          label="Reached the flag"
          value={f.finishers}
          sub={`${share(f.finishers, f.starters)} of starters`}
        />
      </StatGrid>
      <DataTable
        head={['Mode', 'Started', 'Finished', 'Finish rate']}
        rows={f.modes.map((m) => [
          MODE_NAMES[m.mode],
          m.starters,
          m.finishers,
          share(m.finishers, m.starters),
        ])}
      />
    </Section>
  );
}

function Modes({ o }: { o: AdminOverview }) {
  const dailyUnknown = o.modes.some((m) => m.mode === 'daily' && m.starts30 === null);
  return (
    <Section
      title="Modes"
      right={
        <a href="/admin/stats" className={btn}>
          More per mode on Stats
        </a>
      }
    >
      <DataTable
        head={[
          'Mode',
          'Players today',
          '7 days',
          '30 days',
          'All time',
          'Starts (30 days)',
          'Finishes (30 days)',
        ]}
        rows={o.modes.map((m) => [
          MODE_NAMES[m.mode],
          m.players1,
          m.players7,
          m.players30,
          m.playersAll,
          dash(m.starts30),
          m.matches30 === undefined ? (
            m.finishes30
          ) : (
            <span key="finishes">
              {m.finishes30}
              <span className="block text-[11px] text-[var(--muted)]">
                {m.matches30} {m.matches30 === 1 ? 'match' : 'matches'}
              </span>
            </span>
          ),
        ])}
      />
      <p className="m-0 text-[12px] text-[var(--muted)]">
        Players count anyone who started or finished that mode. Daily finishes are stored runs;
        Gauntlet and Eras plays come from their stored runs and attempts; the rest from the browser.
        {dailyUnknown && o.trackingFrom
          ? ` Daily starts are counted from ${dayText(o.trackingFrom)}.`
          : ''}
      </p>
    </Section>
  );
}

function WhereFrom({ o }: { o: AdminOverview }) {
  return (
    <Section title="Where visitors come from (30 days)">
      <div className="grid gap-4 lg:grid-cols-3">
        {(
          [
            ['Countries', 'Country', o.countries, countryName],
            ['Devices', 'Device', o.devices, deviceName],
            ['Referrers', 'Site', o.referrers, referrerName],
          ] as const
        ).map(([title, head, rows, name]) => (
          <div key={title} className="flex min-w-0 flex-col gap-2">
            <h3 className="eyebrow m-0">{title}</h3>
            <DataTable
              head={[head, 'Visitors']}
              text={[0]}
              rows={rows.map((r) => [name(r.key), r.visitors])}
              empty="No visits yet."
            />
          </div>
        ))}
      </div>
    </Section>
  );
}

function Campaigns({ o }: { o: AdminOverview }) {
  return (
    <Section
      title="Campaigns (30 days)"
      sub="Visitors who opened a marketing link (its ?c= tag), then those of them who started a race, then those who also reached the flag."
    >
      <DataTable
        head={['Code', 'Platform', 'Visitors', 'Started', 'Finished', 'Finish rate']}
        text={[0, 1]}
        empty="No campaign links yet. Links with ?c= show here."
        rows={o.campaigns.map((c) => [
          <span key="code" className="font-mono">
            {c.code}
          </span>,
          campaignPlatform(c.code),
          c.visitors,
          c.starters,
          c.finishers,
          share(c.finishers, c.visitors),
        ])}
      />
    </Section>
  );
}

function Recent({ o, reload }: { o: AdminOverview; reload: () => Promise<void> }) {
  const [filter, setFilter] = useState<RecentFilter>('all');
  const [shown, setShown] = useState(PAGE_SIZE);
  const [open, setOpen] = useState<string | null>(null);
  const list = useMemo(() => filterRecent(o.recent, filter), [o.recent, filter]);
  return (
    <Section
      title="Recent players"
      sub={`The ${o.recent.length} most recently seen, by any play or visit. Anonymous players show their leaderboard name and the start of their ID. Calls are decisions made in races; Time is an estimate from their activity (both fuller from Dec 11, 2026).`}
      right={
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(FILTER_LABELS) as RecentFilter[]).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              className={`${btn} ${filter === f ? '!border-[var(--you)] bg-[color-mix(in_srgb,var(--you)_14%,transparent)]' : ''}`}
              onClick={() => {
                setFilter(f);
                setShown(PAGE_SIZE);
              }}
            >
              {FILTER_LABELS[f]}
            </button>
          ))}
        </div>
      }
    >
      {open && (
        <PlayerPanel key={open} id={open} onChanged={reload} onClose={() => setOpen(null)} />
      )}
      <DataTable
        head={[
          'Player',
          'First seen',
          'Last seen',
          ...MODES.map((m) => MODE_NAMES[m]),
          'Calls',
          'Time',
          'Country',
          'Device',
        ]}
        text={[0, 11, 12]}
        empty={filter === 'all' ? 'Nobody yet.' : 'Nobody in this group yet.'}
        rows={list.slice(0, shown).map((p) => [
          <div key="who" className="flex min-w-[11rem] flex-col items-start gap-0.5">
            {p.account ? (
              <button
                type="button"
                aria-label={`Open ${p.name || 'this account'}`}
                className="text-left font-semibold underline-offset-2 hover:underline"
                onClick={() => setOpen(p.key)}
              >
                {p.name || <span className="text-[var(--muted)]">No name</span>}
              </button>
            ) : (
              <span className="font-semibold">{p.alias}</span>
            )}
            <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--muted)]">
              {p.account ? (
                <span className="rounded-full bg-[color-mix(in_srgb,var(--you)_16%,transparent)] px-1.5 py-px font-bold text-[var(--you)]">
                  Account
                </span>
              ) : (
                <>
                  <span className="rounded-full bg-[var(--card-2)] px-1.5 py-px font-bold">
                    Anonymous
                  </span>
                  <span className="font-mono">{shortId(p.key)}</span>
                </>
              )}
              {p.hidden && <span className="font-bold text-[var(--flag)]">Hidden</span>}
            </span>
          </div>,
          <span key="first" className="whitespace-nowrap">
            {shortDate(p.firstSeen)}
          </span>,
          <span key="last" className="whitespace-nowrap">
            {shortDate(p.lastSeen)}
          </span>,
          ...MODES.map((m) => p.plays[m] || <span className="text-[var(--muted)]">0</span>),
          p.calls || <span className="text-[var(--muted)]">0</span>,
          <span
            key="time"
            className={`whitespace-nowrap ${p.minutes ? '' : 'text-[var(--muted)]'}`}
            title="Estimated: time between this player's pings, counting gaps up to 30 minutes"
          >
            {playTime(p.minutes ?? 0)}
          </span>,
          p.country ? countryName(p.country) : '—',
          p.device ? deviceName(p.device) : '—',
        ])}
      />
      {list.length > shown && (
        <div className="flex items-center gap-3">
          <button type="button" className={btn} onClick={() => setShown(shown + PAGE_SIZE)}>
            Show more
          </button>
          <span className="text-[13px] text-[var(--muted)]">
            {shown} of {list.length} shown
          </span>
        </div>
      )}
    </Section>
  );
}

export function OverviewPage() {
  const [o, setO] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setO(await getOverview());
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className={PAGE}>
      <PageHeader
        title="Overview"
        sub={o ? trackingLine(o.trackingFrom) : 'UTC days.'}
        right={
          <button type="button" className={btn} onClick={load}>
            Refresh
          </button>
        }
      />
      <Health />
      <ErrorLine text={error} />
      {!o && !error && <Loading />}
      {o && (
        <>
          <Players o={o} />
          <Trend o={o} />
          <div className="grid items-start gap-5 xl:grid-cols-2">
            <Funnel o={o} />
            <Modes o={o} />
          </div>
          <WhereFrom o={o} />
          <Campaigns o={o} />
          <Recent o={o} reload={load} />
        </>
      )}
    </div>
  );
}
