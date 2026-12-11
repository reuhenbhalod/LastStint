// A race's pings (docs/admin-tracking-spec.md T3, data/track.ts). A start is the phase going
// into `racing` (or a first-lap `decision`) from the intro or the plan; a finish the phase going
// from the race into `finished` (or a later phase, if a render skipped it). Each is sent once per
// transition seen on this page load, from an effect after the change has rendered. A race
// restored mid-way after a reload (no previous phase, already racing) sends a resume. A call is
// a moment answered: the race's resolved count going up (not the phase, which can leave and
// re-enter `decision` without an answer); a count already there on a restore isn't sent again.

import type { RoomPhase } from '@laststint/sim';
import { useEffect, useRef } from 'react';
import { type RaceKind, type TrackMode, trackRace } from '../data/track.js';
import type { RaceSource } from '../data/types.js';
import type { Phase } from '../state/machine.js';

export function raceEvent(prev: Phase | undefined, next: Phase | undefined): RaceKind | null {
  if (!prev) return next === 'racing' || next === 'decision' ? 'resume' : null;
  if (!next || prev === next) return null;
  const before = prev === 'intro' || prev === 'planning';
  const running = prev === 'racing' || prev === 'decision';
  // A render can skip a phase (a call on the first lap, a quick submit), so the step after is
  // accepted too.
  if (before && (next === 'racing' || next === 'decision')) return 'start';
  if (running && (next === 'finished' || next === 'submitting' || next === 'results'))
    return 'finish';
  return null;
}

/** The calls to send: how far the resolved count rose (none on the first count seen, or a drop). */
export function newCalls(prev: number | undefined, next: number | undefined): number {
  return prev === undefined || next === undefined ? 0 : Math.max(0, next - prev);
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
  event: (prev: P | undefined, next: P | undefined) => RaceKind | null,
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

/**
 * Start, call, finish and resume pings for a race played with useGame. `resolved` is the race's
 * answered moments (state.resolved.length).
 */
export function useRaceTracking(
  mode: TrackMode | undefined,
  phase: Phase | undefined,
  resolved?: number,
): void {
  // Calls first: a last answer and the flag can land in one render.
  const prev = useRef<number | undefined>(undefined);
  useEffect(() => {
    const before = prev.current;
    prev.current = resolved;
    if (!mode) return;
    for (let i = newCalls(before, resolved); i > 0; i--) trackRace('call', mode);
  }, [mode, resolved]);
  useTransition(mode, phase, raceEvent);
}

/** Start and finish pings for a Versus match. */
export function useVersusTracking(phase: RoomPhase | undefined): void {
  useTransition('versus', phase, versusEvent);
}
