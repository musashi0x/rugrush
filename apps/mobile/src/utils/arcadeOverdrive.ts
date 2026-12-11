import type { ArcadeOverdriveTier } from '../types/api';
import { pirateTheme } from '../theme/pirateTheme';

const { colors } = pirateTheme;

export const ARCADE_BASE_POINTS = 50;
export const ARCADE_SNAP_CALL_SECONDS = 3;
export const ARCADE_SNAP_CALL_MULTIPLIER = 1.25;

export interface ArcadeOverdriveVisual {
  tier: ArcadeOverdriveTier;
  label: string;
  shortLabel: string;
  multiplier: number;
  guessSeconds: number;
  accentColor: string;
  glowColor: string;
  isFever: boolean;
  isOverdrive: boolean;
  intensity: number; // 0..1 visual intensity ramp
}

export function getArcadeOverdrive(streak: number): ArcadeOverdriveVisual {
  const safe = Number.isFinite(streak) && streak > 0 ? Math.floor(streak) : 0;
  if (safe >= 8) {
    return {
      tier: 'RUG_GOD',
      label: 'RUG GOD',
      shortLabel: '5× RUG GOD',
      multiplier: 5,
      guessSeconds: 5,
      accentColor: '#FF4D9D',
      glowColor: 'rgba(255, 51, 88, 0.34)',
      isFever: true,
      isOverdrive: true,
      intensity: 1,
    };
  }
  if (safe >= 5) {
    return {
      tier: 'OVERDRIVE',
      label: 'OVERDRIVE',
      shortLabel: '3× OVERDRIVE',
      multiplier: 3,
      guessSeconds: 6,
      accentColor: '#FF6B2C',
      glowColor: 'rgba(255, 107, 44, 0.3)',
      isFever: true,
      isOverdrive: true,
      intensity: 0.8,
    };
  }
  if (safe >= 3) {
    return {
      tier: 'FEVER',
      label: 'FEVER',
      shortLabel: '2× FEVER',
      multiplier: 2,
      guessSeconds: 7,
      accentColor: colors.treasureGold,
      glowColor: 'rgba(255, 184, 0, 0.25)',
      isFever: true,
      isOverdrive: false,
      intensity: 0.55,
    };
  }
  if (safe === 2) {
    return {
      tier: 'HEATING_UP',
      label: 'HEATING UP',
      shortLabel: '1.5× HOT',
      multiplier: 1.5,
      guessSeconds: 8,
      accentColor: '#FFD15C',
      glowColor: 'rgba(255, 209, 92, 0.16)',
      isFever: false,
      isOverdrive: false,
      intensity: 0.3,
    };
  }
  if (safe === 1) {
    return {
      tier: 'WARM',
      label: 'WARM',
      shortLabel: '1.25×',
      multiplier: 1.25,
      guessSeconds: 9,
      accentColor: colors.seaDevilEmerald,
      glowColor: 'rgba(0, 229, 160, 0.12)',
      isFever: false,
      isOverdrive: false,
      intensity: 0.15,
    };
  }
  return {
    tier: 'NORMAL',
    label: 'NORMAL',
    shortLabel: '1×',
    multiplier: 1,
    guessSeconds: 10,
    accentColor: colors.ivory,
    glowColor: 'transparent',
    isFever: false,
    isOverdrive: false,
    intensity: 0,
  };
}

/**
 * The Arcade prompt. Each round shows a fresh 30-candle chart and asks about the next one, so
 * the prompt counts rounds in the current run instead of naming a candle. A hit is counted as
 * soon as it lands, so while its win banner shows `hitsThisRun` already includes that round.
 * When resuming a streak from an earlier visit, `activeStreak` keeps the round number aligned.
 */
export function arcadePrompt(
  hitsThisRun: number,
  showingWin: boolean,
  practice = false,
  activeStreak = 0,
): string {
  const safeStreak = Number.isFinite(activeStreak) && activeStreak > 0 ? Math.floor(activeStreak) : 0;
  const round = showingWin
    ? Math.max(1, hitsThisRun, safeStreak)
    : Math.max(hitsThisRun, safeStreak) + 1;
  // A guest's run is a demo: free, and never scored
  return `${practice ? 'Demo' : 'Round'} ${round} · Next candle: higher or lower?`;
}

export function formatMultiplier(mult: number): string {
  return `${Number(mult.toFixed(2))}×`;
}

export function computeExpectedPoints(params: {
  streak: number;
  hasSeekerSgt: boolean;
  snapActive: boolean;
}): number {
  const tier = getArcadeOverdrive(params.streak);
  const speed = params.snapActive ? ARCADE_SNAP_CALL_MULTIPLIER : 1;
  const preSgt = Math.round(ARCADE_BASE_POINTS * tier.multiplier * speed);
  return preSgt * (params.hasSeekerSgt ? 2 : 1);
}
