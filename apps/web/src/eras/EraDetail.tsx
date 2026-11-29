// The era detail's view (build-plan 8.3; spec §14): the era's briefing, its lock state, then its
// ten race cards with stars, best accuracy and the Reconstructed, Draft and hidden-objective
// badges (the objective's text stays on the results screen; spec §6). Once the era
// is Cleared (spec §8) a Legend toggle switches the cards to Legend difficulty, whose progress
// is shown apart from the era's. Star and lock states are spelled out in text, not by colour or
// symbol alone; each playable card's race name is a link (a tab stop) that covers the card.
//
// The page is drawn in the era map's style (EraMap.tsx): thick dark outlines and hard shadows,
// a round numbered node on every race with its circuit's outline, the stars as big medals, the
// next race to play marked, and the era's stars on a bar with the mark that unlocks the next
// era.

import { legendDifficulty, unlockThreshold } from '@laststint/sim';
import { outlineFor } from '../track/outlines.js';
import { LockLine, StarIcon } from './EraMap.js';
import { type EraInfo, eraLeaderboardPath, eraRace, eraRacePath } from './catalog.js';
import type {
  EraDetailState,
  EraDetailView,
  HiddenState,
  RaceCard,
  RaceProgress,
} from './eraDetailState.js';

const STARS = [
  { key: 'result', n: 1, name: 'Result' },
  { key: 'strategist', n: 2, name: 'Strategist' },
  { key: 'mastery', n: 3, name: 'Mastery' },
] as const;

/** ★1 Result, ★2 Strategist, ★3 Mastery, each earned or not; read out as "Star 1, Result:
 * earned". */
