// The identity of a race model: SHA-256 (hex) of its canonical JSON. The Worker and the
// schedule script both use this, so a scheduled day pins exactly the model it was given.

export async function modelHash(model: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(model));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Whether two secrets are equal, in time that doesn't depend on where they differ: both are
 * hashed first (so their lengths don't leak either), then every byte is compared.
 */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const p = new Uint8Array(x);
  const q = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < p.length; i++) diff |= (p[i] as number) ^ (q[i] as number);
  return diff === 0;
}
