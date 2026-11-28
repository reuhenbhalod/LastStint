// Found in the bug hunt (Nov 28): rounding on the Eras results panel and the rewrite line.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EraResultsPanel, type ErasResultInfo, rewriteShareLine } from './EraResults.js';
import { eraById, eraRace } from './catalog.js';
import { attemptResult } from './erasFixture.js';

const info: ErasResultInfo = {
  era: eraById(9) as NonNullable<ReturnType<typeof eraById>>,
  race: eraRace('abu-dhabi-2021') as NonNullable<ReturnType<typeof eraRace>>,
  legend: false,
  difficulty: {
    accuracyThreshold: 80,
    information: 'full',
    rivalPolicy: 'standard',
    decisionTimerSeconds: 45,
  },
  stats: null,
  onNewAttempt: () => {},
};

describe('Eras results rounding', () => {
  it('never shows the accuracy at the threshold while saying it fell "0% short"', () => {
    // The server sends the unrounded mean of the decision accuracies (sim evaluate.ts).
    const result = attemptResult({
      accuracy: 79.96,
      stars: { result: true, strategist: false, mastery: false },
    });
    const html = renderToStaticMarkup(
      createElement(EraResultsPanel, {
        sub: { status: 'eras-done', result },
        model: null,
        info,
        onRetry: () => {},
      }),
    );
    // Was "80%" then "★2 needs 80: 0% short".
    expect(html).not.toContain('0% short');
    expect(html).toContain('79.9%');
    expect(html).toContain('0.1% short');
  });

  it('does not say "Only 50%" for a rewrite share that rounds to half', () => {
    expect(rewriteShareLine({ players: 1000, rewrites: 496, share: 0.496 })).not.toMatch(
      /^Only 50%/,
    );
  });
});
