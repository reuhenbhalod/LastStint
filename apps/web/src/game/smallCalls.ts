// The race's smaller calls (owner, Nov 30 2026): every call made during the race besides the big
// decision moments and the plan. That's the engineer's questions, the driver's requests, battle
// moves, and BOX or mode calls made from the radio panel. Each is logged as it's made, with the
// options there were, and graded after the flag the way a big call is (every option played to
// the flag from the lap it was made on). These grades are shown only, never scored: the Daily's
// score, its leaderboard and the server's grading don't change.

import type { Decision, DecisionMoment, GradeOption, Target } from '@laststint/sim';
import { tyreName } from './choices.js';

/** Playouts per option (a big call takes 300): there can be dozens of small calls. */
export const SMALL_CALL_SAMPLES = 100;

export interface SmallCallOption {
  id: string;
  label: string;
  /** The calls this answer makes (empty: no change). */
  decisions: Decision[];
}

export interface SmallCall {
  id: string;
  /** The lap the call is for (shown as "L12"). */
  lap: number;
  /** The last completed lap when it was made: the grade replays from there. */
  at: number;
  /** How many of the run's calls were made before it (the grade replays only those). */
  before: number;
  /** The question asked, or what kind of call it was. */
  text: string;
  /** Who asked: "Engineer", the driver's code, or "You" (a call from the radio panel). */
  from: string;
  options: SmallCallOption[];
  /** The option taken. */
  chosen: string;
  /** No answer from the wall: the driver made his own call. */
  byDriver?: boolean;
}

const MOVE: Record<string, string> = {
  'cover-inside': 'Cover the inside',
  'hold-outside': 'Hold the outside',
  'defend-hard': 'Defend hard',
  'let-go': 'Let him go',
  'dive-inside': 'Dive up the inside',
  'round-outside': 'Round the outside',
  'wait-drs': 'Wait for DRS',
  'overtake-button': 'Overtake button',
};

const MODE_KEY: Record<string, string> = {
  pace: 'Pace',
  fuel: 'Fuel',
  battle: 'Battle',
  ers: 'Battery',
};

/** A call in words ("Box for Mediums", "Pace: push"). */
export function callName(d: Decision, name: (compound: string) => string = tyreName): string {
  switch (d.kind) {
    case 'pit':
      return `Box for ${name(d.compound)}`;
    case 'mode': {
      const value = d.value.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
      return `${MODE_KEY[d.key] ?? d.key}: ${value}`;
    }
    case 'battle':
      return MOVE[d.move] ?? d.move;
    case 'teamOrder':
      return `Team order: ${d.order}`;
    default:
      return d.kind;
  }
}

/**
 * A call made from the radio panel (no question asked): what you called, against making no
 * call at all.
 */
export function ownCall(d: Decision, name?: (compound: string) => string): SmallCall['options'] {
  return [
    { id: 'call', label: callName(d, name), decisions: [d] },
    { id: 'none', label: d.kind === 'pit' ? 'Stay out' : 'No change', decisions: [] },
  ];
}

/** What a small call is graded against: the goal of the big call after it (or the last one). */
export function targetFor(moments: DecisionMoment[], lap: number, fallback: Target): Target {
  return (moments.find((m) => m.lap >= lap) ?? moments.at(-1))?.target ?? fallback;
}

/** The options as the grader plays them. */
export function gradeOptions(call: SmallCall): GradeOption[] {
  return call.options.map((o) => ({ id: o.id, decisions: o.decisions }));
}
