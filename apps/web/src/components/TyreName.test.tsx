// @vitest-environment jsdom
// Found in the bug hunt (Nov 28): in a race with one dry tyre (no compound rule), the team
// radio's boxing line, the car panel, the pit card and the pit call's buttons called the dry
// tyre by its compound ("Mediums") while the badges said "D / Dry". They all name it through
// useTyreName and TyreLetter now.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RaceEraContext, type RaceEraLook, TODAY_LOOK } from '../eras/RaceEraContext.js';
import { TyreLetter, useTyreName } from './TyreBadge.js';

const SINGLE: RaceEraLook = { ...TODAY_LOOK, tyres: 'single-dry' };

function Named({ compound }: { compound: string }) {
  const name = useTyreName();
  return (
    <span>
      <TyreLetter compound={compound} />
      <span data-testid="name">{name(compound)}</span>
    </span>
  );
}

function shown(look: RaceEraLook, compound: string) {
  const { unmount } = render(
    <RaceEraContext.Provider value={look}>
      <Named compound={compound} />
    </RaceEraContext.Provider>,
  );
  const out = {
    name: screen.getByTestId('name').textContent,
    letter: document.querySelector('.tyre')?.textContent,
  };
  unmount();
  return out;
}

describe('the dry tyre of a single-dry race', () => {
  it('is "Dry" with a D, whatever its compound', () => {
    expect(shown(SINGLE, 'MEDIUM')).toEqual({ name: 'Dry', letter: 'D' });
    expect(shown(SINGLE, 'HARD')).toEqual({ name: 'Dry', letter: 'D' });
  });

  it('keeps wet tyres named, and compounds in every other race', () => {
    expect(shown(SINGLE, 'WET').name).not.toBe('Dry');
    expect(shown(TODAY_LOOK, 'MEDIUM')).toEqual({ name: 'Mediums', letter: 'M' });
  });
});
