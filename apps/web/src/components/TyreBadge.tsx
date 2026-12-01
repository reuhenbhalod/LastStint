// Tyre compound as a coloured ring with a letter (so colour is never the only signal), plus
// its age in laps (or, in Eras below Full information, the range it's in: `ageText`). By era
// (eras build plan 8.5, from the race's rules through RaceEraContext): a race with no compound
// rule shows its dry tyre as one "D" (Dry), and a race without tyre changes adds a padlock to
// the dry set. Outside Eras it reads as it always has.

import { isWetTyre } from '@laststint/sim';
import { useRaceEra } from '../eras/RaceEraContext.js';
import { TyreLockMark } from '../eras/TyreLock.js';
import { tyreName } from '../game/choices.js';

const LETTER: Record<string, string> = {
  SOFT: 'S',
  MEDIUM: 'M',
  HARD: 'H',
  INTERMEDIATE: 'I',
  WET: 'W',
};

export function TyreBadge({
  compound,
  age,
  ageText,
}: {
  compound: string;
  age: number;
  /** The age as the information level shows it ("15–20"); the exact age otherwise. */
  ageText?: string;
}) {
  const era = useRaceEra();
  const dry = !isWetTyre(compound);
  const single = era.tyres === 'single-dry' && dry;
  return (
    <span className="inline-flex items-center gap-1.5">
      {single ? (
        <span className="tyre DRY" title="Dry">
          D
        </span>
      ) : (
        <span className={`tyre ${compound}`}>{LETTER[compound] ?? compound[0] ?? '?'}</span>
      )}
      {era.lockedTyre !== null && dry && <TyreLockMark />}
      <span className="mono text-[11px] text-[var(--muted)]">{ageText ?? age}</span>
    </span>
  );
}

/**
 * The tyre's name as the race shows it: "Dry" for the dry tyre of a race with no compound rule
 * (single-dry, as TyreBadge's "D"), its compound's name otherwise ("Mediums").
 */
export function useTyreName(): (compound: string) => string {
  const era = useRaceEra();
  return (compound) =>
    era.tyres === 'single-dry' && !isWetTyre(compound) ? 'Dry' : tyreName(compound);
}

/** The tyre's coloured letter alone, "D" for a single-dry race's dry tyre (as TyreBadge). */
export function TyreLetter({ compound, className = '' }: { compound: string; className?: string }) {
  const era = useRaceEra();
  return era.tyres === 'single-dry' && !isWetTyre(compound) ? (
    <span className={`tyre DRY ${className}`.trim()} title="Dry">
      D
    </span>
  ) : (
    <span className={`tyre ${compound} ${className}`.trim()}>
      {LETTER[compound] ?? compound[0] ?? '?'}
    </span>
  );
}
