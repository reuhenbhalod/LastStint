// @vitest-environment jsdom
// Found in the bug hunt (Nov 28): an Eras race never resumes after a reload. useGame saves the run under
// ERAS_RUN_KEY with date `eras:<attemptId>`, but every page load's EraProvider.today() starts a
// NEW attempt (POST /api/eras/attempts always inserts one, with a fresh seed), so
// GameSession.restore never matches and the player is back on the intro card of a new race.
import { renderHook, waitFor } from '@testing-library/react';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { useGame } from '../game/useGame.js';
import { loadRun } from '../state/storage.js';
import { EraProvider } from './EraProvider.js';
import { ERAS_RUN_KEY } from './EraRace.js';
import { mockErasApi } from './mockErasApi.js';

const grader = { hits: () => new Promise<number[]>(() => {}) };

describe('Eras reload mid-race', () => {
  it('resumes the attempt in progress after a reload', async () => {
    localStorage.clear();
    // One provider per mount, as EraRace's useMemo makes it.
    const p1 = new EraProvider('abu-dhabi-2021', false, mockErasApi);
    const first = renderHook(() => useGame(p1, grader, ERAS_RUN_KEY, mockErasApi));
    await waitFor(() => expect(first.result.current.state).not.toBeNull());
    act(() => first.result.current.start());
    expect(first.result.current.state?.phase).toBe('planning');
    const saved = loadRun(ERAS_RUN_KEY);
    expect(saved?.phase).toBe('planning');
    first.unmount();

    // The reload: a fresh provider (EraRace builds one per mount), same race.
    const p2 = new EraProvider('abu-dhabi-2021', false, mockErasApi);
    const second = renderHook(() => useGame(p2, grader, ERAS_RUN_KEY, mockErasApi));
    await waitFor(() => expect(second.result.current.state).not.toBeNull());
    expect(second.result.current.daily?.date).toBe(saved?.date);
    expect(second.result.current.state?.phase).toBe('planning');
  });
});
