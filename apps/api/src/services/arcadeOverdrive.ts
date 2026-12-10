import type { ArcadeOverdriveTier } from '../types';

export const ARCADE_BASE_POINTS = 50;
export const ARCADE_SNAP_CALL_WINDOW_MS = 3_000;
export const ARCADE_SNAP_CALL_SECONDS = 3;
export const ARCADE_SNAP_CALL_MULTIPLIER = 1.25;

export interface ArcadeOverdriveConfig {
  tier: ArcadeOverdriveTier;
  label: string;
  multiplier: number;
  guessSeconds: number;
}

/**
 * Resolves the Arcade Overdrive tier from the player's active winning streak
 * heading into the round. Higher streaks ramp the score multiplier up to 5x
 * while compressing the countdown clock from 10s down to 5s.
 */
export function getArcadeOverdriveConfig(streak: number): ArcadeOverdriveConfig {
  const safeStreak = Number.isFinite(streak) && streak > 0 ? Math.floor(streak) : 0;
  if (safeStreak >= 8) {
    return { tier: 'RUG_GOD', label: 'RUG GOD', multiplier: 5, guessSeconds: 5 };
  }
  if (safeStreak >= 5) {
    return { tier: 'OVERDRIVE', label: 'OVERDRIVE', multiplier: 3, guessSeconds: 6 };
  }
  if (safeStreak >= 3) {
    return { tier: 'FEVER', label: 'FEVER', multiplier: 2, guessSeconds: 7 };
  }
  if (safeStreak === 2) {
    return { tier: 'HEATING_UP', label: 'HEATING UP', multiplier: 1.5, guessSeconds: 8 };
  }
  if (safeStreak === 1) {
    return { tier: 'WARM', label: 'WARM', multiplier: 1.25, guessSeconds: 9 };
  }
  return { tier: 'NORMAL', label: 'NORMAL', multiplier: 1, guessSeconds: 10 };
}

export interface ArcadeScoreBreakdown {
  preSgtPoints: number;
  pointsAwarded: number;
  streakMultiplier: number;
  snapCall: boolean;
}

export function computeArcadeRoundScore(params: {
  isCorrect: boolean;
  streakBeforeRound: number;
  elapsedMs: number;
  hasSgt: boolean;
}): ArcadeScoreBreakdown {
  const config = getArcadeOverdriveConfig(params.streakBeforeRound);
  const snapCall =
    params.isCorrect &&
    Number.isFinite(params.elapsedMs) &&
    params.elapsedMs >= 0 &&
    params.elapsedMs <= ARCADE_SNAP_CALL_WINDOW_MS;

  if (!params.isCorrect) {
    return {
      preSgtPoints: 0,
      pointsAwarded: 0,
      streakMultiplier: config.multiplier,
      snapCall: false,
    };
  }

  const speedFactor = snapCall ? ARCADE_SNAP_CALL_MULTIPLIER : 1;
  const preSgtPoints = Math.round(ARCADE_BASE_POINTS * config.multiplier * speedFactor);
  const sgtMultiplier = params.hasSgt ? 2 : 1;

  return {
    preSgtPoints,
    pointsAwarded: preSgtPoints * sgtMultiplier,
    streakMultiplier: config.multiplier,
    snapCall,
  };
}
