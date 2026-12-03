// The admin page's Schedule tab (/admin/schedule): run the daily schedule (see it, set a day's
// race, schedule the next days, re-pin stale days, clear your own run to replay a day), and
// play any race (practice, with any seed) with a preview (RacePreview.tsx). On localhost the race
// list works without the admin API (signed out: the race list only).

import type { RaceModel } from '@laststint/sim';
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../api.js';
import { goalOf } from '../game/goal.js';
import { ErrorLine, NoteLine } from './Notice.js';
import { RacePreview } from './RacePreview.js';
import { Loading, PAGE, PageHeader, Section } from './kit.js';
import { adminCall } from './session.js';
import { btn, primary } from './ui.js';

const RACE_FILES = import.meta.glob<{ default: RaceModel }>('../../../../data/races/*.json');

interface RaceCard {
  id: string;
  name: string;
  user: string;
  team: string;
  rival: string;
  goal: string;
  defend: boolean;
  calls: number;
  seed: number;
  laps: string;
  model: RaceModel;
}

interface Day {
  date: string;
  number: number;
  raceId: string;
  name: string;
  runs: number;
  current: boolean;
}

/** What to tell the admin about a failed admin call. */
export function adminErrorText(e: unknown): string {
  return e instanceof ApiError
    ? e.code === 'not-admin'
      ? 'This account isn’t an admin. Add its email to ADMIN_EMAILS in apps/worker/wrangler.jsonc.'
      : e.status === 0
        ? 'Couldn’t reach the server. Check your connection.'
        : e.status === 404
          ? 'The admin API isn’t on this server yet (it goes live with the next deploy).'
          : `The server said ${e.code} (${e.status}).`
    : String((e as Error)?.message ?? e);
}

