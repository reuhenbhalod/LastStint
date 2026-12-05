// The event ping's helpers (docs/admin-tracking-spec.md T3): the device class, the referrer's
// domain, one visit per page load, and a sender that never throws and never blocks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CAMPAIGN_MAX,
  campaignFrom,
  deviceClass,
  referrerDomain,
  resetVisitForTests,
  send,
  stripCampaign,
  trackRace,
  trackVisit,
} from './track.js';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120.0 Mobile Safari/537.36';
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 14; SM-X710) Chrome/120.0 Safari/537.36';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36';

describe('deviceClass', () => {
  it('tells phones, tablets and desktops apart', () => {
    expect(deviceClass({ userAgent: IPHONE })).toBe('phone');
    expect(deviceClass({ userAgent: ANDROID_PHONE })).toBe('phone');
    expect(deviceClass({ userAgent: ANDROID_TABLET })).toBe('tablet');
    expect(deviceClass({ userAgent: IPAD })).toBe('tablet');
    // iPadOS asks for the desktop site: a Mac with touch.
    expect(deviceClass({ userAgent: MAC, maxTouchPoints: 5 })).toBe('tablet');
    expect(deviceClass({ userAgent: MAC, maxTouchPoints: 0 })).toBe('desktop');
    expect(deviceClass({ userAgent: WINDOWS })).toBe('desktop');
    expect(deviceClass({})).toBe('desktop');
  });
});

describe('referrerDomain', () => {
  it('keeps the domain only, never this site', () => {
    expect(referrerDomain('', 'laststint.com')).toBeNull();
    expect(referrerDomain('https://laststint.com/eras', 'laststint.com')).toBeNull();
    expect(referrerDomain('https://www.laststint.com/', 'laststint.com')).toBeNull();
    expect(referrerDomain('https://www.Instagram.com/p/abc?x=1', 'laststint.com')).toBe(
      'instagram.com',
    );
    expect(referrerDomain('https://t.co/xyz', 'laststint.com')).toBe('t.co');
    expect(referrerDomain('not a url', 'laststint.com')).toBeNull();
  });
});

describe('campaign codes (laststint-marketing spec §11.1, §11.5)', () => {
  it('pins the same examples as the Worker and the marketing repo', () => {
    for (const ok of ['x-daily-34', 'rd-formulaone-1204', 'em-missedapex']) {
      expect(campaignFrom(`?c=${ok}`), ok).toBe(ok);
    }
    const long = `x-${'a'.repeat(39)}`;
    expect(long).toHaveLength(CAMPAIGN_MAX + 1);
    for (const bad of ['X-daily', 'x-', 'yt-abc', 'x--a', long, 'x-daily_34']) {
      expect(campaignFrom(`?c=${bad}`), bad).toBeNull();
    }
    expect(campaignFrom(`?c=x-${'a'.repeat(38)}`)).toHaveLength(CAMPAIGN_MAX);
  });

  it('reads c among other parameters, and nothing when there is none', () => {
    expect(campaignFrom('?race=abc&c=x-a&view=3d')).toBe('x-a');
    expect(campaignFrom('c=rd-b')).toBe('rd-b');
    expect(campaignFrom('')).toBeNull();
    expect(campaignFrom('?view=3d')).toBeNull();
    expect(campaignFrom('?c=')).toBeNull();
  });

  const fakeHistory = () => {
    const calls: Array<[unknown, string, string | undefined]> = [];
    return {
      calls,
      state: { keep: 1 },
      replaceState(data: unknown, unused: string, url?: string) {
        calls.push([data, unused, url]);
      },
    };
  };

  it('strips c, valid or not, keeping the path, the other parameters, the hash and the state', () => {
    const h = fakeHistory();
    expect(stripCampaign({ href: 'https://laststint.com/eras?x=1&c=x-a&y=2#top' }, h)).toBe(true);
    expect(h.calls).toEqual([[{ keep: 1 }, '', '/eras?x=1&y=2#top']]);
    const h2 = fakeHistory();
    expect(stripCampaign({ href: 'https://laststint.com/?c=NOT_VALID' }, h2)).toBe(true);
    expect(h2.calls).toEqual([[{ keep: 1 }, '', '/']]);
    const h3 = fakeHistory();
    expect(stripCampaign({ href: 'https://laststint.com/admin?c=x-a' }, h3)).toBe(true);
    expect(h3.calls[0]?.[2]).toBe('/admin');
  });

  it('leaves a URL without c alone', () => {
    const h = fakeHistory();
    expect(stripCampaign({ href: 'https://laststint.com/?race=a#b' }, h)).toBe(false);
    expect(h.calls).toEqual([]);
    expect(stripCampaign({ href: 'not a url' }, h)).toBe(false);
  });
});

