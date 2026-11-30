// Eras mode's screens (docs/laststint-eras-mode-spec.md §14), routed from App.tsx: the era map
// at /eras (build-plan 8.2), an era's detail at /eras/<eraId> (8.3), one of its races at
// /eras/<eraId>/<raceId>, or …/legend (EraRace.tsx), the history book at /eras/history and a
// race's leaderboards at /eras/<eraId>/<raceId>/leaderboard, or …/leaderboard/legend (8.8).

import { ERA_UNLOCK_SHARE } from '@laststint/sim';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Disclaimer } from '../components/Disclaimer.js';
import { GroundBackdrop } from '../components/GroundBackdrop.js';
import { TopBar } from '../components/TopBar.js';
import { EraDetailBody } from './EraDetail.js';
import { EraMapBody } from './EraMap.js';
import { EraRace } from './EraRace.js';
import { HistoryBookBody, HistoryBookCover } from './HistoryBook.js';
import { LeaderboardBody } from './RaceLeaderboard.js';
import { type ErasApi, type ErasBookApi, canStartWith, erasApi, erasBookApi } from './api.js';
import {
  type EraInfo,
  type EraRaceInfo,
  type ErasRoute,
  HISTORY_PATH,
  eraLeaderboardPath,
  raceName,
  racesOfEra,
} from './catalog.js';
import { type EraDetailState, loadEraDetail } from './eraDetailState.js';
import { EraScene } from './eraMapArt.js';
import { type EraMapState, loadEraMap } from './eraMapState.js';
import {
  type HistoryState,
  type LeaderboardState,
  loadHistory,
  loadLeaderboard,
} from './historyState.js';

function Header() {
  return <TopBar active="eras" />;
}

/** An Eras page: the top bar, the page, the data credit. `backdrop`: a race whose circuit
 * stands behind the page on its real ground, dimmed (realistic UI spec). */
function Shell({ children, backdrop }: { children: ReactNode; backdrop?: string }) {
  return (
    <div className="relative isolate flex min-h-screen flex-col">
      {backdrop && <GroundBackdrop raceId={backdrop} dim={0.28} />}
      <Header />
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        {children}
      </main>
      <Disclaimer />
    </div>
  );
}

/**
 * The way back up a level, in the map's style: a chunky arrow in a round node and the place it
 * goes to on a pill, with the map's dark outline and hard shadow. The arrow leans back on hover.
 */
function BackArrow({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className="era-back group flex items-center gap-1.5 self-start rounded-full border-2 border-[#1c1b29] bg-[var(--card)] py-0.5 pl-0.5 pr-3 text-[var(--ink)] shadow-[0_3px_0_#1c1b29] hover:bg-[var(--card-2)] focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-[var(--flag)] active:translate-y-[2px] active:shadow-[0_1px_0_#1c1b29]"
    >
      <span
        aria-hidden="true"
        className="grid h-6 w-6 place-items-center rounded-full border-2 border-[#1c1b29] bg-[var(--flag)] transition-transform duration-150 group-hover:-translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
      >
        <svg width={15} height={15} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path
            d="M11 3.5 2.5 12l8.5 8.5v-5H21a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H11z"
            fill="#fffdf5"
            stroke="#1c1b29"
            strokeWidth={2.4}
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="disp text-[13px] leading-none">{children}</span>
    </a>
  );
}

/** The era map: every era in play order, newest first, with its stars and lock. */
export function EraMap({
  api = erasApi,
  initial = { kind: 'loading' },
}: {
  api?: ErasApi;
  /** The state before the first load finishes (tests render a given state). */
  initial?: EraMapState;
}) {
  const [state, setState] = useState<EraMapState>(initial);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    // `attempt` re-runs the load on Try again.
    void attempt;
    let live = true;
    setState({ kind: 'loading' });
    loadEraMap(api).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [api, attempt]);

  return (
    <Shell>
      <p className="eyebrow m-0 !text-[var(--box-ink)]">Game mode</p>
      <h1 className="disp wide m-0 text-[48px] leading-[0.9] sm:text-[68px]">Eras</h1>
      <p className="m-0 max-w-2xl text-[15px] text-[var(--muted)]">
        Start in 2025 and work back to 1983. Earn {Math.round(ERA_UNLOCK_SHARE * 100)}% of an era’s
        stars to unlock the one before it.
      </p>
      <a
        href={HISTORY_PATH}
        className="self-start rounded-lg border border-[var(--rule)] px-3 py-1.5 text-[13px] font-semibold hover:bg-[var(--card-2)]"
      >
        Your history book
      </a>
      <EraMapBody state={state} onRetry={retry} />
    </Shell>
  );
}

