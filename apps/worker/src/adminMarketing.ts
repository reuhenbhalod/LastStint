// The admin page's Marketing tab (laststint-marketing docs/spec.md §11.7, decision D4): a proxy
// to the separate `laststint-marketing` Worker, which owns the approval queue, the platform
// tokens and the only code that posts anywhere. The game holds no platform token: it checks the
// admin's sign-in, then forwards over a Service Binding with a shared secret.
//
//   ANY /api/admin/marketing/<rest>   -> the marketing Worker's /admin/<rest> (same query)
//     requireMarketingUser first (401/403/503 auth-off as every admin route): an admin is role
//     'owner'; the browser run's own account (MARKETING_RUN_EMAILS) is role 'run'
//     503 marketing-off   no MARKETING binding or no MARKETING_PROXY_SECRET (local dev, CI,
//                         before the owner connects it: see wrangler.jsonc)
//     400 bad-request     a path outside [A-Za-z0-9/_-], or a body over 64 KB
//     502 marketing-down  the binding threw, or answered something that isn't JSON (or an image)
//     otherwise           the marketing Worker's status and JSON body, as is
//
// Forwarded headers: Content-Type: application/json, X-Mkt-Proxy-Secret, X-Mkt-Admin (the
// signed-in email) and X-Mkt-Role (owner or run: the marketing Worker refuses owner actions,
// such as approve, to the run). Never the admin's
// Authorization header, cookies or anything else from the browser. Images (GET /admin/media/:key,
// the share-card preview, PNG or SVG) are passed through with their type, under a CSP that
// forbids scripts. A change (POST, PATCH, DELETE)
// that answers 2xx is written to the game's admin log as 'marketing' ({ method, path }; never
// the body, which can hold draft text).

import type { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { requireMarketingUser } from './admin.js';
import { logAdmin } from './adminLog.js';
import type { Env } from './index.js';
import { ApiError } from './runs.js';

export const MARKETING_PREFIX = '/api/admin/marketing';
/** Largest body forwarded. */
export const MAX_MARKETING_BODY = 64 * 1024;
/**
 * The forwarded path (after the prefix): letters, digits, '/', '_' and '-'. Upper case is allowed
 * (the spec's §11.7 said lower case) because the marketing Worker's item IDs are ULIDs, which are
 * upper case. No dots, so no '..'.
 */
const PATH_RE = /^\/[A-Za-z0-9/_-]*$/;
/** Methods that change something: logged when they succeed. */
const CHANGES = ['POST', 'PATCH', 'PUT', 'DELETE'];
/** Image types passed through (media previews; share cards are SVG). */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'];
/** The header names the marketing Worker checks (its spec §4.3). */
export const PROXY_SECRET_HEADER = 'X-Mkt-Proxy-Secret';
export const ADMIN_HEADER = 'X-Mkt-Admin';
/** 'owner' (an ADMIN_EMAILS admin) or 'run' (a MARKETING_RUN_EMAILS account). */
export const ROLE_HEADER = 'X-Mkt-Role';

export function registerAdminMarketing(app: Hono<{ Bindings: Env }>) {
  app.all(`${MARKETING_PREFIX}/*`, async (c) => {
    const who = await requireMarketingUser(c);
    const target = c.env.MARKETING;
    const secret = c.env.MARKETING_PROXY_SECRET;
    if (!target || !secret) {
      throw new ApiError(503, 'marketing-off', 'the marketing Worker is not connected');
    }

    const url = new URL(c.req.url);
    const rest = url.pathname.slice(MARKETING_PREFIX.length);
    if (!PATH_RE.test(rest) || rest.includes('//')) {
      throw new ApiError(400, 'bad-request', 'bad marketing path');
    }
    const method = c.req.method.toUpperCase();
    let body: string | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      const declared = Number(c.req.header('Content-Length') ?? 0);
      if (declared > MAX_MARKETING_BODY) throw new ApiError(400, 'bad-request', 'body too large');
      const text = await c.req.text();
      if (new TextEncoder().encode(text).length > MAX_MARKETING_BODY) {
        throw new ApiError(400, 'bad-request', 'body too large');
      }
      body = text || undefined;
    }

    let res: Response;
    try {
      res = await target.fetch(
        new Request(`https://marketing/admin${rest}${url.search}`, {
          method,
          body,
          headers: {
            'Content-Type': 'application/json',
            [PROXY_SECRET_HEADER]: secret,
            [ADMIN_HEADER]: who.email,
            [ROLE_HEADER]: who.role,
          },
        }),
      );
    } catch (e) {
      // Never the secret or the body in the log.
      console.error(`marketing proxy: ${method} ${rest} failed (${(e as Error)?.message ?? e})`);
      throw new ApiError(502, 'marketing-down', 'the marketing Worker did not answer');
    }

    const type = (res.headers.get('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (method === 'GET' && res.ok && IMAGE_TYPES.includes(type)) {
      return new Response(res.body, {
        status: 200,
        headers: {
          'Content-Type': type,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          // A share card is an SVG (the marketing spec R13): never run its scripts or let it
          // load anything, even when opened directly rather than through <img>.
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          'Content-Disposition': `inline; filename="card.${type === 'image/svg+xml' ? 'svg' : type.slice(6)}"`,
        },
      });
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new ApiError(
        502,
        'marketing-down',
        `the marketing Worker answered ${res.status}, not JSON`,
      );
    }
    if (res.ok && CHANGES.includes(method)) {
      await logAdmin(c.env.DB, who.email, 'marketing', { method, path: rest });
    }
    return c.json(json as object, res.status as ContentfulStatusCode);
  });
}
