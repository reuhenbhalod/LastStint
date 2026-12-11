// A race's pings (docs/admin-tracking-spec.md T3, data/track.ts). A start is the phase going
// into `racing` (or a first-lap `decision`) from the intro or the plan; a call is a decision
// answered (the phase leaving `decision` for the race or its end); a finish the phase going from
// the race into `finished` (or a later phase, if a render skipped it). Each is sent once per
// transition seen on this page load, from an effect after the change has rendered. A race
// restored mid-way after a reload (no previous phase, already racing) sends a resume.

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
  const ended = next === 'finished' || next === 'submitting' || next === 'results';
  // A call answered: the decision gives way to the race (or, on the last call, its end; that
  // transition is also the finish, so the call goes first, below).
  if (prev === 'decision' && next === 'racing') return 'call';
  if (running && ended) return 'finish';
  return null;
}

/** A last call that ends the race: both pings, the call first. */
export function raceEvents(prev: Phase | undefined, next: Phase | undefined): RaceKind[] {
  const e = raceEvent(prev, next);
  if (e === 'finish' && prev === 'decision') return ['call', 'finish'];
  return e ? [e] : [];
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
  events: (prev: P | undefined, next: P | undefined) => RaceKind[],
) {
  const prev = useRef<P | undefined>(undefined);
  useEffect(() => {
    const before = prev.current;
    prev.current = phase;
    if (!mode) return;
    for (const e of events(before, phase)) trackRace(e, mode);
  }, [mode, phase, events]);
}

/** Start, call, finish and resume pings for a race played with useGame. */
export function useRaceTracking(mode: TrackMode | undefined, phase: Phase | undefined): void {
  useTransition(mode, phase, raceEvents);
}

const versusEvents = (prev: RoomPhase | undefined, next: RoomPhase | undefined): RaceKind[] => {
  const e = versusEvent(prev, next);
  return e ? [e] : [];
};

/** Start and finish pings for a Versus match. */
export function useVersusTracking(phase: RoomPhase | undefined): void {
  useTransition('versus', phase, versusEvents);
}