/** An era's detail: its briefing, lock, stars and Legend, and its ten race cards. */
export function EraDetailScreen({
  era,
  api = erasApi,
  initial = { kind: 'loading' },
  initialLegend = false,
}: {
  era: EraInfo;
  api?: ErasApi;
  /** The state before the first load finishes (tests render a given state). */
  initial?: EraDetailState;
  /** Legend on at first (tests). */
  initialLegend?: boolean;
}) {
  const [state, setState] = useState<EraDetailState>(initial);
  const [legend, setLegend] = useState(initialLegend);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    // `attempt` re-runs the load on Try again.
    void attempt;
    let live = true;
    setState({ kind: 'loading' });
    loadEraDetail(api, era.id, canStartWith(api)).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [api, era.id, attempt]);

  return (
    <Shell backdrop={racesOfEra(era.id)[0]?.raceId}>
      <BackArrow href="/eras">All eras</BackArrow>
      {/* The era's own scene from the map, with its node and name over it. */}
      <header className="relative overflow-hidden rounded-2xl border-4 border-[#1c1b29] shadow-[0_6px_0_rgba(0,0,0,0.4)]">
        <EraScene eraId={era.id} />
        <span
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[rgba(14,18,20,0.94)] via-[rgba(14,18,20,0.45)] to-transparent"
        />
        <div className="relative flex min-h-[220px] items-end gap-3 p-4 sm:min-h-[260px] sm:gap-4 sm:p-5">
          <span
            aria-hidden="true"
            className="grid h-[64px] w-[64px] shrink-0 place-items-center rounded-full border-4 border-[#1c1b29] bg-[var(--you)] text-[var(--you-ink)] shadow-[0_5px_0_#1c1b29] sm:h-[84px] sm:w-[84px]"
          >
            <span className="disp wide text-[26px] leading-none sm:text-[34px]">{era.id}</span>
          </span>
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="eyebrow m-0 self-start rounded-full border-2 border-[#1c1b29] bg-[var(--paper)] px-2.5 py-0.5 !text-[var(--flag)]">
              Era {era.id} · {era.years}
            </p>
            <h1 className="disp wide m-0 break-words text-[34px] leading-[0.95] [text-shadow:0_3px_0_#1c1b29] sm:text-[60px]">
              {era.name}
            </h1>
          </div>
        </div>
      </header>
      <EraDetailBody era={era} state={state} legend={legend} onLegend={setLegend} onRetry={retry} />
    </Shell>
  );
}

/** The history book: completion, each era's progress and badges, and the player's rewrites. */
export function HistoryBookScreen({
  api = erasBookApi,
  initial = { kind: 'loading' },
}: {
  api?: ErasBookApi;
  /** The state before the first load finishes (tests render a given state). */
  initial?: HistoryState;
}) {
  const [state, setState] = useState<HistoryState>(initial);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    // `attempt` re-runs the load on Try again.
    void attempt;
    let live = true;
    setState({ kind: 'loading' });
    loadHistory(api).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [api, attempt]);

  return (
    <Shell>
      <BackArrow href="/eras">All eras</BackArrow>
      <HistoryBookCover>
        <HistoryBookBody state={state} onRetry={retry} />
      </HistoryBookCover>
    </Shell>
  );
}

/** A race's leaderboards: the Normal and Legend tabs, each loaded when first shown. */
export function RaceLeaderboardScreen({
  era,
  race,
  legend: initialLegend,
  api = erasBookApi,
  initial = { kind: 'loading' },
}: {
  era: EraInfo;
  race: EraRaceInfo;
  /** The Legend tab first (`…/leaderboard/legend`). */
  legend: boolean;
  api?: ErasBookApi;
  /** The state before the first load finishes (tests render a given state). */
  initial?: LeaderboardState;
}) {
  const [legend, setLegend] = useState(initialLegend);
  const [state, setState] = useState<LeaderboardState>(initial);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const choose = useCallback(
    (next: boolean) => {
      setLegend(next);
      // The address follows the tab, so a reload or a shared link opens the same board.
      history.replaceState(history.state, '', eraLeaderboardPath(race, next));
    },
    [race],
  );

  useEffect(() => {
    // `attempt` re-runs the load on Try again.
    void attempt;
    let live = true;
    setState({ kind: 'loading' });
    loadLeaderboard(api, race.raceId, legend).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [api, race.raceId, legend, attempt]);

  return (
    <Shell backdrop={race.raceId}>
      <BackArrow href={`/eras/${era.id}`}>Back to era {era.id}</BackArrow>
      <p className="eyebrow m-0 !text-[var(--box-ink)]">
        Era {era.id} · Race {race.position} · Leaderboard
      </p>
      <h1 className="disp wide m-0 break-words text-[40px] leading-[0.95] sm:text-[60px]">
        {raceName(race.raceId)}
      </h1>
      <LeaderboardBody state={state} legend={legend} onLegend={choose} onRetry={retry} />
    </Shell>
  );
}

/** The screen for an Eras route. */
export function Eras({ route }: { route: ErasRoute }) {
  switch (route.kind) {
    case 'map':
      return <EraMap />;
    case 'history':
      return <HistoryBookScreen />;
    case 'leaderboard':
      return <RaceLeaderboardScreen era={route.era} race={route.race} legend={route.legend} />;
    case 'era':
      return <EraDetailScreen era={route.era} />;
    case 'race':
      return <EraRace era={route.era} race={route.race} legend={route.legend} />;
    case 'unknown':
      return (
        <Shell>
          <h1 className="disp m-0 text-[32px]">No such era</h1>
          <p className="m-0 text-[var(--muted)]">There’s no era or race “{route.segment}”.</p>
          <a href="/eras" className="underline">
            See all eras
          </a>
        </Shell>
      );
  }
}
