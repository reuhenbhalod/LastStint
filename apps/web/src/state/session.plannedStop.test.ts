// Found in the bug hunt (Nov 28): a planned stop on the lap of a call that offers no stop (a pace
// or battle call) was dropped by any answer, so the car never pitted there. At Canada 2022 the
// engineer's plan C (hards on lap 25, mediums on 43) then ran to the flag on mediums only and
// was disqualified. Only an answer that turns down a stop the call offered drops the planned one.
import canada2022 from '@data/races/canada-2022.json';
import type { RaceModel } from '@laststint/sim';
import { describe, expect, it } from 'vitest';
import type { Daily } from '../data/types.js';
import { GameSession } from './session.js';

const model = canada2022 as unknown as RaceModel;
const daily: Daily = {
  date: '2026-11-28',
  raceId: model.race.id,
  seed: model.race.seed,
  model,
  source: 'practice',
};

describe('a planned stop on the lap of a call', () => {
  it('stays when the call offers no stop, and the car pits there', () => {
    // No grading needed (it only slows the test).
    const s = new GameSession(daily, { grader: { hits: () => new Promise(() => {}) } });
    s.start();
    s.pickPlan('c');
    const stop = s.state.plan.active?.stops[0];
    expect(stop).toBeDefined();
    const lap = stop?.lap as number;
    let checked = false;
    for (let i = 0; i < 600 && s.state.phase !== 'finished'; i++) {
      const m = s.state.currentMoment;
      if (s.state.phase === 'decision' && m) {
        const offersStop = m.options.some((o) => o.decisions.some((d) => d.kind === 'pit'));
        if (m.lap === lap && !offersStop) {
          s.choose(m.options[0]?.id as string);
          expect(s.state.plan.active?.stops.some((x) => x.lap === lap)).toBe(true);
          checked = true;
          continue;
        }
        // Elsewhere, keep to the plan: an answer without a stop where one is offered.
        const keep = m.options.find((o) => !o.decisions.some((d) => d.kind === 'pit'));
        s.choose((keep ?? m.options[0])?.id as string);
      } else s.tick();
    }
    expect(checked).toBe(true);
    expect(s.state.phase).toBe('finished');
    // The planned stop was made, so the plan's two compounds were run: no disqualification.
    expect(s.state.result?.disqualified ?? []).not.toContain(model.userSide);
  });
});
