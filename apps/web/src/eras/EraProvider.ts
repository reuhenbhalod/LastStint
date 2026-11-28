// An Eras race (docs/laststint-eras-mode-spec.md §9): a load starts an attempt on the Eras API,
// which deals the seed and pins the race file, then loads that file. A reload mid-race picks
// the same attempt back up, so the saved race resumes. Follows the DailyProvider interface the
// game runs on (data/types.ts), like SurvivorProvider.

import { ApiError } from '../api.js';
import type { Daily, DailyProvider } from '../data/types.js';
import { loadRun } from '../state/storage.js';
import { type AttemptResponse, type ErasApi, erasApi } from './api.js';

/** Where the Eras race in progress is saved (useGame's storage key for Eras). */
export const ERAS_RUN_KEY = 'pitwall:eras-race';
/** The attempt that race belongs to, so a reload resumes it instead of starting another. */
export const ERAS_ATTEMPT_KEY = 'pitwall:eras-attempt';
/** Under the server's 24 h (ATTEMPT_TTL_MS), so a kept attempt is never one it has expired. */
const KEEP_MS = 23 * 3600 * 1000;

interface KeptAttempt {
  raceId: string;
  legend: boolean;
  startedAt: number;
  attempt: AttemptResponse;
}

/** The kept attempt for this race, if its saved race is still being played. */
function keptAttempt(raceId: string, legend: boolean, now: number): AttemptResponse | null {
  try {
    const raw = localStorage.getItem(ERAS_ATTEMPT_KEY);
    const kept = raw ? (JSON.parse(raw) as KeptAttempt) : null;
    if (!kept || kept.raceId !== raceId || kept.legend !== legend) return null;
    if (!(now - kept.startedAt < KEEP_MS)) return null;
    const saved = loadRun(ERAS_RUN_KEY);
    if (!saved || saved.date !== `eras:${kept.attempt.attemptId}`) return null;
    // Played through and sent: the next load is a new attempt.
    if (saved.phase === 'results' || saved.submission?.status === 'done') return null;
    return kept.attempt;
  } catch {
    return null;
  }
}

function keepAttempt(kept: KeptAttempt): void {
  try {
    localStorage.setItem(ERAS_ATTEMPT_KEY, JSON.stringify(kept));
  } catch {
    // storage blocked: a reload starts a new attempt, as before
  }
}

/** The race of an attempt, with the attempt it belongs to (for submitting it later). */
export interface EraDaily extends Daily {
  attemptId: string;
  legend: boolean;
  difficulty: AttemptResponse['difficulty'];
  /** The race isn't published: playable on test only (spec §5), shown with a Draft badge. */
  draft: boolean;
  /** The pinned race file's hash, echoed on submit (absent from the mock). */
  modelHash?: string;
}

export class EraProvider implements DailyProvider {
  constructor(
    private readonly raceId: string,
    private readonly legend = false,
    private readonly api: ErasApi = erasApi,
  ) {}

  async today(): Promise<EraDaily> {
    if (!this.raceId) throw new Error('no race to start an attempt on');
    const now = Date.now();
    let attempt = keptAttempt(this.raceId, this.legend, now);
    if (!attempt) {
      attempt = await this.api
        .startAttempt({ raceId: this.raceId, legend: this.legend })
        .catch((e: unknown) => {
          throw friendlyStartError(e);
        });
      keepAttempt({ raceId: this.raceId, legend: this.legend, startedAt: now, attempt });
    }
    const model = await this.api.loadModel(attempt.modelUrl);
    if (model.race.id !== this.raceId) {
      throw new Error(`attempt ${attempt.attemptId} served ${model.race.id}, not ${this.raceId}`);
    }
    return {
      // Unique per attempt: the save slot only restores this attempt's race.
      date: `eras:${attempt.attemptId}`,
      raceId: this.raceId,
      seed: attempt.seed,
      model,
      // Never posted as a daily run: submitted as the attempt (eras/submit.ts).
      source: 'eras',
      // Played as the server replays it: the era's rival and Legend's safety cars.
      run: { rivalPolicy: attempt.difficulty.rivalPolicy, legend: this.legend },
      attemptId: attempt.attemptId,
      legend: this.legend,
      difficulty: attempt.difficulty,
      draft: attempt.draft === true,
      ...(attempt.modelHash ? { modelHash: attempt.modelHash } : {}),
    };
  }
}

/**
 * The error a refused attempt shows. A race taken down in production (`403 race-unpublished`,
 * for example to fix it) reads as plain words rather than the server's code; anything else is
 * passed on as it is.
 */
export function friendlyStartError(e: unknown): unknown {
  if (e instanceof ApiError && e.code === 'race-unpublished') {
    return new Error('This race isn’t available yet.');
  }
  return e;
}

/** The Eras attempt a loaded race belongs to, or null if it isn't one. */
export function eraDailyOf(daily: Daily | null): EraDaily | null {
  if (!daily || daily.source !== 'eras') return null;
  const d = daily as Partial<EraDaily>;
  return typeof d.attemptId === 'string' && d.difficulty ? (daily as EraDaily) : null;
}
