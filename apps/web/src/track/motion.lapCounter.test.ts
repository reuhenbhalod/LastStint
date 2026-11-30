// The lap counter goes up as the leader crosses the start/finish line on the map (owner, Nov 30
// 2026), not at the lap tick. At the tick the map's clock is at the line, but the leader can be
// a good part of a lap either side of it: at Netherlands 2025 up to 31% of a lap short.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RaceModel } from '@laststint/sim';
import { describe, expect, it } from 'vitest';
import { GameEngine } from '../engine/engine.js';
import { type PitLane, flagOn, pitLane, polyline } from './geometry.js';
import { MapMotion } from './motion.js';
import { outlineFor } from './outlines.js';

const root = join(__dirname, '..', '..', '..', '..', 'data');
const FRAMES = 200;
const frac = (x: number) => ((x % 1) + 1) % 1;

describe('the lap counter', () => {
  for (const id of ['netherlands-2025', 'abu-dhabi-2021', 'spain-2022']) {
    it(`${id}: goes up only as the leader crosses the line`, () => {
      const model = JSON.parse(
        readFileSync(join(root, 'races', `${id}.json`), 'utf8'),
      ) as RaceModel;
      const outline = outlineFor(id);
      if (!outline) throw new Error(`no outline for ${id}`);
      const line = polyline(outline.points);
      const lane = pitLane(outline, line, 30) as PitLane;
      const engine = new GameEngine(model, model.race.seed, { decisions: [] });
      const motion = new MapMotion(line, lane, () => 0.4, 24 / line.length);
      let shown: number | null = null;
      let rises = 0;
      let offTick = 0;
      while (!engine.isFinished()) {
        const race = engine.state;
        const flag = race.nextFlag ?? flagOn(model, race.lap + 1);
        for (let f = 0; f < FRAMES; f++) {
          const progress = f / FRAMES;
          const places = motion.frame({
            race,
            model,
            flag,
            progress,
            smooth: true,
            userSide: model.userSide,
            userBox: null,
          });
          const now = motion.shownLap();
          if (shown !== null && now !== null && now !== shown) {
            // Up by one, and the leader has just crossed the line.
            expect(now).toBe(shown + 1);
            const lead = motion.standings()[0]?.code as string;
            const at = frac(places.get(lead)?.at ?? Number.NaN);
            expect(at).toBeLessThan(0.03);
            rises++;
            if (f > 2) offTick++;
          }
          shown = now;
        }
        engine.step();
      }
      // It went up once a lap, and often away from the tick (the old counter's moment).
      expect(rises).toBeGreaterThan(5);
      expect(offTick).toBeGreaterThan(0);
    });
  }
});
