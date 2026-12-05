// Worker tests run inside workerd with a local D1 (Implementation Plan, "Testing": Worker).
import { generateKeyPairSync } from 'node:crypto';
import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(__dirname, 'migrations'));
  // A signing key standing in for Google's (sign-in tests): the Worker trusts its public half.
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pub = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };
  const priv = { ...privateKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256' };
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            CACHE_SECONDS: '0',
            GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
            // The Google path (tests sign their own Google tokens); Auth0 tests set their own.
            AUTH0_DOMAIN: '',
            AUTH0_CLIENT_ID: '',
            GOOGLE_JWKS: JSON.stringify({ keys: [pub] }),
            TEST_GOOGLE_PRIVATE_JWK: JSON.stringify(priv),
            ADMIN_EMAILS: 'Admin@Example.com, other@example.com',
            // Survivor tests deal from two bundled races: Spain 2020 (the real calls win: VER
            // holds BOT) and Canada 2022 (they lose: SAI P2 behind VER).
            SURVIVOR_POOL: JSON.stringify({ 'spain-2020': [85579], 'canada-2022': [592] }),
            // Versus rooms at test speed: short laps, picks, calls and waits.
            VERSUS_LAP_MS: '15',
            VERSUS_PICK_MS: '3000',
            VERSUS_CALL_MS: '300',
            VERSUS_BATTLE_MS: '300',
            VERSUS_RECONNECT_MS: '400',
            VERSUS_REVEAL_MS: '10',
            // The Marketing tab's proxy (src/adminMarketing.ts): the secret it forwards.
            MARKETING_PROXY_SECRET: 'test-proxy-secret',
            // The browser run's own account: the Marketing tab only, as role 'run'.
            MARKETING_RUN_EMAILS: 'run@example.com',
          },
          // A stand-in for the marketing Worker's Service Binding (wrangler.jsonc keeps the real
          // one commented out): /admin/summary answers a summary; anything else echoes what
          // arrived (method, path, query, the headers it may read, body), so the tests check
          // exactly what the proxy forwards.
          serviceBindings: {
            MARKETING: async (request: Request) => {
              const url = new URL(request.url);
              if (url.pathname === '/admin/summary') {
                return Response.json({ today_pt: '2026-12-04', killSwitch: false, pending: 2 });
              }
              const body = await request.text();
              return Response.json({
                echo: {
                  method: request.method,
                  host: url.host,
                  path: url.pathname,
                  query: url.search,
                  secret: request.headers.get('X-Mkt-Proxy-Secret'),
                  admin: request.headers.get('X-Mkt-Admin'),
                  role: request.headers.get('X-Mkt-Role'),
                  authorization: request.headers.get('Authorization'),
                  cookie: request.headers.get('Cookie'),
                  contentType: request.headers.get('Content-Type'),
                  body,
                },
              });
            },
          },
        },
      }),
    ],
    test: {
      setupFiles: ['./test/setup.ts'],
      testTimeout: 60_000,
    },
  };
});
