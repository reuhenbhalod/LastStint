// Found in the bug hunt (Nov 28): the driver's "I want to box" request offered the softest tyre
// that lasts to the flag even when it was the only dry compound the car had run, so "Yes, box"
// left the two-compound rule owed (another stop, or disqualified: Spain 2019 in the Gauntlet).
import spain2019 from '@data/races/spain-2019.json';
import type { RaceModel, RaceState } from '@laststint/sim';
import { describe, expect, it } from 'vitest';
import { lastingCompound } from './engineerCalls.js';

const model = spain2019 as unknown as RaceModel;

/** Late in the race, with the car on `compound` and having run `used`. */
function lateOn(compound: string, used: string[]): RaceState {
  return {
    lap: model.race.laps - 6,
    cars: { [model.userSide]: { compound, compoundsUsed: used } },
  } as unknown as RaceState;
}

describe('the tyre a box call offers', () => {
  it('is softs late on, once the rule is met', () => {
    expect(lastingCompound(lateOn('MEDIUM', ['SOFT', 'MEDIUM']), model)).toBe('SOFT');
  });

  it('is never the only compound run while the two-compound rule is owed', () => {
    const pick = lastingCompound(lateOn('SOFT', ['SOFT']), model);
    expect(pick).not.toBe('SOFT');
    expect(['MEDIUM', 'HARD']).toContain(pick);
  });
});
