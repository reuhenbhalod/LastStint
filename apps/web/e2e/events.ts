// The event pings the game posts (docs/admin-tracking-spec.md T3), as the browser sent them:
// read from the requests themselves, so whatever answers them (a mock's 404, an offline route)
// doesn't matter, as it doesn't to the game.
import type { Page } from '@playwright/test';

export interface SentPing {
  anonId: string;
  kind: 'visit' | 'start' | 'finish' | 'call' | 'resume';
  mode?: string;
  page?: string;
  device: string;
  ref?: string;
  campaign?: string;
}

/** Start recording /api/events posts (call before the page opens). */
export function recordPings(page: Page) {
  const pings: SentPing[] = [];
  const raw: Array<{ body: string; contentType: string | undefined }> = [];
  page.on('request', (req) => {
    if (req.method() !== 'POST' || !new URL(req.url()).pathname.endsWith('/api/events')) return;
    const body = req.postData() ?? '';
    raw.push({ body, contentType: req.headers()['content-type'] });
    try {
      pings.push(JSON.parse(body) as SentPing);
    } catch {
      // not a ping
    }
  });
  return {
    pings,
    raw,
    /** Starts and finishes, in order (calls and resumes are in calls()). */
    races: () =>
      pings
        .filter((p) => p.kind === 'start' || p.kind === 'finish')
        .map((p) => `${p.kind}:${p.mode}`),
    /** Calls (a decision answered) and resumes, in order. */
    calls: () =>
      pings
        .filter((p) => p.kind === 'call' || p.kind === 'resume')
        .map((p) => `${p.kind}:${p.mode}`),
  };
}
