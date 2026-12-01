// The Gauntlet ramp (docs/gauntlet-ramp-spec.md): the longer a run, the harder its races. Every
// three rounds a run moves up a tier, to tier 4 from round 10: each tier deals from harder
// races (data/gauntlet-ramp.json, by how often careless play still wins) and plays a smarter
// rival (the Eras rival policies, eras spec §7).

import type { RivalPolicy } from '@laststint/sim';
import ramp from '../../../data/gauntlet-ramp.json';

export const ROUNDS_PER_TIER = 3;
export const TOP_TIER = 4;

/** Each tier's rival, tier 1 first. */
export const TIER_RIVAL = ramp.rivals as readonly RivalPolicy[];

/** race id -> its seeds' tiers (seed -> tier). */
export type Ramp = Readonly<Record<string, ReadonlyArray<{ seed: number; tier: number }>>>;

export const GAUNTLET_RAMP: Ramp = ramp.races;

if (TIER_RIVAL.length !== TOP_TIER) throw new Error('gauntlet-ramp.json: one rival per tier');

/** The tier a round is played at: 1 for rounds 1–3, 2 for 4–6, 3 for 7–9, 4 from 10 on. */
export function tierFor(round: number): number {
  return Math.min(TOP_TIER, Math.max(1, Math.ceil(round / ROUNDS_PER_TIER)));
}

export function rivalFor(tier: number): RivalPolicy {
  return TIER_RIVAL[Math.min(TOP_TIER, Math.max(1, tier)) - 1] as RivalPolicy;
}

/** A pool race's seeds at a tier (a seed the ramp doesn't list counts as tier 2, the middle). */
export function seedsAt(
  ramp: Ramp,
  raceId: string,
  seeds: readonly number[],
  tier: number,
): number[] {
  const tiers = new Map((ramp[raceId] ?? []).map((s) => [s.seed, s.tier]));
  return seeds.filter((s) => (tiers.get(s) ?? 2) === tier);
}

/** How a round's race is replayed: its rival (none for standard, so those replays are unchanged). */
export function replayOf(policy: RivalPolicy | null): { rivalPolicy?: RivalPolicy } {
  return policy && policy !== 'standard' ? { rivalPolicy: policy } : {};
}
