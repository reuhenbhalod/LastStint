// The Marketing tab's proxy (laststint-marketing docs/spec.md §11.7): /api/admin/marketing/*
// checks the admin's sign-in, then forwards to the marketing Worker's /admin/* over the
// MARKETING Service Binding (vitest.config.ts stands one in that echoes what it got) with the
// shared secret and the admin's email, never the browser's Authorization. 503 without the
// binding or the secret, 400 on a bad path or a big body, 502 when it fails or isn't JSON, and
// a log row for each change that succeeds.

import { SELF, createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { MAX_MARKETING_BODY } from '../src/adminMarketing.js';
import worker, { type Env } from '../src/index.js';
import { idToken } from './helpers.js';

interface Echo {
  method: string;
  host: string;
  path: string;
  query: string;
  secret: string | null;
  admin: string | null;
  role: string | null;
  authorization: string | null;
  cookie: string | null;
  contentType: string | null;
  body: string;
}

async function call(
  method: string,
  path: string,
  opts: { body?: string; token?: string | null; headers?: Record<string, string> } = {},
) {
  const token = opts.token === undefined ? await idToken() : opts.token;
  return SELF.fetch(`https://api.test${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...opts.headers,
    },
    body: opts.body,
  });
}

/** The same request with other bindings (no binding, a failing one, a fake one). */
async function callWith(vars: Partial<Env>, method: string, path: string, body?: string) {
  const req = new Request(`https://api.test${path}`, {
    method,
    headers: { Authorization: `Bearer ${await idToken()}`, 'Content-Type': 'application/json' },
    body,
  });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, { ...env, ...vars } as Env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const fake = (f: (r: Request) => Promise<Response> | Response) =>
  ({ fetch: (r: Request) => Promise.resolve().then(() => f(r)) }) as unknown as Fetcher;

const logRows = async () =>
  (
    await env.DB.prepare('SELECT email, action, detail FROM admin_log ORDER BY id').all<{
      email: string;
      action: string;
      detail: string;
    }>()
  ).results;

describe('/api/admin/marketing/*', () => {
  it('needs an admin: signed out 401, a player 403', async () => {
    expect((await call('GET', '/api/admin/marketing/summary', { token: null })).status).toBe(401);
    const res = await call('GET', '/api/admin/marketing/summary', {
      token: await idToken({ sub: 'p', email: 'player@example.com' }),
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe('not-admin');
  });

  it('is 503 marketing-off without the binding or without the secret', async () => {
    for (const vars of [{ MARKETING: undefined }, { MARKETING_PROXY_SECRET: '' }]) {
      const res = await callWith(vars, 'GET', '/api/admin/marketing/summary');
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        error: 'marketing-off',
        detail: 'the marketing Worker is not connected',
      });
    }
  });

  it('answers the marketing Worker’s JSON through the binding', async () => {
    const res = await call('GET', '/api/admin/marketing/summary');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ today_pt: '2026-12-04', killSwitch: false, pending: 2 });
  });

  it('forwards the path, query, body, secret and admin email, never Authorization or cookies', async () => {
    const res = await call('POST', '/api/admin/marketing/queue/01abc_x-y/approve?dry=1&a=b', {
      body: JSON.stringify({ payload: { text: 'Hello' } }),
      headers: { Cookie: 'session=1', 'X-Mkt-Proxy-Secret': 'forged', 'X-Mkt-Admin': 'evil@x' },
    });
    expect(res.status).toBe(200);
    const { echo } = (await res.json()) as { echo: Echo };
    expect(echo).toEqual({
      method: 'POST',
      host: 'marketing',
      path: '/admin/queue/01abc_x-y/approve',
      query: '?dry=1&a=b',
      secret: 'test-proxy-secret',
      admin: 'admin@example.com',
      role: 'owner',
      authorization: null,
      cookie: null,
      contentType: 'application/json',
      body: JSON.stringify({ payload: { text: 'Hello' } }),
    });
  });

  it('forwards the browser run’s routes (Amendment H1.3) with ULID item IDs', async () => {
    for (const p of [
      '/browser/runs',
      '/browser/runs/01JF00RUN/end',
      '/browser/items/01JF8ZK3QX7ABCDEF0123456789/claim',
      '/browser/items/01JF8ZK3QX7ABCDEF0123456789/posted',
      '/browser/items/01JF8ZK3QX7ABCDEF0123456789/failed',
      '/browser/items/01JF8ZK3QX7ABCDEF0123456789/release',
      '/browser/drafts',
      '/contacts/c1/replied',
    ]) {
      const res = await call('POST', `/api/admin/marketing${p}`, { body: '{"lease_id":"L"}' });
      expect(res.status, p).toBe(200);
      const { echo } = (await res.json()) as { echo: Echo };
      expect(echo.path).toBe(`/admin${p}`);
      expect(echo.body).toBe('{"lease_id":"L"}');
    }
    const res = await call('GET', '/api/admin/marketing/browser/claimable?platform=x');
    const { echo } = (await res.json()) as { echo: Echo };
    expect(`${echo.path}${echo.query}`).toBe('/admin/browser/claimable?platform=x');
  });

  it('forwards PATCH and DELETE, and a GET without a body', async () => {
    for (const method of ['PATCH', 'DELETE', 'GET']) {
      const res = await call(method, '/api/admin/marketing/settings', {
        body: method === 'GET' ? undefined : '{"x":1}',
      });
      const { echo } = (await res.json()) as { echo: Echo };
      expect(echo.method).toBe(method);
      expect(echo.path).toBe('/admin/settings');
      expect(echo.body).toBe(method === 'GET' ? '' : '{"x":1}');
    }
  });

  it('refuses a path outside [A-Za-z0-9/_-] with 400', async () => {
    for (const p of [
      '/queue/a!b',
      '/queue/a.b',
      '/queue/%41',
      '/queue/%2Fx',
      '/queue//x',
      '/a b',
      '/x~y',
    ]) {
      const res = await call('GET', `/api/admin/marketing${p}`);
      expect(res.status, p).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('bad-request');
    }
    // /api/admin/marketing itself (no rest) is refused the same way.
    expect((await call('GET', '/api/admin/marketing')).status).toBe(400);
  });

  it('refuses a body over 64 KB with 400', async () => {
    const big = JSON.stringify({ text: 'x'.repeat(MAX_MARKETING_BODY) });
    const res = await call('POST', '/api/admin/marketing/queue/a/approve', { body: big });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'bad-request', detail: 'body too large' });
    // Just under passes.
    const ok = JSON.stringify({ t: 'x'.repeat(MAX_MARKETING_BODY - 20) });
    expect((await call('POST', '/api/admin/marketing/queue/a/approve', { body: ok })).status).toBe(
      200,
    );
  });

  it('is 502 marketing-down when the binding fails or answers something that isn’t JSON', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const down = await callWith(
      { MARKETING: fake(() => Promise.reject(new Error('connection refused'))) },
      'POST',
      '/api/admin/marketing/kill',
      '{"on":true,"secret":"body-secret"}',
    );
    expect(down.status).toBe(502);
    expect(((await down.json()) as { error: string }).error).toBe('marketing-down');
    for (const c of err.mock.calls) {
      expect(String(c[0])).not.toContain('test-proxy-secret');
      expect(String(c[0])).not.toContain('body-secret');
    }
    err.mockRestore();
    const html = await callWith(
      { MARKETING: fake(() => new Response('<h1>oops</h1>', { status: 500 })) },
      'GET',
      '/api/admin/marketing/summary',
    );
    expect(html.status).toBe(502);
    expect(await html.json()).toEqual({
      error: 'marketing-down',
      detail: 'the marketing Worker answered 500, not JSON',
    });
    // Nothing was logged for the failed change.
    expect(await logRows()).toEqual([]);
  });

  it('passes the marketing Worker’s status and error body through', async () => {
    const res = await callWith(
      {
        MARKETING: fake(() =>
          Response.json(
            { error: 'checks-failed', detail: 'links', reasons: ['a link to another site'] },
            { status: 400 },
          ),
        ),
      },
      'POST',
      '/api/admin/marketing/queue/a/approve',
      '{}',
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'checks-failed',
      detail: 'links',
      reasons: ['a link to another site'],
    });
    expect(await logRows()).toEqual([]);
  });

  it('passes a media image through with its type', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const res = await callWith(
      { MARKETING: fake(() => new Response(png, { headers: { 'Content-Type': 'image/png' } })) },
      'GET',
      '/api/admin/marketing/media/card-34',
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
  });

  it('passes an SVG share card through under a no-script CSP (cards are SVG, R13)', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>card</text></svg>';
    const res = await callWith(
      {
        MARKETING: fake(
          () => new Response(svg, { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' } }),
        ),
      },
      'GET',
      '/api/admin/marketing/media/card-34',
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(res.headers.get('Content-Security-Policy')).toMatch(/default-src 'none'.*sandbox/);
    expect(res.headers.get('Content-Disposition')).toBe('inline; filename="card.svg"');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await res.text()).toBe(svg);
  });

  it("the browser run's own account reaches only Marketing, as role run", async () => {
    const run = await idToken({ sub: 'run', email: 'run@example.com' });
    const res = await call('POST', '/api/admin/marketing/queue/q1/approve', {
      token: run,
      body: '{}',
    });
    expect(res.status).toBe(200);
    const { echo } = (await res.json()) as { echo: Echo };
    expect(echo.role).toBe('run');
    expect(echo.admin).toBe('run@example.com');
    // /api/admin/me says so (the page then shows only the Marketing tab) ...
    const me = await call('GET', '/api/admin/me', { token: run });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ admin: false, role: 'run', email: 'run@example.com' });
    // ... and the rest of the admin API refuses it.
    expect((await call('GET', '/api/admin/races', { token: run })).status).toBe(403);
    // An admin is the owner.
    expect(await (await call('GET', '/api/admin/me')).json()).toMatchObject({
      admin: true,
      role: 'owner',
    });
  });

  it('a run account on ADMIN_EMAILS too is still only the run', async () => {
    const res = await callWith(
      { MARKETING_RUN_EMAILS: 'admin@example.com' },
      'POST',
      '/api/admin/marketing/queue/q1/approve',
      '{}',
    );
    expect(((await res.json()) as { echo: Echo }).echo.role).toBe('run');
  });

  it('logs each change that succeeds (POST, PATCH, DELETE), never a read or its body', async () => {
    await call('GET', '/api/admin/marketing/summary');
    await call('POST', '/api/admin/marketing/queue/q1/skip', { body: '{"reason":"secret text"}' });
    await call('PATCH', '/api/admin/marketing/settings', { body: '{"reddit_mode":"manual"}' });
    await call('DELETE', '/api/admin/marketing/media/old');
    const rows = await logRows();
    expect(rows.map((r) => [r.email, r.action, JSON.parse(r.detail)])).toEqual([
      ['admin@example.com', 'marketing', { method: 'POST', path: '/queue/q1/skip' }],
      ['admin@example.com', 'marketing', { method: 'PATCH', path: '/settings' }],
      ['admin@example.com', 'marketing', { method: 'DELETE', path: '/media/old' }],
    ]);
    expect(JSON.stringify(rows)).not.toContain('secret text');
  });

  it('the Log tab can filter on marketing', async () => {
    await call('POST', '/api/admin/marketing/kill', { body: '{"on":true}' });
    const res = await call('GET', '/api/admin/log?action=marketing');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { entries: Array<{ action: string }>; actions: string[] };
    expect(body.entries.map((e) => e.action)).toEqual(['marketing']);
    expect(body.actions).toContain('marketing');
  });
});
