import type { BlitzDurationSeconds } from '../types/api';

/** The round lengths a player can pick for a Blitz call, shortest first (the API accepts each). */
export const BLITZ_DURATION_OPTIONS: readonly BlitzDurationSeconds[] = [5, 15, 30];

/** The middle option: long enough for the price to move, short enough to stay a quick call. */
export const DEFAULT_BLITZ_DURATION_SECONDS: BlitzDurationSeconds = 15;
