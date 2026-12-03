// A race's start and finish pings (docs/admin-tracking-spec.md T3, data/track.ts). A start is
// the phase going into `racing` (or a first-lap `decision`) from the intro or the plan, a finish
// the phase going from the race into `finished` (or a later phase, if a render skipped it); each is sent once per transition seen on this page load, from an effect after
// the change has rendered. A race restored mid-way after a reload has no previous phase, so the
// restore itself sends nothing.

import type { RoomPhase } from '@laststint/sim';
import { useEffect, useRef } from 'react';
import { type TrackMode, trackRace } from '../data/track.js';
import type { RaceSource } from '../data/types.js';
import type { Phase } from '../state/machine.js';

export function raceEvent(
  prev: Phase | undefined,
  next: Phase | undefined,
): 'start' | 'finish' | null {
  if (!prev || !next || prev === next) return null;
  const before = prev === 'intro' || prev === 'planning';
  const running = prev === 'racing' || prev === 'decision';
  // A render can skip a phase (a call on the first lap, a quick submit), so the step after is
  // accepted too.
  if (before && (next === 'racing' || next === 'decision')) return 'start';
  if (running && (next === 'finished' || next === 'submitting' || next === 'results'))
    return 'finish';
  return null;
}

export function versusEvent(
  prev: RoomPhase | undefined,
  next: RoomPhase | undefined,
): 'start' | 'finish' | null {
  if (!prev || !next || prev === next) return null;
  if (prev === 'pick' && next === 'race') return 'start';
  if (prev === 'race' && (next === 'grading' || next === 'done')) return 'finish';
  return null;
}

/** The Daily's mode: a live daily, or practice (the no-daily fallback, `?race=`). */
export function dailyMode(source: RaceSource | undefined): 'daily' | 'practice' {
  return source === 'live' ? 'daily' : 'practice';
}

function useTransition<P extends string>(
  mode: TrackMode | undefined,
  phase: P | undefined,
  event: (prev: P | undefined, next: P | undefined) => 'start' | 'finish' | null,
) {
  const prev = useRef<P | undefined>(undefined);
  useEffect(() => {
    const before = prev.current;
    prev.current = phase;
    if (!mode) return;
    const e = event(before, phase);
    if (e) trackRace(e, mode);
  }, [mode, phase, event]);
}

/** Start and finish pings for a race played with useGame. */
export function useRaceTracking(mode: TrackMode | undefined, phase: Phase | undefined): void {
  useTransition(mode, phase, raceEvent);
}

/** Start and finish pings for a Versus match. */
export function useVersusTracking(phase: RoomPhase | undefined): void {
  useTransition('versus', phase, versusEvent);
}
