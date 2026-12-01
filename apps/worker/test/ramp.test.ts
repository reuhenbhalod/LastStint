// The Gauntlet ramp (docs/gauntlet-ramp-spec.md): a run's tier by round, each tier's rival, the
// tiered deal, and data/gauntlet-ramp.json kept in step with the Gauntlet pool.

import { describe, expect, it } from 'vitest';
import { SURVIVOR_POOL } from '../src/pools.js';
import { GAUNTLET_RAMP, TIER_RIVAL, replayOf, rivalFor, seedsAt, tierFor } from '../src/ramp.js';
import { dealRace } from '../src/survivor.js';

describe('gauntlet ramp', () => {
  it('moves up a tier every three rounds, to tier 4 from round 10', () => {
    expect([1, 2, 3, 4, 6, 7, 9, 10, 25].map(tierFor)).toEqual([1, 1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it('plays a smarter rival each tier, standard first', () => {
    expect(TIER_RIVAL).toEqual(['standard', 'standard-plus', 'smart', 'smart']);
    expect([1, 2, 3, 4].map(rivalFor)).toEqual(TIER_RIVAL);
    expect(replayOf(null)).toEqual({});
    expect(replayOf('standard')).toEqual({});
    expect(replayOf('smart')).toEqual({ rivalPolicy: 'smart' });
  });

  it('lists every Gauntlet seed once, and only those (regenerate: pnpm --filter @laststint/sim gauntlet-ramp)', () => {
    expect(Object.keys(GAUNTLET_RAMP).sort()).toEqual(Object.keys(SURVIVOR_POOL).sort());
    for (const [id, seeds] of Object.entries(SURVIVOR_POOL)) {
      expect((GAUNTLET_RAMP[id] ?? []).map((s) => s.seed).sort(), id).toEqual([...seeds].sort());
    }
    for (const t of [1, 2, 3, 4]) {
      const races = Object.keys(SURVIVOR_POOL).filter(
        (id) => seedsAt(GAUNTLET_RAMP, id, SURVIVOR_POOL[id] as number[], t).length > 0,
      );
      // Enough races that a tier's three rounds never repeat one.
      expect(races.length, `tier ${t}`).toBeGreaterThanOrEqual(ROUNDS);
    }
  });

  it('deals a race and seed at the run’s tier', () => {
    for (const t of [1, 2, 3, 4]) {
      for (let i = 0; i < 40; i++) {
        const { raceId, seed } = dealRace([], SURVIVOR_POOL, t);
        expect(GAUNTLET_RAMP[raceId]?.find((s) => s.seed === seed)?.tier).toBe(t);
      }
    }
  });

  it('falls back to a harder tier, then an easier one, before repeating a race', () => {
    const pool = { a: [1, 2], b: [3], c: [4] };
    const ramp = {
      a: [
        { seed: 1, tier: 1 },
        { seed: 2, tier: 3 },
      ],
      b: [{ seed: 3, tier: 4 }],
      c: [{ seed: 4, tier: 2 }],
    };
    expect(dealRace([], pool, 3, ramp)).toEqual({ raceId: 'a', seed: 2 });
    expect(dealRace(['a'], pool, 3, ramp)).toEqual({ raceId: 'b', seed: 3 });
    expect(dealRace(['a', 'b'], pool, 3, ramp)).toEqual({ raceId: 'c', seed: 4 });
    // All played: any race but the last, still at the tier first.
    expect(dealRace(['c', 'b', 'a'], pool, 3, ramp)).toEqual({ raceId: 'b', seed: 3 });
    // A seed the ramp doesn't list counts as tier 2.
    expect(dealRace([], { z: [9] }, 1, {})).toEqual({ raceId: 'z', seed: 9 });
  });
});

const ROUNDS = 3;
