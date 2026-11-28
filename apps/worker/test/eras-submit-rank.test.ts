// Found in the bug hunt (Nov 28): an Eras submit's rank is the place the race's board shows.
// Setup as eras-eval.test.ts (Abu Dhabi 2021, test mode).

import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import type { ErasBlock, RaceModel } from '@laststint/sim';
import { describe, expect, it } from 'vitest';
import abuOverlay from '../../../data/eras/abu-dhabi-2021.json';
import { playDailyRace } from '../../../packages/sim/examples/daily-race.js';
import worker from '../src/index.js';
import { ERAS_OVERLAYS, RACE_FILES } from '../src/races.gen.js';
import { SEED, abu, ids } from './helpers.js';

const ERAS: ErasBlock = {
  eraId: 9,
  order: 10,
  target: { type: 'win' },
  storyline: {
    real: 'The title goes the other way on the last lap',
    rewriteCondition: { type: 'win' },
    headline: 'Test headline',
  },
  mastery: { type: 'finish_position', position: 1, label: 'Win' },
  hidden: { type: 'stop_count', max: 5, label: 'At most five stops' },
};
const model: RaceModel = { ...abu, eras: ERAS };
RACE_FILES['abu-dhabi-2021'] = model;
ERAS_OVERLAYS['abu-dhabi-2021'] = { rules: abuOverlay.rules };

const boxSoft = playDailyRace(model, SEED, (m) =>
  m.id === 'sc-stop' ? 'box-soft' : (m.realOptionId ?? (m.options[0]?.id as string)),
);

async function call(path: string, body?: unknown): Promise<Response> {
  const req = new Request(`https://api.test${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, { ...env, ERAS_TEST_MODE: 'true' }, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function playAs(anonId: string): Promise<{ rank: number; accuracy: number }> {
  const start = await call('/api/eras/attempts', { anonId, raceId: 'abu-dhabi-2021' });
  const { attemptId } = (await start.json()) as { attemptId: string };
  await env.DB.prepare('UPDATE era_attempts SET seed = ? WHERE id = ?').bind(SEED, attemptId).run();
  const res = await call(`/api/eras/attempts/${attemptId}`, {
    anonId,
    decisions: boxSoft.decisions,
    grades: boxSoft.grades,
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { rank: number; accuracy: number };
}

describe('Eras: the submit rank matches the race board', () => {
  it('a player tying an earlier best gets the place the board shows them at', async () => {
    const first = await playAs(ids.a);
    const second = await playAs(ids.b);
    expect(second.accuracy).toBe(first.accuracy);
    const board = (await (
      await call(`/api/eras/races/abu-dhabi-2021/leaderboard?anonId=${ids.b}`)
    ).json()) as { me: { rank: number } };
    expect(board.me.rank).toBe(2);
    // Before the fix: 1; submitAttempt counts only strictly higher best_accuracy, the board breaks ties
    // by who reached it first (erasHistory.ts BOARD).
    expect(second.rank).toBe(board.me.rank);
  });
});
