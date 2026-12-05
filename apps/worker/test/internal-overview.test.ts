// The marketing Worker's read of the Overview (laststint-marketing docs/spec.md §11.4):
// GET /api/internal/overview with INTERNAL_READ_KEY. Off (503) without the key, 401 for a
// missing or wrong one, and never the recent players.

import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import worker, { type Env } from '../src/index.js';
import { idToken } from './helpers.js';

const KEY = 'internal-test-key-0123456789';
let ipCount = 0;

async function get(vars: Partial<Env>, auth?: string) {
  ipCount++;
  const req = new Request('https://api.test/api/internal/overview', {
    headers: {
      'cf-connecting-ip': `10.203.${Math.floor(ipCount / 250)}.${ipCount % 250}`,
      ...(auth ? { Authorization: auth } : {}),
    },
  });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, { ...env, ...vars } as Env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe('GET /api/internal/overview', () => {
  it('is 503 internal-off when no key is set', async () => {
    const res = await get({ INTERNAL_READ_KEY: undefined }, `Bearer ${KEY}`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: 'internal-off',
      detail: 'INTERNAL_READ_KEY is not set',
    });
  });

  it('is 401 bad-key without the key, with a wrong one, or with an admin sign-in', async () => {
    const on = { INTERNAL_READ_KEY: KEY };
    for (const auth of [
      undefined,
      KEY,
      `Bearer ${KEY}x`,
      `Bearer ${KEY.slice(0, -1)}`,
      'Bearer ',
      `Bearer ${await idToken()}`,
      `Basic ${KEY}`,
    ]) {
      const res = await get(on, auth);
      expect(res.status, String(auth)).toBe(401);
      expect(((await res.json()) as { error: string }).error).toBe('bad-key');
    }
  });

  it('answers the Overview without the recent players', async () => {
    const res = await get({ INTERNAL_READ_KEY: KEY }, `Bearer ${KEY}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).not.toHaveProperty('recent');
    expect(body).toHaveProperty('windows');
    expect(body).toHaveProperty('funnel');
    expect(body).toHaveProperty('campaigns');
    expect(body.trend).toHaveLength(30);
  });
});