/** The playable race files. */
function useRaces(): RaceCard[] | null {
  const [races, setRaces] = useState<RaceCard[] | null>(null);
  useEffect(() => {
    // One file failing to load (a race file removed while the dev server ran) skips that race.
    Promise.allSettled(Object.values(RACE_FILES).map((load) => load())).then((mods) =>
      setRaces(
        mods
          .flatMap((m) => (m.status === 'fulfilled' ? [m.value.default] : []))
          .filter((m) => m.decisionMoments.length > 0)
          .map((m) => {
            const goal = goalOf(m);
            return {
              id: m.race.id,
              name: m.race.name ?? m.race.id,
              user: m.userSide,
              team: m.drivers.find((d) => d.code === m.userSide)?.team ?? '',
              rival: m.rival,
              goal: goal.short,
              defend: goal.kind === 'defend',
              calls: m.decisionMoments.length,
              seed: m.race.seed,
              laps: `${m.race.laps - m.race.takeoverLap} laps`,
              model: m,
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name)),
      ),
    );
  }, []);
  return races;
}

function PlayAnyRace({ races }: { races: RaceCard[] | null }) {
  const [seeds, setSeeds] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<string | null>(null);
  const previewed = races?.find((r) => r.id === preview)?.model;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="m-0 text-[16px] font-semibold leading-tight">Play any race</h2>
        <span className="text-[13px] text-[var(--muted)]">
          Practice runs: graded on this device, never submitted
        </span>
      </div>
      {!races ? (
        <Loading text="Loading races…" />
      ) : (
        <div
          className={`grid items-start gap-4 ${previewed ? 'lg:grid-cols-[minmax(0,1fr)_380px]' : ''}`}
        >
          <div className={`grid gap-3 sm:grid-cols-2 ${previewed ? '' : 'lg:grid-cols-3'}`}>
            {races.map((r) => (
              <article key={r.id} className="card flex flex-col gap-2 !p-4">
                <div className="flex items-start justify-between gap-2">
                  <span className="disp text-[16px] leading-tight">{r.name}</span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${r.defend ? 'bg-[color-mix(in_srgb,var(--rival)_18%,transparent)] text-[var(--rival)]' : 'bg-[color-mix(in_srgb,var(--you)_18%,transparent)] text-[var(--you)]'}`}
                  >
                    {r.defend ? 'Defend' : 'Beat'}
                  </span>
                </div>
                <span className="text-[13px] text-[var(--muted)]">
                  {r.user} ({r.team}) · {r.goal} · {r.calls} calls · {r.laps}
                </span>
                <div className="mt-auto flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-[12px] text-[var(--muted)]">
                    Seed
                    <input
                      value={seeds[r.id] ?? String(r.seed)}
                      onChange={(e) => setSeeds({ ...seeds, [r.id]: e.target.value })}
                      inputMode="numeric"
                      className="w-24 rounded-md border border-[var(--rule)] bg-[var(--card-2)] px-2 py-1 text-[13px] text-[var(--ink)]"
                    />
                  </label>
                  <button
                    type="button"
                    className={`${btn} ml-auto`}
                    aria-pressed={preview === r.id}
                    onClick={() => setPreview(preview === r.id ? null : r.id)}
                  >
                    Preview
                  </button>
                  <a
                    className={primary}
                    href={`/?race=${r.id}&seed=${encodeURIComponent(seeds[r.id] ?? String(r.seed))}`}
                  >
                    Play
                  </a>
                </div>
              </article>
            ))}
          </div>
          {previewed && (
            <>
              {/* Below lg the preview is a sheet over the list, so it opens where the Preview
                  button was tapped; from lg it sits beside the list, no taller than the window,
                  and scrolls on its own. */}
              <button
                type="button"
                aria-label="Close the preview"
                className="fixed inset-0 z-30 bg-black/60 lg:hidden"
                onClick={() => setPreview(null)}
              />
              <div className="fixed inset-x-0 bottom-0 z-40 max-h-[85vh] overflow-y-auto p-3 lg:sticky lg:inset-x-auto lg:top-4 lg:bottom-auto lg:z-auto lg:max-h-[calc(100vh-2rem)] lg:p-0">
                <RacePreview model={previewed} onClose={() => setPreview(null)} />
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export function SchedulePage({ signedIn }: { signedIn: boolean }) {
  const races = useRaces();
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState<Day[] | null>(null);
  const [today, setToday] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [count, setCount] = useState('14');
  const [pick, setPick] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await adminCall<{ today: string; days: Day[] }>('/api/admin/schedule');
      setToday(r.today);
      setDays(r.days);
    } catch (e) {
      setError(adminErrorText(e));
    }
  }, []);
  useEffect(() => {
    if (signedIn) load();
  }, [signedIn, load]);

  const act = async (f: () => Promise<string>) => {
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      setNote(await f());
      await load();
    } catch (e) {
      setError(adminErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  const nameOf = (id: string) => races?.find((r) => r.id === id)?.name ?? id;

  // Signed out on localhost: only the race list.
  if (!signedIn) return <PlayAnyRace races={races} />;

  return (
    <div className={PAGE}>
      <PageHeader
        title="Daily schedule"
        sub="Admins are the emails in ADMIN_EMAILS (apps/worker/wrangler.jsonc). A day with runs can’t change race; past days are read-only."
      />
      <ErrorLine text={error} />
      <NoteLine text={note} />
      <Section
        title="Days"
        right={
          <>
            <label className="flex items-center gap-1.5 text-[13px] text-[var(--muted)]">
              Next
              <input
                aria-label="Days to schedule"
                value={count}
                onChange={(e) => setCount(e.target.value)}
                inputMode="numeric"
                className="w-14 rounded-md border border-[var(--rule)] bg-[var(--card-2)] px-2 py-1 text-[16px] text-[var(--ink)] sm:text-[13px]"
              />
              days
            </label>
            <select
              aria-label="Races to schedule"
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              className="max-w-full rounded-md border border-[var(--rule)] bg-[var(--card-2)] px-2 py-1.5 text-[16px] sm:text-[13px]"
            >
              <option value="">Rotate all races</option>
              {races?.map((r) => (
                <option key={r.id} value={r.id}>
                  Only {r.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy}
              className={primary}
              onClick={() =>
                act(async () => {
                  const r = await adminCall<{ added: unknown[] }>('/api/admin/schedule', {
                    from: today,
                    days: Number(count),
                    raceId: pick || undefined,
                  });
                  return `Scheduled ${r.added.length} new day${r.added.length === 1 ? '' : 's'} (days already scheduled are kept).`;
                })
              }
            >
              Schedule
            </button>
            <button
              type="button"
              disabled={busy}
              className={btn}
              onClick={() =>
                act(async () => {
                  const r = await adminCall<{ repinned: string[]; skipped: string[] }>(
                    '/api/admin/repin',
                    {},
                  );
                  return `Re-pinned ${r.repinned.length} day(s) to the current race files${r.skipped.length ? `; ${r.skipped.length} with runs left as they were` : ''}.`;
                })
              }
            >
              Re-pin stale days
            </button>
            <button
              type="button"
              disabled={busy || !today}
              className={btn}
              onClick={() =>
                act(async () => {
                  const r = await adminCall<{ cleared: number }>('/api/admin/runs/clear', {
                    date: today,
                  });
                  try {
                    localStorage.removeItem('pitwall:run');
                  } catch {
                    // storage blocked
                  }
                  return r.cleared
                    ? `Cleared your run for ${today}: you can play it again.`
                    : `You have no run on ${today}.`;
                })
              }
            >
              Clear my run today
            </button>
          </>
        }
      >
        <div className="overflow-x-auto rounded-lg border border-[var(--rule)]">
          <table className="w-full text-left text-[13px]">
            <thead className="text-[var(--muted)]">
              <tr className="border-b border-[var(--rule)]">
                <th className="whitespace-nowrap px-3 py-2 font-semibold">Date</th>
                <th className="px-3 py-2 font-semibold">#</th>
                <th className="px-3 py-2 font-semibold">Race</th>
                <th className="px-3 py-2 font-semibold">Runs</th>
                <th className="px-3 py-2 font-semibold">Pinned</th>
                <th className="whitespace-nowrap px-3 py-2 font-semibold">Change race</th>
              </tr>
            </thead>
            <tbody>
              {(days ?? []).map((d) => (
                <tr
                  key={d.date}
                  className={`border-b border-[var(--rule)] last:border-b-0 ${d.date === today ? 'bg-[color-mix(in_srgb,var(--you)_10%,transparent)]' : ''}`}
                >
                  <td className="whitespace-nowrap px-3 py-2 font-semibold">
                    {d.date}
                    {d.date === today ? ' · today' : ''}
                  </td>
                  <td className="px-3 py-2">{d.number}</td>
                  <td className="min-w-[9rem] px-3 py-2">{nameOf(d.raceId)}</td>
                  <td className="px-3 py-2">{d.runs}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {d.current ? (
                      <span className="text-[var(--you)]">Current</span>
                    ) : (
                      <span className="text-[var(--flag)]">Stale: re-pin</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <select
                      aria-label={`Race on ${d.date}`}
                      disabled={busy || d.runs > 0 || d.date < today}
                      value={d.raceId}
                      onChange={(e) => {
                        // Read the pick now: the controlled select shows the day's race again
                        // until the reload, so e.target.value changes back.
                        const raceId = e.target.value;
                        act(async () => {
                          await adminCall('/api/admin/day', { date: d.date, raceId });
                          return `${d.date} is now ${nameOf(raceId)}.`;
                        });
                      }}
                      className="rounded-md border border-[var(--rule)] bg-[var(--card-2)] px-2 py-1 text-[16px] disabled:opacity-40 sm:text-[13px]"
                    >
                      {races?.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
              {days && days.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-[var(--muted)]">
                    Nothing scheduled around today. Use Schedule above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {!days && !error && <Loading />}
      </Section>
      <PlayAnyRace races={races} />
    </div>
  );
}