function StarList({ stars }: { stars: RaceProgress['stars'] }) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1 p-0 text-[12px]">
      {STARS.map(({ key, n, name }) => {
        const earned = stars[key];
        return (
          <li
            key={key}
            className={`flex items-center gap-1 whitespace-nowrap rounded-full border-2 px-1.5 py-0.5 ${
              earned
                ? 'border-[#1c1b29] bg-[color-mix(in_srgb,var(--flag)_22%,var(--card))] font-semibold text-[var(--flag)]'
                : 'border-[var(--rule)] text-[var(--muted)]'
            }`}
          >
            <StarIcon hollow={!earned} />
            <span className="sr-only">Star {n}, </span>
            <span aria-hidden="true">★{n}</span>
            <span className={earned ? 'text-[var(--ink)]' : ''}>{name}</span>
            <span className="sr-only">: {earned ? 'earned' : 'not earned'}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** A best accuracy as shown: one decimal at most ("82.5%"). */
export function accuracyText(accuracy: number | null): string {
  return accuracy === null ? 'not played yet' : `${Number(accuracy.toFixed(1))}%`;
}

/** A small outlined label: Reconstructed (muted), Draft (flag). */
export function Badge({ children, tone }: { children: string; tone: 'muted' | 'flag' }) {
  return (
    <span
      className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
        tone === 'flag'
          ? 'border-[var(--flag)] text-[var(--flag)]'
          : 'border-[var(--rule)] text-[var(--muted)]'
      }`}
    >
      {children}
    </span>
  );
}

/**
 * The hidden objective's badge (spec §6): nothing before the race has all three stars, then
 * "open" (a new challenge) and "done". Never the objective's text.
 */
export function HiddenBadge({ state }: { state: HiddenState }) {
  if (state === 'hidden') return null;
  return state === 'done' ? (
    <Badge tone="flag">Hidden objective done</Badge>
  ) : (
    <Badge tone="muted">Hidden objective open</Badge>
  );
}

/** The race's circuit as a small cartoon outline, or a chequered tile when it has none. */
function CircuitThumb({ raceId, done }: { raceId: string; done: boolean }) {
  const outline = outlineFor(raceId);
  if (!outline) return <span className="checker block h-full w-full opacity-40" />;
  const d = `M${outline.points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}Z`;
  const pad = Math.max(outline.width, outline.height) * 0.14;
  const w = Math.max(outline.width, outline.height) / 16;
  return (
    <svg
      viewBox={`${-pad} ${-pad} ${outline.width + 2 * pad} ${outline.height + 2 * pad}`}
      className="block h-full w-full"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} fill="none" stroke="#1c1b29" strokeWidth={w * 1.9} strokeLinejoin="round" />
      <path
        d={d}
        fill="none"
        stroke={done ? 'var(--flag)' : '#f2efe6'}
        strokeWidth={w}
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The race's round node, as the map's: its number, a pulse on the next race to play, and a
 * chequered flag once it has all three stars. */
function RaceNode({ n, tone, next }: { n: number; tone: 'open' | 'done' | 'shut'; next: boolean }) {
  const cls =
    tone === 'shut'
      ? 'border-[var(--rule)] bg-[var(--card-2)] text-[var(--muted)]'
      : tone === 'done'
        ? 'border-[#1c1b29] bg-[var(--flag)] text-[#1c1b29]'
        : 'border-[#1c1b29] bg-[var(--you)] text-[var(--you-ink)]';
  return (
    <span aria-hidden="true" className="absolute -left-2 -top-2 z-[1] block">
      {next && <span className="era-node-pulse absolute inset-[-5px] rounded-full" />}
      <span
        className={`era-node relative grid h-10 w-10 place-items-center rounded-full border-[3px] shadow-[0_3px_0_#1c1b29] ${cls}`}
      >
        <span className="disp text-[17px] leading-none">{n}</span>
        {tone === 'done' && (
          <span className="checker absolute -right-1.5 -top-1.5 h-4 w-4 rounded-full border-2 border-[#1c1b29] bg-[var(--paper)]" />
        )}
      </span>
    </span>
  );
}

function RaceCardView({
  card,
  legend,
  next,
}: {
  card: RaceCard;
  legend: boolean;
  /** The next race to play: the first one open with no star yet. */
  next: boolean;
}) {
  const progress = legend ? card.legend : card.progress;
  const race = eraRace(card.raceId);
  const href = card.blocked === null && race ? eraRacePath(race, legend) : null;
  const done = STARS.every(({ key }) => progress.stars[key]);
  return (
    <li className="min-w-0">
      <article
        aria-disabled={href ? undefined : 'true'}
        className={`era-stop era-race relative flex h-full gap-3 rounded-2xl border-2 bg-[color-mix(in_srgb,var(--card)_94%,transparent)] p-3 shadow-[0_4px_0_rgba(0,0,0,0.4)] sm:gap-4 sm:p-4 ${
          href
            ? `${done ? 'border-[var(--flag)]' : next ? 'border-[var(--you)]' : 'border-[#1c1b29]'} hover:bg-[var(--card-2)]`
            : 'border-dashed border-[var(--rule)]'
        }`}
      >
        <div className="relative h-[84px] w-[84px] shrink-0 sm:h-[112px] sm:w-[112px]">
          <RaceNode n={card.position} tone={!href ? 'shut' : done ? 'done' : 'open'} next={next} />
          <div
            className={`h-full w-full overflow-hidden rounded-xl border-2 border-[#1c1b29] bg-[var(--card-2)] p-2 ${href ? '' : 'opacity-50'}`}
          >
            <CircuitThumb raceId={card.raceId} done={done} />
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="eyebrow mr-auto">Race {card.position}</span>
            {next && (
              <span className="rounded-full bg-[var(--you)] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[var(--you-ink)]">
                Up next
              </span>
            )}
            {card.reconstructed && <Badge tone="muted">Reconstructed</Badge>}
            {card.draft && <Badge tone="flag">Draft</Badge>}
            <HiddenBadge state={card.hidden} />
          </div>
          <h3 className="disp m-0 break-words text-[22px] leading-none sm:text-[24px]">
            {href ? (
              <a
                href={href}
                className="after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-[var(--flag)]"
              >
                {card.name}
                <span className="sr-only">{legend ? ', play at Legend difficulty' : ', play'}</span>
              </a>
            ) : (
              card.name
            )}
          </h3>
          <p className="m-0 text-[14px] leading-snug">
            {card.dilemma ?? <span className="text-[var(--muted)]">Dilemma to come.</span>}
          </p>
          <div className="mt-auto flex flex-col gap-1.5 pt-1">
            {legend && <span className="eyebrow !text-[var(--box-ink)]">Legend</span>}
            <StarList stars={progress.stars} />
            <p className="m-0 flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] text-[var(--muted)]">
              <span>
                Best accuracy{' '}
                <span className="font-mono font-semibold text-[var(--ink)]">
                  {accuracyText(progress.bestAccuracy)}
                </span>
              </span>
              {/* Above the card's covering link, so it's its own tab stop and tap target. */}
              {race && (
                <a
                  href={eraLeaderboardPath(race, legend)}
                  className="relative z-10 underline hover:text-[var(--ink)]"
                >
                  {legend ? 'Legend leaderboard' : 'Leaderboard'}
                  <span className="sr-only"> for {card.name}</span>
                </a>
              )}
            </p>
            {card.blocked && (
              <p className="m-0 text-[13px] font-semibold text-[var(--rival)]">{card.blocked}</p>
            )}
          </div>
        </div>
      </article>
    </li>
  );
}

/** The era's briefing (catalog.ts `briefing`). */
function Briefing({ era }: { era: EraInfo }) {
  return (
    <section
      aria-labelledby="era-briefing"
      className="flex flex-col gap-1.5 rounded-2xl border-2 border-[#1c1b29] bg-[color-mix(in_srgb,var(--card)_94%,transparent)] p-4 shadow-[0_4px_0_rgba(0,0,0,0.4)]"
    >
      <h2 id="era-briefing" className="eyebrow m-0 !text-[var(--flag)]">
        Briefing
      </h2>
      <p className="m-0 max-w-3xl text-[15px] leading-relaxed">{era.briefing}</p>
    </section>
  );
}

/** The era's stars, and Legend's: the toggle once Cleared, otherwise what it takes. */
function Progress({
  view,
  legend,
  onLegend,
}: {
  view: EraDetailView;
  legend: boolean;
  onLegend?: (on: boolean) => void;
}) {
  const races = view.cards.length;
  const hard = legendDifficulty();
  // The stars that unlock the next era (the one before this, in years); Era 1 has none after it.
  const mark = view.node.era.eraId > 1 ? unlockThreshold(races) : null;
  const pct = (n: number) => `${view.maxStars ? Math.min(100, (n / view.maxStars) * 100) : 0}%`;
  const PANEL =
    'flex flex-col gap-1.5 rounded-2xl border-2 border-[#1c1b29] bg-[color-mix(in_srgb,var(--card)_94%,transparent)] p-4 shadow-[0_4px_0_rgba(0,0,0,0.4)]';
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <div className={PANEL}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="eyebrow">Stars</span>
          <span className="text-[12px] text-[var(--muted)]">
            {view.racesStarred} of {races} races with a star
          </span>
        </div>
        <span className="disp text-[34px] leading-none text-[var(--flag)]">
          <StarIcon /> {view.stars}/{view.maxStars}
          <span className="sr-only"> stars</span>
        </span>
        <div aria-hidden="true" className="relative mt-1 h-4">
          <div className="absolute inset-0 overflow-hidden rounded-full border-2 border-[#1c1b29] bg-[var(--card-2)]">
            <div className="h-full bg-[var(--flag)]" style={{ width: pct(view.stars) }} />
          </div>
          {mark !== null && (
            <span
              className="absolute -top-1 bottom-[-4px] w-[3px] rounded bg-[var(--ink)]"
              style={{ left: pct(mark) }}
            />
          )}
        </div>
        {mark !== null && (
          <span className="text-[12px] text-[var(--muted)]">
            {view.stars >= mark
              ? `Era ${view.node.era.eraId - 1} is unlocked (${mark} stars).`
              : `${mark} stars unlock Era ${view.node.era.eraId - 1}: ${mark - view.stars} to go.`}
          </span>
        )}
      </div>
      <div className={PANEL}>
        <span className="eyebrow !text-[var(--box-ink)]">Legend difficulty</span>
        {view.cleared ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="disp text-[34px] leading-none">
                <StarIcon /> {view.legendStars}/{view.maxStars}
                <span className="sr-only"> Legend stars</span>
              </span>
              <button
                type="button"
                aria-pressed={legend}
                onClick={() => onLegend?.(!legend)}
                className={`rounded-full border-2 border-[#1c1b29] px-4 py-1.5 text-[13px] font-bold shadow-[0_3px_0_#1c1b29] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--flag)] ${
                  legend
                    ? 'bg-[var(--box-ink)] text-[var(--paper)]'
                    : 'bg-[var(--card-2)] hover:brightness-125'
                }`}
              >
                Legend {legend ? 'on' : 'off'}
              </button>
            </div>
            <span className="text-[12px] text-[var(--muted)]">
              Era Cleared. Legend has its own stars: ★2 at {hard.accuracyThreshold} accuracy,{' '}
              {hard.information} information, {hard.rivalPolicy} rivals, a{' '}
              {hard.decisionTimerSeconds} s timer.
            </span>
          </>
        ) : (
          <span className="text-[13px] text-[var(--muted)]">
            Unlocks once the era is Cleared: a star on every race ({view.racesStarred} of {races} so
            far).
          </span>
        )}
      </div>
    </div>
  );
}

/** The detail's body for a load state: loading, the error with a retry, or the era. */
export function EraDetailBody({
  era,
  state,
  legend = false,
  onLegend,
  onRetry,
}: {
  era: EraInfo;
  state: EraDetailState;
  /** Legend on: the cards show and start Legend difficulty. Only once the era is Cleared. */
  legend?: boolean;
  onLegend?: (on: boolean) => void;
  onRetry?: () => void;
}) {
  switch (state.kind) {
    case 'loading':
      return <output className="block text-[var(--muted)]">Loading the era…</output>;
    case 'error':
      return (
        <div role="alert" className="card flex flex-col items-start gap-3">
          <p className="m-0">{state.message}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg border border-[var(--rule)] px-3 py-1.5 text-[13px] font-semibold hover:bg-[var(--card-2)]"
            >
              Try again
            </button>
          )}
        </div>
      );
    case 'ready': {
      const { view } = state;
      const { node } = view;
      if (node.comingSoon) {
        // Production, not released: no cards to play (spec §5).
        return (
          <div className="card flex flex-col gap-1">
            <LockLine node={node} testMode={view.testMode} />
            <p className="m-0 text-[14px] text-[var(--muted)]">
              {era.years} arrives in a later release.
            </p>
          </div>
        );
      }
      const on = legend && view.cleared;
      // The next race to play: the first open one with no star yet (at the difficulty shown).
      const upNext = view.cards.find((c) => {
        const p = on ? c.legend : c.progress;
        return c.blocked === null && eraRace(c.raceId) && !STARS.some(({ key }) => p.stars[key]);
      })?.raceId;
      return (
        <>
          {view.testMode && (
            <p className="card m-0 text-[13px] text-[var(--muted)]">
              <span className="eyebrow !text-[var(--flag)]">Test mode</span> Every race is open,
              Draft races included. Locks show as they would in production.
            </p>
          )}
          <Briefing era={era} />
          <div className="flex flex-col gap-1">
            <LockLine node={node} testMode={view.testMode} />
            {!node.open && (
              <p className="m-0 text-[13px] text-[var(--muted)]">
                You can look at its races, but not play them until it unlocks.
              </p>
            )}
          </div>
          <Progress view={view} legend={on} onLegend={onLegend} />
          <section aria-labelledby="era-races" className="flex flex-col gap-3">
            <h2 id="era-races" className="disp m-0 text-[26px] leading-none">
              {on ? 'Races · Legend difficulty' : 'Races'}
            </h2>
            <ol className="m-0 grid list-none grid-cols-1 gap-x-4 gap-y-5 p-0 pl-2 pt-2 lg:grid-cols-2">
              {view.cards.map((card) => (
                <RaceCardView
                  key={card.raceId}
                  card={card}
                  legend={on}
                  next={card.raceId === upNext}
                />
              ))}
            </ol>
            {/* Draft badges only appear in test mode (production lists published races). */}
            {view.testMode && (
              <p className="m-0 text-[12px] text-[var(--muted)]">
                Draft: not published yet, so playable on test only.
              </p>
            )}
          </section>
        </>
      );
    }
  }
}
