// Found in the bug hunt (Nov 28): the radar's forecast says "about 1 laps" when the change is one lap out.
import germany2019 from '@data/races/germany-2019.json';
import type { RaceModel } from '@laststint/sim';
import { describe, expect, it } from 'vitest';
import { forecast } from './weather.js';

const model = germany2019 as unknown as RaceModel;

describe('forecast plural', () => {
  it('says "1 lap", not "1 laps", for a change one lap out', () => {
    const f = forecast(model, 25);
    expect(f?.text).toMatch(/about 1 lap$/);
  });
});
