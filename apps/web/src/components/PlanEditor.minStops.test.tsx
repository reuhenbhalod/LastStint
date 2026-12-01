// @vitest-environment jsdom
// Found in the bug hunt (Nov 28): Monaco 2025 has a minimum of two stops (rules.minStops). The plan editor only
// checks the two-compound rule, so a one-stop own plan reads as legal (its chance shows, no
// warning), the session accepts it, and the car is disqualified at the flag.
import monaco2025 from '@data/races/monaco-2025.json';
import type { RaceModel, RacePlan } from '@laststint/sim';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Daily } from '../data/types.js';
import { GameSession } from '../state/session.js';
import { PlanEditor } from './PlanEditor.js';

const model = monaco2025 as unknown as RaceModel;
const onePlan: RacePlan = {
  id: 'own',
  stops: [{ lap: 45, compound: 'HARD' }],
  pace: ['standard', 'standard'],
};

describe('minimum stops in the plan editor', () => {
  it('warns that a one-stop plan breaks Monaco 2025’s two-stop minimum', () => {
    render(
      <PlanEditor
        model={model}
        from={model.race.takeoverLap}
        car={{ compound: 'MEDIUM', compoundsUsed: ['MEDIUM'] }}
        value={onePlan}
        onChange={() => {}}
        chance={0.5}
      />,
    );
    // Was "Chance vs …: 50%" and no rules message at all.
    expect(screen.queryByText(/Chance vs/)).toBeNull();
    expect(screen.getByText('This race needs 2 stops: add 1 more.')).toBeTruthy();
  });

  it('why it warns: a one-stop plan is disqualified at the flag', () => {
    const daily: Daily = {
      date: '2026-11-28',
      raceId: model.race.id,
      seed: model.race.seed,
      model,
      source: 'practice',
    };
    // No grading needed here (it only slows the test).
    const s = new GameSession(daily, { grader: { hits: () => new Promise(() => {}) } });
    s.start();
    expect(s.buildPlan(onePlan)).toBe(true);
    s.pickPlan('own');
    for (let i = 0; i < 400 && s.state.phase !== 'finished'; i++) {
      const m = s.state.currentMoment;
      if (s.state.phase === 'decision' && m) {
        const stay = m.options.find((o) => !o.decisions.some((d) => d.kind === 'pit'));
        s.choose((stay ?? m.options[0])?.id as string);
      } else s.tick();
    }
    expect(s.state.phase).toBe('finished');
    // Documents the consequence: the accepted plan is disqualified.
    expect(s.state.result?.disqualified).toContain(model.userSide);
  });
});
