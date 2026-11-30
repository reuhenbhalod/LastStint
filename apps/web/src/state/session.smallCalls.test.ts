// The race's smaller calls (owner, Nov 30 2026): every call made during the race besides the big
// moments is logged with its options, and graded after the flag like a big call, without
// touching the score.
import abuDhabi2021 from '@data/races/abu-dhabi-2021.json';
import type { RaceModel } from '@laststint/sim';
import { describe, expect, it } from 'vitest';
import type { Daily } from '../data/types.js';
import { GameSession } from './session.js';

const model = abuDhabi2021 as unknown as RaceModel;
const daily: Daily = {
  date: '2026-11-30',
  raceId: model.race.id,
  seed: model.race.seed,
  model,
  source: 'practice',
};

/** A race with a pace call from the radio panel and an answered question. */
function played() {
  const s = new GameSession(daily);
  s.start();
  s.pickPlan('a');
  let made = false;
  for (let i = 0; i < 800 && s.state.phase !== 'finished'; i++) {
    const m = s.state.currentMoment;
    if (s.state.phase === 'decision' && m) {
      s.choose(m.options[0]?.id as string);
      continue;
    }
    if (!made && s.state.phase === 'racing') {
      const lap = s.state.race.lap + 1;
      s.call({ lap, kind: 'mode', key: 'pace', value: 'push' });
      s.logCall({
        text: 'Push now?',
        from: 'Engineer',
        options: [
          {
            id: 'yes',
            label: 'Push',
            decisions: [{ lap: lap + 1, kind: 'mode', key: 'pace', value: 'push' }],
          },
          { id: 'no', label: 'No change', decisions: [] },
        ],
        chosen: 'no',
      });
      made = true;
    }
    s.tick();
  }
  return s;
}

describe('the smaller calls', () => {
  it('are logged as they are made, with their options', () => {
    const s = played();
    expect(s.state.phase).toBe('finished');
    const calls = s.state.calls ?? [];
    expect(calls.map((c) => [c.from, c.chosen])).toEqual([
      ['You', 'call'],
      ['Engineer', 'no'],
    ]);
    // A call from the radio panel is graded against making no call.
    expect(calls[0]?.options.map((o) => o.label)).toEqual(['Pace: push', 'No change']);
    // Each replays from where it was made, with only the calls made before it.
    expect(calls[1]?.before).toBe((calls[0]?.before ?? 0) + 1);
  });

  it('are graded after the flag, and the score is unchanged', async () => {
    const s = played();
    await s.allGraded();
    const before = s.localScore();
    await s.gradeCalls();
    const calls = s.state.calls ?? [];
    for (const c of calls) {
      const g = s.state.callGrades?.[c.id];
      expect(g?.options.map((o) => o.id)).toEqual(c.options.map((o) => o.id));
      expect(g?.options.find((o) => o.id === c.chosen)?.band).toMatch(/green|yellow|orange|red/);
    }
    expect(s.localScore()).toEqual(before);
    // Kept across a reload.
    const saved = s.persist();
    const back = GameSession.restore(daily, saved);
    expect(back?.state.callGrades).toEqual(s.state.callGrades);
    expect(back?.state.calls).toEqual(calls);
  }, 120_000);

  it('are not logged once the race is over', () => {
    const s = played();
    const n = s.state.calls?.length;
    s.logCall({ text: 'Late', from: 'Engineer', options: [], chosen: 'x' });
    expect(s.state.calls?.length).toBe(n);
  });
});
