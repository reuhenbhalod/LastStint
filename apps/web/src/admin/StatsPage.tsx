// The admin page's Stats tab (/admin/stats, docs/admin-v2-spec.md A4): the daily, the Gauntlet,
// Eras, Versus and accounts, from data already stored (apps/worker/src/adminStats.ts). Days are
// UTC dates.

import { useCallback, useEffect, useState } from 'react';
import { ErrorLine } from './Notice.js';
import { Loading, PAGE, PageHeader, Section, StatGrid, DataTable as Table, Tile } from './kit.js';
import { errorText } from './tickets.js';
import { btn } from './ui.js';
import { type AdminStats, getStats, pct } from './v2.js';

export function StatsPage() {
  const [s, setS] = useState<AdminStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setS(await getStats());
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
        title="Stats"
        sub={
          s
            ? `${s.from} to ${s.to} (UTC), from stored runs only. The Overview has players, visits and the funnel.`
            : undefined
        }
        right={
          <button type="button" className={btn} onClick={load}>
            Refresh
          </button>
        }
      />
      <ErrorLine text={error} />
      {!s && !error && <Loading />}
      {s && (
        <>
          <Section title="Daily">
            <Table
              head={['Date', 'Players', 'Finished', 'Mean score']}
              rows={[...s.daily.days]
                .reverse()
                .map((d) => [d.date, d.players, pct(d.finished), d.meanScore])}
            />
            <h3 className="m-0 text-[14px] font-semibold">
              Most-missed calls (orange or red, last 7 days)
            </h3>
            <Table
              head={['Date', 'Race', 'Lap', 'Call', 'Runs', 'Share']}
              text={[1, 3]}
              rows={s.daily.missed.map((m) => [
                m.date,
                m.raceName,
                m.lap ?? '—',
                m.option,
                m.runs,
                pct(m.share),
              ])}
            />
          </Section>

          <Section title="Gauntlet">
            <StatGrid>
              <Tile label="Runs started" value={s.gauntlet.started} />
              <Tile label="Started in 30 days" value={s.gauntlet.startedRecent} />
              <Tile
                label="Best run"
                value={
                  s.gauntlet.best
                    ? `${s.gauntlet.best.rounds} rounds, ${s.gauntlet.best.name}`
                    : 'None yet'
                }
              />
            </StatGrid>
            <Table
              head={['Rounds survived', 'Runs']}
              rows={s.gauntlet.rounds.map((r) => [r.rounds, r.runs])}
            />
          </Section>

          <Section
            title="Eras"
            sub={`${s.eras.playersWithStar} players have at least one normal star. Stars count normal runs only (Legend stars aren’t counted); attempts include Legend attempts.`}
          >
            <Table
              head={['Era', 'Attempts', 'Normal stars', 'Players with a normal star']}
              rows={s.eras.eras.map((e) => [`${e.id}: ${e.name}`, e.attempts, e.stars, e.players])}
            />
          </Section>

          <Section title="Versus" sub={`${s.versus.total} matches stored.`}>
            <Table
              head={['Date', 'Matches']}
              rows={[...s.versus.days].reverse().map((d) => [d.date, d.matches])}
            />
          </Section>

          <Section title="Accounts">
            <StatGrid>
              <Tile label="Accounts" value={s.accounts.total} />
              <Tile label="Daily players in 30 days" value={s.accounts.recentPlayers} />
              <Tile label="Of them signed in" value={pct(s.accounts.signedInShare)} />
            </StatGrid>
            <Table
              head={['Date', 'Sign-ups']}
              rows={[...s.accounts.days].reverse().map((d) => [d.date, d.signups])}
            />
          </Section>
        </>
      )}
    </div>
  );
}
