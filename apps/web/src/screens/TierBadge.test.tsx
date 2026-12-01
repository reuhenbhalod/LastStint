// @vitest-environment jsdom
// The Gauntlet ramp (docs/gauntlet-ramp-spec.md): the next race's tier and what its rival does,
// and the dealt rival reaching the race the game plays.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SurvivorProvider } from '../data/provider.js';
import { liveOptions } from '../state/session.js';
import { TierBadge } from './Survivor.js';

describe('TierBadge', () => {
  it('shows the tier and its rival', () => {
    render(
      <TierBadge
        current={{ round: 7, raceId: 'spain-2020', seed: 1, tier: 3, rivalPolicy: 'smart' }}
      />,
    );
    expect(screen.getByTestId('gauntlet-tier').textContent).toBe('Tier 3 of 4');
    expect(screen.getByText(/overcuts a stop it lets go/)).toBeTruthy();
  });

  it('reads an older server’s race as tier 1, standard rival', () => {
    render(<TierBadge current={{ round: 1, raceId: 'spain-2020', seed: 1 }} />);
    expect(screen.getByTestId('gauntlet-tier').textContent).toBe('Tier 1 of 4');
    expect(screen.getByText(/when its own stop is close/)).toBeTruthy();
  });
});

describe('SurvivorProvider', () => {
  it('plays the dealt rival, as the server replays the round', async () => {
    const smart = await new SurvivorProvider('r', 7, 'spain-2020', 1, 'smart').today();
    expect(liveOptions(smart)).toEqual({ rivalPolicy: 'smart' });
    const standard = await new SurvivorProvider('r', 1, 'spain-2020', 1).today();
    expect(standard.run).toBeUndefined();
    expect(liveOptions(standard)).toEqual({});
  });
});
