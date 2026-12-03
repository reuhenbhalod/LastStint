// The admin tabs' shared bits: an error or note line, and a hook that runs a change and reports
// how it went. The layout pieces (PageHeader, Section, Tile, tables) are in kit.tsx.

import { useCallback, useState } from 'react';
import { errorText } from './tickets.js';

export function ErrorLine({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p className="m-0 rounded-lg border border-[var(--box)] bg-[color-mix(in_srgb,var(--box)_12%,transparent)] px-3 py-2 text-[14px]">
      {text}
    </p>
  );
}

export function NoteLine({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p className="m-0 rounded-lg border border-[var(--you)] bg-[color-mix(in_srgb,var(--you)_12%,transparent)] px-3 py-2 text-[14px]">
      {text}
    </p>
  );
}

// Tile and Heading live in kit.tsx (docs/admin-tracking-spec.md T5); re-exported for older imports.
export { Heading, Tile } from './kit.js';

/**
 * Run a change: busy while it runs, then its note (or the error), then `after` (a reload).
 * The change returns the note to show.
 */
export function useAction(after?: () => Promise<void> | void) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (f: () => Promise<string>) => {
      setBusy(true);
      setNote(null);
      setError(null);
      try {
        setNote(await f());
        await after?.();
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    [after],
  );
  return { busy, note, error, setError, run };
}
