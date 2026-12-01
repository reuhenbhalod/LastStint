// @vitest-environment jsdom
// The results screen's dropdown of every smaller call (owner, Nov 30 2026): the question, your
// answer and its grade; "Grading…" until the grade is in.
import type { MomentGrade } from '@laststint/sim';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SmallCall } from '../game/smallCalls.js';
import { AllCalls } from './ResultScreen.js';

const calls: SmallCall[] = [
  {
    id: 'c0',
    lap: 12,
    at: 11,
    before: 2,
    text: 'Tyres are going. Box?',
    from: 'VER',
    options: [
      { id: 'box', label: 'Box now', decisions: [{ lap: 12, kind: 'pit', compound: 'HARD' }] },
      { id: 'stay', label: 'Stay out', decisions: [] },
    ],
    chosen: 'stay',
  },
  {
    id: 'c1',
    lap: 20,
    at: 19,
    before: 3,
    text: 'Your call',
    from: 'You',
    options: [
      { id: 'call', label: 'Pace: push', decisions: [] },
      { id: 'none', label: 'No change', decisions: [] },
    ],
    chosen: 'call',
  },
];

const grade: MomentGrade = {
  lap: 11,
  best: 'box',
  samples: 100,
  options: [
    { id: 'box', probability: 0.62, band: 'green' },
    { id: 'stay', probability: 0.41, band: 'orange' },
  ],
} as unknown as MomentGrade;

describe('all your calls', () => {
  it('lists every call with its grade, or that it is still grading', () => {
    render(<AllCalls calls={calls} grades={{ c0: grade }} />);
    expect(screen.getByText('Every call you made (2)')).toBeTruthy();
    expect(screen.getByText('Tyres are going. Box?')).toBeTruthy();
    expect(screen.getByText('Stay out')).toBeTruthy();
    expect(screen.getByText('Costly')).toBeTruthy();
    expect(screen.getByText('41% chance · best: Box now 62%')).toBeTruthy();
    // The panel call: still grading.
    expect(screen.getByText('Pace: push')).toBeTruthy();
    expect(screen.getByText('Grading…')).toBeTruthy();
    expect(screen.getByText(/Grading 1 of 2/)).toBeTruthy();
  });

  it('shows nothing when no small calls were made', () => {
    const { container } = render(<AllCalls calls={[]} grades={{}} />);
    expect(container.textContent).toBe('');
  });
});
