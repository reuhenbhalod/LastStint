import type { RoomPhase } from '@laststint/sim';
// @vitest-environment jsdom
// The race start and finish pings (docs/admin-tracking-spec.md T3): the pure transitions, and
// the real hooks over a run of phases, including a race restored mid-way after a reload.
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Phase } from '../state/machine.js';

const sent: Array<[string, string]> = [];
vi.mock('../data/track.js', () => ({
  trackRace: (kind: string, mode: string) => sent.push([kind, mode]),
}));

const { dailyMode, raceEvent, useRaceTracking, useVersusTracking, versusEvent } = await import(
  './useRaceTracking.js'
);

beforeEach(() => {
  sent.length = 0;
});

describe('raceEvent', () => {
  const phases: Phase[] = [
    'intro',
    'planning',
    'racing',
    'decision',
    'finished',
    'submitting',
    'results',
  ];
  it('starts from the intro or plan into the race, finishes from the race into the flag or later', () => {
    const got: string[] = [];
    for (const a of phases)
      for (const b of phases) {
        const e = raceEvent(a, b);
        if (e) got.push(`${a}>${b}:${e}`);
      }
    expect(got.sort()).toEqual(
      [
        'intro>racing:start',
        'intro>decision:start',
        'planning>racing:start',
        'planning>decision:start',
        'racing>finished:finish',
        'racing>submitting:finish',
        'racing>results:finish',
        'decision>finished:finish',
        'decision>submitting:finish',
        'decision>results:finish',
      ].sort(),
    );
    expect(raceEvent(undefined, 'racing')).toBeNull();
    expect(raceEvent('racing', undefined)).toBeNull();
  });
});

describe('versusEvent', () => {
  const phases: RoomPhase[] = ['lobby', 'pick', 'race', 'grading', 'done'];
  it('starts on pick into race, finishes on race into grading or done', () => {
    const got: string[] = [];
    for (const a of phases)
      for (const b of phases) {
        const e = versusEvent(a, b);
        if (e) got.push(`${a}>${b}:${e}`);
      }
    expect(got.sort()).toEqual(['pick>race:start', 'race>done:finish', 'race>grading:finish']);
  });
});

describe('dailyMode', () => {
  it('is daily for a live daily, practice otherwise', () => {
    expect(dailyMode('live')).toBe('daily');
    expect(dailyMode('practice')).toBe('practice');
    expect(dailyMode(undefined)).toBe('practice');
  });
});

describe('useRaceTracking', () => {
  it('sends one start and one finish over a whole race', () => {
    const { rerender } = renderHook(
      ({ phase }: { phase: Phase | undefined }) => useRaceTracking('daily', phase),
      { initialProps: { phase: undefined as Phase | undefined } },
    );
    for (const phase of [
      'intro',
      'planning',
      'racing',
      'decision',
      'racing',
      'finished',
      'submitting',
      'results',
    ] as Phase[])
      rerender({ phase });
    expect(sent).toEqual([
      ['start', 'daily'],
      ['finish', 'daily'],
    ]);
  });

  it('a race restored mid-way sends nothing for the restore, then its finish', () => {
    const { rerender } = renderHook(
      ({ phase }: { phase: Phase | undefined }) => useRaceTracking('eras', phase),
      { initialProps: { phase: 'racing' as Phase | undefined } },
    );
    rerender({ phase: 'racing' });
    expect(sent).toEqual([]);
    rerender({ phase: 'finished' });
    expect(sent).toEqual([['finish', 'eras']]);
  });

  it('a restored result sends nothing', () => {
    const { rerender } = renderHook(
      ({ phase }: { phase: Phase | undefined }) => useRaceTracking('gauntlet', phase),
      { initialProps: { phase: 'results' as Phase | undefined } },
    );
    rerender({ phase: 'results' });
    expect(sent).toEqual([]);
  });

  it('a new attempt in the same page load is a second start', () => {
    const { rerender } = renderHook(
      ({ phase }: { phase: Phase | undefined }) => useRaceTracking('eras', phase),
      { initialProps: { phase: 'intro' as Phase | undefined } },
    );
    for (const phase of ['racing', 'finished', 'results', 'intro', 'racing'] as Phase[])
      rerender({ phase });
    expect(sent).toEqual([
      ['start', 'eras'],
      ['finish', 'eras'],
      ['start', 'eras'],
    ]);
  });

  it('sends nothing until the mode is known', () => {
    const { rerender } = renderHook(
      ({ mode, phase }: { mode: 'daily' | undefined; phase: Phase | undefined }) =>
        useRaceTracking(mode, phase),
      {
        initialProps: {
          mode: undefined as 'daily' | undefined,
          phase: 'intro' as Phase | undefined,
        },
      },
    );
    rerender({ mode: 'daily', phase: 'intro' });
    rerender({ mode: 'daily', phase: 'racing' });
    expect(sent).toEqual([['start', 'daily']]);
  });
});

describe('useVersusTracking', () => {
  it('sends a start and a finish for a match', () => {
    const { rerender } = renderHook(
      ({ phase }: { phase: RoomPhase | undefined }) => useVersusTracking(phase),
      { initialProps: { phase: 'lobby' as RoomPhase | undefined } },
    );
    for (const phase of ['pick', 'race', 'grading', 'done'] as RoomPhase[]) rerender({ phase });
    expect(sent).toEqual([
      ['start', 'versus'],
      ['finish', 'versus'],
    ]);
  });
});
