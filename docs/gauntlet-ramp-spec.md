# Gauntlet ramp

Owner's request (2026-12-01): the Gauntlet gets harder as a run's streak grows.

## Decisions (owner)

- **What gets harder:** the races and the rival.
- **How fast:** every 3 wins. Rounds 1–3 are tier 1, 4–6 tier 2, 7–9 tier 3, and from round 10
  on tier 4. The brief shows "Tier N of 4" with what the rival does.
- **Battles stay as they are:** a battle call for the car directly ahead or behind within 1.5 s,
  any car (that was already live).

## How it works

| Tier | Rounds | Races dealt | Rival |
|---|---|---|---|
| 1 | 1–3 | random play wins ≥ 17% | Standard |
| 2 | 4–6 | 14–17% | Standard+ (covers an undercut from 7 laps out) |
| 3 | 7–9 | 10–14% | Smart (+ overcut, wet crossover) |
| 4 | 10+ | < 10% | Smart |

- **Race difficulty** is per race *and seed*: the share of a fixed sample of random answer paths
  that still beats the rival (`tune.ts --shares`, the same paths the seed tuner uses). A higher
  share is an easier race.
- **Winnable at every tier:** each seed above tier 1 is played by the tuner's good player (the
  best-graded plan and option at every call) against its tier's rival. A seed it can't win
  moves down to the next tier with an easier rival, down to tier 1 (the Gauntlet's own tuning:
  good play wins against the standard rival).
- **Result** (2026-12-01): 66 / 74 / 50 / 33 seeds; 30 / 28 / 25 / 18 races have a seed in
  tiers 1 / 2 / 3 / 4.
- **Dealing** (`apps/worker/src/survivor.ts dealRace`): a race the run hasn't played with a seed
  at the tier, then the nearest harder tier, then the nearest easier one; once all are played,
  any race but the last one, the same way.
- **Verifying:** each round stores its rival (`survivor_rounds.rival_policy`, migration 0033;
  NULL = standard, so runs dealt before the ramp verify as they were played). The round's
  submit and the nightly re-check replay with it.
- **The game** plays the dealt rival (`SurvivorProvider` → `daily.run.rivalPolicy`), so its
  claimed grades and finish match the server's replay.

## Frozen files

No race file, golden or pool changes: the ramp only chooses which seed a round gets and which
rival it plays. The Daily is untouched.

## Regenerating

After any change to the Gauntlet pool (`data/pools.json` `survivor`) or to the rival policies:

```sh
pnpm --filter @laststint/sim gauntlet-ramp   # ~1.5 min on 10 cores; writes data/gauntlet-ramp.json
```

`apps/worker/test/ramp.test.ts` fails when the file and the pool disagree.
