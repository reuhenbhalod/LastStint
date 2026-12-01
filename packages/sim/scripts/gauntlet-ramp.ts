// The Gauntlet ramp's tiers (docs/gauntlet-ramp-spec.md): every Gauntlet race-and-seed's
// random-play win share (tune.ts --shares: the share of a fixed sample of answer paths that
// finishes ahead of the rival), sorted into tiers by EDGES. A higher share is an easier race:
// careless calls still win it. Writes data/gauntlet-ramp.json, which the Worker deals from.
//   pnpm --filter @laststint/sim gauntlet-ramp

import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..', '..');
const run = promisify(execFile);

/** Share at or above which a seed is in tier 1, 2, 3; below the last, tier 4. They split the
 * 223 seeds of 2026-12-01 into 51 / 70 / 51 / 51 before the good-play check (ties at 15% fall
 * in tier 2). */
const EDGES = [0.17, 0.14, 0.1] as const;
/** Each tier's rival policy, tier 1 first (the Worker reads it from the file). */
const RIVALS = ['standard', 'standard-plus', 'smart', 'smart'] as const;

const tierOf = (share: number) => {
  const i = EDGES.findIndex((e) => share >= e);
  return i < 0 ? EDGES.length + 1 : i + 1;
};

interface Share {
  seed: number;
  share: number;
  good?: boolean;
}

async function shares(id: string, extra: string[] = []): Promise<Share[]> {
  const { stdout } = await run('npx', ['tsx', join(here, 'tune.ts'), id, '--shares', ...extra], {
    cwd: join(here, '..'),
    maxBuffer: 1 << 24,
  });
  return (JSON.parse(stdout.trim().split('\n').at(-1) as string) as { shares: Share[] }).shares;
}

/**
 * A race's seeds and tiers: by the random-play share against the standard rival, then each
 * seed above tier 1 is checked against its tier's rival: when the good player (the best-graded
 * plan and option at every call, tune.ts goodPlay) can't win it, it drops to the next tier
 * with an easier rival, down to tier 1 (the Gauntlet's own tuning: good play wins).
 */
async function tiered(id: string) {
  const out = (await shares(id)).map((s) => ({
    seed: s.seed,
    share: Math.round(s.share * 1000) / 1000,
    tier: tierOf(s.share),
  }));
  for (;;) {
    const byRival = new Map<string, typeof out>();
    for (const s of out) {
      if (s.tier === 1) continue;
      const r = RIVALS[s.tier - 1] as string;
      byRival.set(r, [...(byRival.get(r) ?? []), s]);
    }
    let dropped = false;
    for (const [rival, list] of byRival) {
      const checked = await shares(id, [
        '--rival',
        rival,
        '--good',
        '--only',
        list.map((s) => s.seed).join(','),
      ]);
      for (const c of checked) {
        if (c.good) continue;
        const s = out.find((o) => o.seed === c.seed) as (typeof out)[number];
        let t = s.tier - 1;
        while (t > 1 && RIVALS[t - 1] === rival) t--;
        console.log(
          `${id} seed ${s.seed}: good play loses to a ${rival} rival, tier ${s.tier} -> ${t}`,
        );
        s.tier = t;
        dropped = true;
      }
    }
    if (!dropped) return out;
  }
}

const pools = JSON.parse(readFileSync(join(repo, 'data', 'pools.json'), 'utf8')) as {
  survivor: Record<string, number[]>;
};
const ids = Object.keys(pools.survivor).sort();
const races: Record<string, Array<{ seed: number; share: number; tier: number }>> = {};
let next = 0;
await Promise.all(
  Array.from({ length: Math.max(1, cpus().length - 2) }, async () => {
    while (next < ids.length) {
      const id = ids[next++] as string;
      races[id] = await tiered(id);
      console.log(`${id}: ${races[id].map((s) => `${s.seed} T${s.tier}`).join(', ')}`);
    }
  }),
);

const file = {
  _comment:
    "The Gauntlet ramp (docs/gauntlet-ramp-spec.md), written by packages/sim/scripts/gauntlet-ramp.ts. races: each Gauntlet seed's random-play win share (higher = easier) and its tier. The Worker (apps/worker/src/ramp.ts) deals round N from tier min(4, ceil(N / 3)), with that tier's rival policy (rivals, tier 1 first). A seed whose good play loses to its tier's rival is moved down to the next easier rival.",
  edges: EDGES,
  rivals: RIVALS,
  races: Object.fromEntries(ids.map((id) => [id, races[id]])),
};
writeFileSync(join(repo, 'data', 'gauntlet-ramp.json'), `${JSON.stringify(file, null, 2)}\n`);
const count = [1, 2, 3, 4].map(
  (t) =>
    Object.values(races)
      .flat()
      .filter((s) => s.tier === t).length,
);
console.log(`wrote data/gauntlet-ramp.json: seeds per tier ${count.join(' / ')}`);
