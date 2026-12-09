// The player ID (docs/api.md step 1): a UUID made on first visit and kept in localStorage.
// Signing in with Google swaps it for the account's player ID, so every signed-in browser plays
// as the same player (feedback spec D3); signing out starts a fresh anonymous ID. Storage being
// unavailable just means a new ID per visit.

const KEY = 'pitwall:anonId';

/** A v4 UUID. crypto.randomUUID exists only on secure (https) pages, so a plain-http page
 *  (a phone testing the dev server over Wi-Fi) builds one from getRandomValues instead. */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function anonId(): string {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return saved;
    const id = newId();
    localStorage.setItem(KEY, id);
    return id;
  } catch {
    return newId();
  }
}

/** Play as the signed-in account from now on. */
export function adoptPlayerId(id: string): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // storage blocked: the account applies to this page only
  }
}

/** Sign out: forget the account's ID and start a new anonymous one. */
export function resetPlayerId(): void {
  try {
    localStorage.setItem(KEY, newId());
  } catch {
    // nothing stored to forget
  }
}

/** The player's local calendar date (a daily changes at the player's own midnight). */
export function localDate(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
