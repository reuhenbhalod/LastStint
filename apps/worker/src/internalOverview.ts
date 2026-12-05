// The Overview for the marketing Worker (laststint-marketing docs/spec.md §11.4): its
// `laststint-data` MCP server reads how many people visit, start and finish, and which campaign
// links brought them, to write the weekly report. A machine key, not an admin sign-in, and
// read-only. The recent players list is left out: it names accounts, and the marketing side
// never needs a person.
//
//   GET /api/internal/overview   Authorization: Bearer <INTERNAL_READ_KEY>
//     -> 200 AdminOverview without `recent`
//     -> 503 internal-off (no key set), 401 bad-key (missing or wrong), 429 rate-limited

import type { Hono } from 'hono';
import { type AdminOverview, adminOverview } from './adminOverview.js';
import { sameSecret } from './hash.js';
import type { Env } from './index.js';
import { ApiError } from './runs.js';

export type InternalOverview = Omit<AdminOverview, 'recent'>;

export function registerInternalOverview(app: Hono<{ Bindings: Env }>) {
  app.get('/api/internal/overview', async (c) => {
    const key = c.env.INTERNAL_READ_KEY;
    if (!key) throw new ApiError(503, 'internal-off', 'INTERNAL_READ_KEY is not set');
    if (c.env.RUNS_LIMITER) {
      const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
      const { success } = await c.env.RUNS_LIMITER.limit({ key: `internal:${ip}` });
      if (!success) throw new ApiError(429, 'rate-limited');
    }
    const auth = c.req.header('Authorization') ?? '';
    const m = /^Bearer (.{1,512})$/.exec(auth);
    if (!m || !(await sameSecret(m[1] as string, key))) throw new ApiError(401, 'bad-key');
    const { recent: _recent, ...rest } = await adminOverview(c.env.DB, Date.now());
    const out: InternalOverview = rest;
    return c.json(out);
  });
}
