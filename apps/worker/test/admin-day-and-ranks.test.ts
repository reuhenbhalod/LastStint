// Found in the bug hunt (Nov 28, docs/test-suite-report.md): the admin day check, and a
// Gauntlet tie's place matching the board.

import { SELF, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { DAILY_POOL, SURVIVOR_POOL } from '../src/pools.js';
import { get, idToken, ids, play, schedule, submit, today } from './helpers.js';

async function admin(path: string, body?: unknown) {
  return SELF.fetch(`https://api.test${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${await idToken()}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function signIn(credential: string, anonId: string) {
  return SELF.fetch('https://api.test/api/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential, anonId }),
  });
}

function profile(credential: string, displayName: string) {
  return SELF.fetch('https://api.test/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential, displayName, favouriteTeam: '' }),
  });
}

describe('admin: POST /api/admin/day', () => {
  it('a refused race leaves the scheduled day as it was', async () => {
    const date = '2030-01-05';
    expect((await admin('/api/admin/day', { date, raceId: 'abu-dhabi-2021' })).status).toBe(200);
    const bad = await admin('/api/admin/day', { date, raceId: 'no-such-race' });
    expect(bad.status).toBe(400);
    // Before the fix: setDay deletes the day before insertDay checks the race, so the day is gone.
    const row = await env.DB.prepare('SELECT race_id FROM daily WHERE date = ?')
      .bind(date)
      .first<{ race_id: string }>();
    expect(row?.race_id).toBe('abu-dhabi-2021');
  });

  it('refuses a Gauntlet race as a Daily (pools are disjoint, survivor spec D3)', async () => {
    const gauntlet = Object.keys(SURVIVOR_POOL).find((id) => !DAILY_POOL.includes(id)) as string;
    expect(gauntlet).toBeTruthy();
    const res = await admin('/api/admin/day', { date: '2030-01-06', raceId: gauntlet });
    // Before the fix: 200; insertDay takes any bundled race with moments, not just the daily pool's.
    expect(res.status).toBe(400);
  });

  it('POST /api/admin/schedule { raceId } refuses a Gauntlet race too', async () => {
    const gauntlet = Object.keys(SURVIVOR_POOL).find((id) => !DAILY_POOL.includes(id)) as string;
    const res = await admin('/api/admin/schedule', {
      from: '2030-02-01',
      days: 2,
      raceId: gauntlet,
    });
    expect(res.status).toBe(400);
  });
});

describe('gauntlet: the run-over rank matches the board', () => {
  it('a tied run gets the place the board shows it at', async () => {
    const insert = (id: string, anon: string, started: string) =>
      env.DB.prepare(
        `INSERT INTO survivor_runs (id, anon_id, status, rounds, score_sum, started_at, ended_at)
         VALUES (?, ?, 'over', 2, 150, ?, ?)`,
      )
        .bind(id, anon, started, started)
        .run();
    await insert('run-first', ids.a, '2026-11-01T10:00:00.000Z');
    await insert('run-second', ids.b, '2026-11-01T11:00:00.000Z');
    const board = (await (await get('/api/survivor/leaderboard')).json()) as {
      allTime: Array<{ rank: number; date: string }>;
    };
    expect(board.allTime.map((e) => e.rank)).toEqual([1, 2]);
    const state = (await (await get(`/api/survivor/run-second?anonId=${ids.b}`)).json()) as {
      rank: number;
    };
    // Before the fix: rank 1; rankOf ignores the board's started_at tie-break ("so the rank matches the board").
    expect(state.rank).toBe(2);
  });
});
