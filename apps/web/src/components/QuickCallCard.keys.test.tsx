// @vitest-environment jsdom
// Found in the bug hunt (Nov 28): the quick call card's number keys listen on window with no check of modifiers or
// of where the key was typed. Ctrl/Cmd+3 (switch to browser tab 3) or a digit typed into a
// text field answers the call, here "Box now".
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { QuickCall } from '../game/quickCalls.js';
import { QuickCallCard } from './QuickCallCard.js';

const call: QuickCall = {
  lap: 20,
  from: 'Engineer',
  kind: 'quick',
  text: 'Box now?',
  options: [
    { id: 'stay', label: 'Stay out', call: null },
    { id: 'push', label: 'Push', call: { lap: 21, kind: 'mode', key: 'pace', value: 'push' } },
    { id: 'box', label: 'Box now', call: { lap: 21, kind: 'pit', compound: 'HARD' } },
  ],
};

function setup() {
  const onAnswer = vi.fn();
  render(<QuickCallCard call={call} ms={60_000} onAnswer={onAnswer} onTimeout={() => {}} />);
  return onAnswer;
}

describe('quick call keys', () => {
  it('ignores Ctrl/Cmd + a number (a browser shortcut)', () => {
    const onAnswer = setup();
    fireEvent.keyDown(window, { key: '3', metaKey: true });
    fireEvent.keyDown(window, { key: '3', ctrlKey: true });
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('ignores a digit typed into a text field', () => {
    const onAnswer = setup();
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: '3' });
    expect(onAnswer).not.toHaveBeenCalled();
  });
});