describe('sending', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let beacon: ReturnType<typeof vi.fn>;
  const store = new Map<string, string>();

  beforeEach(() => {
    resetVisitForTests();
    fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    beacon = vi.fn(() => true);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { userAgent: IPHONE, maxTouchPoints: 5, sendBeacon: beacon });
    vi.stubGlobal('document', { referrer: 'https://t.co/abc' });
    vi.stubGlobal('location', { hostname: 'laststint.com', pathname: '/' });
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    store.set('pitwall:anonId', '11111111-1111-4111-8111-111111111111');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('posts with fetch: keepalive, no credentials, text/plain, after the current task', async () => {
    send({ anonId: 'x', kind: 'start', mode: 'daily', device: 'phone' });
    expect(fetchMock).not.toHaveBeenCalled();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/events');
    expect(init).toMatchObject({
      method: 'POST',
      keepalive: true,
      credentials: 'omit',
      mode: 'cors',
      headers: { 'Content-Type': 'text/plain' },
    });
    expect(JSON.parse(init.body as string)).toEqual({
      anonId: 'x',
      kind: 'start',
      mode: 'daily',
      device: 'phone',
    });
    expect(beacon).not.toHaveBeenCalled();
  });

  it('falls back to sendBeacon with a text/plain blob when fetch throws', async () => {
    fetchMock.mockImplementation(() => {
      throw new Error('no fetch');
    });
    send({ anonId: 'x', kind: 'finish', mode: 'eras', device: 'phone' });
    await flush();
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, blob] = beacon.mock.calls[0] as [string, Blob];
    expect(url).toBe('/api/events');
    expect(blob.type).toBe('text/plain');
  });

  it('never throws, even when both senders throw or fetch rejects', async () => {
    fetchMock.mockImplementation(() => {
      throw new Error('no fetch');
    });
    beacon.mockImplementation(() => {
      throw new Error('no beacon');
    });
    expect(() =>
      send({ anonId: 'x', kind: 'start', mode: 'daily', device: 'phone' }),
    ).not.toThrow();
    await flush();
    fetchMock.mockImplementation(() => Promise.reject(new Error('offline')));
    expect(() => trackRace('start', 'daily')).not.toThrow();
    await flush();
  });

  it('sends the visit once per page load, with the device and the referrer domain', async () => {
    trackVisit('daily');
    trackVisit('daily');
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body).toEqual({
      anonId: '11111111-1111-4111-8111-111111111111',
      kind: 'visit',
      page: 'daily',
      device: 'phone',
      ref: 't.co',
    });
    // No URL, path or user agent.
    expect(JSON.stringify(body)).not.toMatch(/https?:|Mozilla|\//);
  });

  it('a visit carries a valid campaign code from the address bar, never an invalid one', async () => {
    vi.stubGlobal('location', {
      hostname: 'laststint.com',
      pathname: '/',
      search: '?c=x-daily-34',
    });
    trackVisit('daily');
    await flush();
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body).toMatchObject({ kind: 'visit', campaign: 'x-daily-34' });
    resetVisitForTests();
    vi.stubGlobal('location', { hostname: 'laststint.com', pathname: '/', search: '?c=yt-abc' });
    trackVisit('daily');
    await flush();
    const second = JSON.parse((fetchMock.mock.calls[1]?.[1] as RequestInit).body as string);
    expect(second).not.toHaveProperty('campaign');
  });

  it('never sends a visit from the admin page', async () => {
    trackVisit('admin');
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a race ping carries the mode', async () => {
    trackRace('finish', 'gauntlet');
    await flush();
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body).toMatchObject({ kind: 'finish', mode: 'gauntlet', device: 'phone' });
  });
});
