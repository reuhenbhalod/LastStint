// Found in the bug hunt (Nov 28): between Gauntlet rounds a retired car read as placed
// ("BOT P18"), because the classification order lists retired cars too.
import { describe, expect, it } from 'vitest';
import { roundFinish } from './Survivor.js';

const order = ['VER', 'HAM', 'LEC', 'BOT'];

describe('the Gauntlet round finish line', () => {
  it('places the cars that finished', () => {
    expect(roundFinish({ order, finishers: order }, 'HAM', 'VER')).toBe('HAM P2, VER P1');
  });

  it('says out for a car that retired, the player or the rival', () => {
    const finishers = ['VER', 'HAM', 'LEC'];
    expect(roundFinish({ order, finishers }, 'BOT', 'VER')).toBe('BOT out, VER P1');
    expect(roundFinish({ order, finishers }, 'HAM', 'BOT')).toBe('HAM P2, BOT out');
  });
});
