import { describe, expect, it } from 'vitest';
import {
  type RecentPlayer,
  countryName,
  deviceName,
  filterRecent,
  referrerName,
  share,
  shortId,
  sinceText,
  trackingLine,
} from './overview.js';

describe('Overview helpers', () => {
  it('the funnel shares, with a zero step', () => {
    expect(share(2, 3)).toBe('67%');
    expect(share(0, 3)).toBe('0%');
    expect(share(0, 0)).toBe('—');
    expect(share(3, 3)).toBe('100%');
  });

  it('a country name, with the code; unknown and other; a bad code falls back', () => {
    expect(countryName('GB')).toBe('United Kingdom (GB)');
    expect(countryName('unknown')).toBe('Unknown');
    expect(countryName('other')).toBe('Other');
    expect(countryName('ZZZ')).toBe('ZZZ');
    expect(referrerName('direct')).toBe('Direct or unknown');
    expect(referrerName('t.co')).toBe('t.co');
    expect(deviceName('desktop')).toBe('Computer');
  });

  it('the since line and the tracking line', () => {
    expect(sinceText('2026-11-05', '2026-11-20')).toBe('since 20 Nov 2026');
    expect(sinceText('2026-11-25', '2026-11-20')).toBeUndefined();
    expect(sinceText('2026-11-25', null)).toBe('not tracked yet');
    expect(trackingLine('2026-11-05')).toBe(
      'UTC days. Visits and the funnel are counted from 5 Nov 2026; plays before then come from stored runs.',
    );
    expect(trackingLine(null)).toMatch(/start with the first visit after this update/);
  });

  it('the short ID and the recent-player filter', () => {
    expect(shortId('0123456789abcdef')).toBe('01234567');
    const p = (key: string, account: boolean) => ({ key, account }) as RecentPlayer;
    const list = [p('a', true), p('b', false), p('c', false)];
    expect(filterRecent(list, 'all').map((x) => x.key)).toEqual(['a', 'b', 'c']);
    expect(filterRecent(list, 'account').map((x) => x.key)).toEqual(['a']);
    expect(filterRecent(list, 'anonymous').map((x) => x.key)).toEqual(['b', 'c']);
  });
});
