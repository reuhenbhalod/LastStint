/**
 * The answer a key press picks on a call card: 1-9 for the card's options. None when a modifier
 * is held (Ctrl/Cmd+number switches browser tabs) or the key was typed into a field, so the
 * shortcut never answers a call by accident.
 */
export function answerKey(e: KeyboardEvent): number | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const t = e.target as HTMLElement | null;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return null;
  const n = Number(e.key);
  return Number.isInteger(n) && n >= 1 && n <= 9 ? n : null;
}
