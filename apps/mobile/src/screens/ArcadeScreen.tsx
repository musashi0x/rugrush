import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Burst } from '../components/art/Burst';
import { ScrollCard } from '../components/art/ScrollCard';
import { Sprite } from '../components/art/Sprite';
import { SealedCandles } from '../components/charts/SealedCandles';
import { formatChartPrice } from '../components/charts/chartData';
import { ChartProof } from '../components/ChartProof';
import { CoinGeckoAttribution } from '../components/CoinGeckoAttribution';
import { FuseTimer } from '../components/FuseTimer';
import { SwipeCard, type SwipeCardHandle } from '../components/SwipeCard';
import { ChunkyButton, DuelBar, GhostButton } from '../components/ui/Buttons';
import { HudStat, LedgerRow, ScreenHeader } from '../components/ui/Hud';
import {
  NextArrowIcon,
  RefreshIcon,
  SoundOffIcon,
  SoundOnIcon,
} from '../components/ui/PirateIcons';
import {
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { ApiError, apiClient } from '../services/apiClient';
import {
  clearArcadeSession,
  loadArcadeSession,
  saveArcadeSession,
} from '../services/arcadeSession';
import {
  isSfxMuted,
  loadSfxMuted,
  playArcadeSfx,
  playSmallButtonTap,
  setSfxMuted,
  triggerHeartbeatHaptic,
  triggerJitterHaptic,
  triggerRugHaptic,
  triggerSlamHaptic,
  triggerWinHaptic,
  warmupArcadeSfx,
} from '../services/arcadeSfx';
import { chartProofLink, realChartScale } from '../services/chartProof';
import { describeError } from '../services/errors';
import { playResultStinger } from '../services/music';
import { serverNow } from '../services/serverClock';
import { pirateTheme } from '../theme/pirateTheme';
import type {
  ArcadeGuessResponse,
  ArcadeRoundResponse,
  Direction,
} from '../types/api';
import {
  ARCADE_SNAP_CALL_SECONDS,
  arcadePrompt,
  computeExpectedPoints,
  formatMultiplier,
  getArcadeOverdrive,
} from '../utils/arcadeOverdrive';
import { formatMovePct, formatPoints } from '../utils/format';

export const ARCADE_ROUND_SECONDS = 10;
const WIN_AUTO_ADVANCE_MS = 1850;
const LOSS_MODAL_DELAY_MS = 560;
const SNAP_WINDOW_MS = ARCADE_SNAP_CALL_SECONDS * 1000;

type ArcadePhase =
  | 'LOADING'
  | 'PLAYING'
  | 'SUBMITTING'
  | 'REVEALING'
  | 'WIN_BANNER'
  | 'LOSS_SUMMARY'
  | 'TIMED_OUT'
  | 'ERROR';

export interface ArcadeRevealSummary {
  pctChange: number;
  formattedPct: string;
  isPositiveMove: boolean;
  entryPriceText: string;
  nextPriceText: string;
}

export function appendUncreditedRound(
  existing: string[],
  roundId: string,
  credited: boolean,
): string[] {
  if (credited) return existing;
  if (existing.includes(roundId)) return existing;
  return [...existing, roundId];
}

export function computeArcadeRevealSummary(
  entryClosePrice: number,
  nextClosePrice: number,
  serverPctChange?: number,
): ArcadeRevealSummary {
  const pct =
    typeof serverPctChange === 'number' &&
    Number.isFinite(serverPctChange) &&
    // A rounded server value of 0 for a candle that did move is not trusted
    (serverPctChange !== 0 || nextClosePrice === entryClosePrice)
      ? serverPctChange
      : entryClosePrice > 0
        ? ((nextClosePrice - entryClosePrice) / entryClosePrice) * 100
        : 0;
  return {
    pctChange: Number(pct.toFixed(4)),
    // Never "0.00%" for a candle that moved: tiny moves get more decimals
    formattedPct: formatMovePct(pct),
    isPositiveMove: nextClosePrice >= entryClosePrice,
    entryPriceText: formatChartPrice(entryClosePrice),
    nextPriceText: formatChartPrice(nextClosePrice),
  };
}

export interface ArcadeScreenProps {
  auth?: UseMwaAuthReturn;
  onNavigateToConnect?: () => void;
  onNavigateToLeaderboard?: () => void;
}

interface FloatingPointsPop {
  seq: number;
  points: number;
  snapCall: boolean;
  multiplier: number;
  accentColor: string;
}

interface TierUpCallout {
  seq: number;
  label: string;
  sublabel: string;
  color: string;
}

interface RunStats {
  wins: number;
  points: number;
  peakStreak: number;
}

function ArcadeScreenContent({
  auth,
  onNavigateToConnect,
  onNavigateToLeaderboard,
}: {
  auth: UseMwaAuthReturn;
  onNavigateToConnect?: () => void;
  onNavigateToLeaderboard?: () => void;
}) {
  const {
    user,
    isConnected,
    hasSeekerSgt,
    debugSgtEnabled,
    signLeaderboardSubmission,
    refreshProfile,
  } = auth;

  const { width: windowWidth } = useWindowDimensions();
  const scrollModalWidth = Math.min(Math.max(280, windowWidth - 28), 384);
  const sceneSpriteWidth = Math.min(200, Math.round(scrollModalWidth * 0.56));

  const [phase, setPhase] = useState<ArcadePhase>('LOADING');
  const [modalOpen, setModalOpen] = useState(false);
  const [round, setRound] = useState<ArcadeRoundResponse | null>(null);
  const [roundDeadlineAt, setRoundDeadlineAt] = useState<number>(() => serverNow() + 10_000);
  const [roundTotalMs, setRoundTotalMs] = useState<number>(ARCADE_ROUND_SECONDS * 1000);
  const [remainingSeconds, setRemainingSeconds] = useState(ARCADE_ROUND_SECONDS);
  const [snapActive, setSnapActive] = useState(true);
  const [cardInstantKey, setCardInstantKey] = useState(0);
  const [guessResult, setGuessResult] = useState<ArcadeGuessResponse | null>(null);
  const [lastGuessDirection, setLastGuessDirection] = useState<Direction | null>(null);
  const [skipReveal, setSkipReveal] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Audio mute state
  const [sfxMuted, setSfxMutedState] = useState(() => isSfxMuted());

  // Session progress, run summary & guest uncredited reconciliation state
  const [sessionStreak, setSessionStreak] = useState(0);
  const [sessionPoints, setSessionPoints] = useState(0);
  const [uncreditedRoundIds, setUncreditedRoundIds] = useState<string[]>([]);
  const [runStats, setRunStats] = useState<RunStats>({ wins: 0, points: 0, peakStreak: 0 });
  const [lastCompletedRun, setLastCompletedRun] = useState<RunStats>({
    wins: 0,
    points: 0,
    peakStreak: 0,
  });

  // Leaderboard submission state
  const [isSubmittingBoard, setIsSubmittingBoard] = useState(false);
  const [boardSubmitMessage, setBoardSubmitMessage] = useState<string | null>(null);
  const [boardSubmitError, setBoardSubmitError] = useState<string | null>(null);

  // FX triggers
  const [burst, setBurst] = useState<{ direction: Direction; seq: number } | null>(null);
  const [speedlinesSeq, setSpeedlinesSeq] = useState(0);
  const [floatingPop, setFloatingPop] = useState<FloatingPointsPop | null>(null);
  const [tierCallout, setTierCallout] = useState<TierUpCallout | null>(null);
  const [impactFlashColor, setImpactFlashColor] = useState<string>(colors.seaDevilEmerald);

  const swipeCardRef = useRef<SwipeCardHandle>(null);
  const lastUrgentTickRef = useRef<number | null>(null);
  const reducedMotion = useReducedMotion();

  // Refs for prefetching, round start activation, and timers
  const phaseRef = useRef<ArcadePhase>(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const guestSessionIdRef = useRef<string | null>(null);
  const prefetchedRoundRef = useRef<ArcadeRoundResponse | null>(null);
  const prefetchPromiseRef = useRef<Promise<ArcadeRoundResponse | null> | null>(null);
  const startRoundPromiseRef = useRef<Promise<void> | null>(null);
  const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lossModalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const advancingRef = useRef(false);
  const guessResultRef = useRef<ArcadeGuessResponse | null>(null);
  useEffect(() => {
    guessResultRef.current = guessResult;
  }, [guessResult]);

  // UI-thread Reanimated shared values for juice & pressure
  const stageShakeX = useSharedValue(0);
  const stageShakeY = useSharedValue(0);
  const vignetteOpacity = useSharedValue(0);
  const impactFlashOpacity = useSharedValue(0);
  const snapBarRatio = useSharedValue(1);
  const autoAdvanceRatio = useSharedValue(1);
  const winBannerReveal = useSharedValue(0);
  const popTranslateY = useSharedValue(0);
  const popOpacity = useSharedValue(0);
  const popScale = useSharedValue(0.8);
  const tierOpacity = useSharedValue(0);
  const tierScale = useSharedValue(0.85);
  const feverPulse = useSharedValue(0);

  const clearPendingTimers = useCallback(() => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    if (lossModalTimerRef.current) {
      clearTimeout(lossModalTimerRef.current);
      lossModalTimerRef.current = null;
    }
    cancelAnimation(autoAdvanceRatio);
  }, [autoAdvanceRatio]);

  const triggerShake = useCallback(
    (intensity: 'light' | 'win' | 'rug') => {
      if (reducedMotion) return;
      if (intensity === 'light') {
        stageShakeY.set(
          withSequence(
            withTiming(4, { duration: 40 }),
            withTiming(-2, { duration: 45 }),
            withTiming(0, { duration: 60 }),
          ),
        );
        return;
      }
      if (intensity === 'win') {
        stageShakeX.set(
          withSequence(
            withTiming(6, { duration: 35 }),
            withTiming(-6, { duration: 40 }),
            withTiming(4, { duration: 40 }),
            withTiming(-2, { duration: 40 }),
            withTiming(0, { duration: 50 }),
          ),
        );
        stageShakeY.set(
          withSequence(
            withTiming(-5, { duration: 35 }),
            withTiming(4, { duration: 45 }),
            withTiming(0, { duration: 55 }),
          ),
        );
        return;
      }
      stageShakeX.set(
        withSequence(
          withTiming(-12, { duration: 38 }),
          withTiming(11, { duration: 40 }),
          withTiming(-9, { duration: 40 }),
          withTiming(7, { duration: 42 }),
          withTiming(-4, { duration: 42 }),
          withTiming(0, { duration: 50 }),
        ),
      );
      stageShakeY.set(
        withSequence(
          withTiming(6, { duration: 40 }),
          withTiming(-4, { duration: 45 }),
          withTiming(0, { duration: 60 }),
        ),
      );
    },
    [reducedMotion, stageShakeX, stageShakeY],
  );

  const triggerImpactFlash = useCallback(
    (color: string, peakOpacity = 0.28) => {
      setImpactFlashColor(color);
      if (reducedMotion) return;
      impactFlashOpacity.set(
        withSequence(
          withTiming(peakOpacity, { duration: 45, easing: Easing.out(Easing.quad) }),
          withTiming(0, { duration: 260, easing: Easing.out(Easing.cubic) }),
        ),
      );
    },
    [impactFlashOpacity, reducedMotion],
  );

  const triggerFloatingPop = useCallback(
    (pop: Omit<FloatingPointsPop, 'seq'>) => {
      setFloatingPop((prev) => ({ ...pop, seq: (prev?.seq ?? 0) + 1 }));
      if (reducedMotion) {
        popOpacity.set(1);
        popTranslateY.set(-18);
        popScale.set(1);
        return;
      }
      cancelAnimation(popTranslateY);
      cancelAnimation(popOpacity);
      cancelAnimation(popScale);
      popTranslateY.set(14);
      popOpacity.set(1);
      popScale.set(0.6);
      popScale.set(
        withSequence(
          withSpring(1.16, { damping: 10, stiffness: 360 }),
          withSpring(1, { damping: 14, stiffness: 280 }),
        ),
      );
      popTranslateY.set(withTiming(-46, { duration: 1150, easing: Easing.out(Easing.cubic) }));
      popOpacity.set(
        withSequence(
          withTiming(1, { duration: 750 }),
          withTiming(0, { duration: 450, easing: Easing.in(Easing.quad) }),
        ),
      );
    },
    [popOpacity, popScale, popTranslateY, reducedMotion],
  );

  const triggerTierCallout = useCallback(
    (label: string, sublabel: string, color: string) => {
      setTierCallout((prev) => ({ seq: (prev?.seq ?? 0) + 1, label, sublabel, color }));
      if (reducedMotion) return;
      cancelAnimation(tierOpacity);
      cancelAnimation(tierScale);
      tierOpacity.set(0);
      tierScale.set(0.75);
      tierScale.set(
        withSequence(
          withSpring(1.1, { damping: 11, stiffness: 360 }),
          withSpring(1, { damping: 14, stiffness: 280 }),
        ),
      );
      tierOpacity.set(
        withSequence(
          withTiming(1, { duration: 110 }),
          withTiming(1, { duration: 950 }),
          withTiming(0, { duration: 320 }),
        ),
      );
    },
    [reducedMotion, tierOpacity, tierScale],
  );

  // Load mute preference and warm up native SFX players once
  useEffect(() => {
    warmupArcadeSfx();
    void loadSfxMuted().then((muted) => setSfxMutedState(muted));
  }, []);

  const handleToggleSfx = useCallback(() => {
    setSfxMutedState((prev) => {
      const next = !prev;
      void setSfxMuted(next);
      if (!next) {
        playArcadeSfx('tick', { pitchRatio: 1.15 });
      }
      return next;
    });
  }, []);

  // Activate a round (fresh or prefetched) immediately on stage
  const activateRound = useCallback(
    (nextRound: ArcadeRoundResponse, opts: { isPrefetched: boolean }) => {
      clearPendingTimers();
      advancingRef.current = false;
      setModalOpen(false);
      if (nextRound.session_id && nextRound.session_id !== guestSessionIdRef.current) {
        guestSessionIdRef.current = nextRound.session_id;
      }

      const guessSeconds = nextRound.guess_seconds ?? ARCADE_ROUND_SECONDS;
      const totalMs = guessSeconds * 1000;
      const startBaseMs = opts.isPrefetched
        ? serverNow()
        : Number.isFinite(nextRound.server_time) && nextRound.server_time > 0
          ? nextRound.server_time
          : serverNow();
      const visualDeadlineAt = startBaseMs + totalMs;

      setRound(nextRound);
      setRoundTotalMs(totalMs);
      setRoundDeadlineAt(visualDeadlineAt);
      setRemainingSeconds(guessSeconds);
      setSnapActive(true);
      setGuessResult(null);
      setLastGuessDirection(null);
      setSkipReveal(false);
      setErrorMessage(null);
      setCardInstantKey((prev) => prev + 1);
      lastUrgentTickRef.current = null;
      vignetteOpacity.set(0);

      cancelAnimation(snapBarRatio);
      snapBarRatio.set(1);
      snapBarRatio.set(withTiming(0, { duration: SNAP_WINDOW_MS, easing: Easing.linear }));

      phaseRef.current = 'PLAYING';
      setPhase('PLAYING');

      if (opts.isPrefetched) {
        startRoundPromiseRef.current = apiClient
          .startArcadeRound(nextRound.round_id)
          .then(() => undefined)
          .catch(() => undefined);
      } else {
        startRoundPromiseRef.current = null;
      }
    },
    [clearPendingTimers, snapBarRatio, vignetteOpacity],
  );

  const prefetchNextRound = useCallback(() => {
    prefetchedRoundRef.current = null;
    const promise = apiClient
      .getArcadeRound(guestSessionIdRef.current, { prefetch: true })
      .then((next) => {
        if (next.session_id && next.session_id !== guestSessionIdRef.current) {
          guestSessionIdRef.current = next.session_id;
        }
        prefetchedRoundRef.current = next;
        return next;
      })
      .catch(() => null);
    prefetchPromiseRef.current = promise;
  }, []);

  const fetchFreshRound = useCallback(async () => {
    prefetchedRoundRef.current = null;
    prefetchPromiseRef.current = null;
    try {
      const nextRound = await apiClient.getArcadeRound(guestSessionIdRef.current);
      activateRound(nextRound, { isPrefetched: false });
    } catch (err) {
      setErrorMessage(describeError(err, 'Could not deal a new mystery chart.'));
      phaseRef.current = 'ERROR';
      setPhase('ERROR');
      setModalOpen(true);
    }
  }, [activateRound]);

  const startNewRun = useCallback(() => {
    clearPendingTimers();
    advancingRef.current = false;
    setModalOpen(false);
    setRunStats({ wins: 0, points: 0, peakStreak: 0 });
    setPhase('LOADING');
    phaseRef.current = 'LOADING';
    setErrorMessage(null);
    setGuessResult(null);
    setLastGuessDirection(null);
    void fetchFreshRound();
  }, [clearPendingTimers, fetchFreshRound]);

  const advanceFromWin = useCallback(() => {
    if (advancingRef.current) return;
    if (phaseRef.current !== 'WIN_BANNER' && phaseRef.current !== 'REVEALING') return;
    advancingRef.current = true;
    clearPendingTimers();

    const exitSide: 1 | -1 = lastGuessDirection === 'DUMP' ? -1 : 1;

    const promoteNext = async () => {
      const ready =
        prefetchedRoundRef.current ??
        (prefetchPromiseRef.current ? await prefetchPromiseRef.current : null);
      prefetchedRoundRef.current = null;
      prefetchPromiseRef.current = null;

      if (ready) {
        activateRound(ready, { isPrefetched: true });
      } else {
        setPhase('LOADING');
        phaseRef.current = 'LOADING';
        await fetchFreshRound();
      }
    };

    if (swipeCardRef.current && !reducedMotion) {
      swipeCardRef.current.blowAway(exitSide, () => {
        void promoteNext();
      });
    } else {
      void promoteNext();
    }
  }, [activateRound, clearPendingTimers, fetchFreshRound, lastGuessDirection, reducedMotion]);

  // First round: restore guest session then deal
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await loadArcadeSession();
      if (cancelled) return;
      if (stored) {
        guestSessionIdRef.current = stored.sessionId;
        setUncreditedRoundIds(stored.roundIds);
      }
      await fetchFreshRound();
    })();
    return () => {
      cancelled = true;
      clearPendingTimers();
    };
  }, [clearPendingTimers, fetchFreshRound]);

  // Countdown tick + Snap Call cutoff + escalating heartbeat SFX/haptics/vignette while PLAYING
  useEffect(() => {
    if (phase !== 'PLAYING' || !round) {
      cancelAnimation(snapBarRatio);
      lastUrgentTickRef.current = null;
      return;
    }

    const roundStartMs = roundDeadlineAt - roundTotalMs;
    const guessSeconds = Math.max(1, Math.round(roundTotalMs / 1000));

    const timer = setInterval(() => {
      if (phaseRef.current !== 'PLAYING') return;
      const now = serverNow();
      const msLeft = roundDeadlineAt - now;
      const elapsedMs = now - roundStartMs;

      if (elapsedMs >= SNAP_WINDOW_MS) {
        setSnapActive(false);
      }

      const secs = Math.min(guessSeconds, Math.max(0, Math.ceil(msLeft / 1000)));
      setRemainingSeconds(secs);

      if (secs > 0 && secs <= 3 && lastUrgentTickRef.current !== secs) {
        lastUrgentTickRef.current = secs;
        const urgency = (4 - secs) as 1 | 2 | 3;
        playArcadeSfx('heartbeat', { pitchRatio: 1 + (urgency - 1) * 0.08 });
        playArcadeSfx('tick', { pitchRatio: 0.95 + urgency * 0.14 });
        triggerHeartbeatHaptic(urgency);

        if (!reducedMotion) {
          const peak = urgency === 3 ? 0.65 : urgency === 2 ? 0.45 : 0.28;
          vignetteOpacity.set(
            withSequence(
              withTiming(peak, { duration: 110, easing: Easing.out(Easing.quad) }),
              withTiming(0.08, { duration: 520, easing: Easing.out(Easing.cubic) }),
            ),
          );
        }
      }

      if (msLeft <= 0) {
        clearInterval(timer);
        setSnapActive(false);
        setRemainingSeconds(0);
        setLastCompletedRun(runStats);
        setRunStats({ wins: 0, points: 0, peakStreak: 0 });
        setSessionStreak(0);
        phaseRef.current = 'TIMED_OUT';
        setPhase('TIMED_OUT');
        // The keg goes up, then the losing tune: the run is over
        playArcadeSfx('boom');
        playResultStinger('defeat');
        triggerRugHaptic();
        triggerShake('rug');
        triggerImpactFlash(colors.krakenCrimson, 0.36);

        // Brief beat so the player watches the powder keg explode before the modal unrolls
        lossModalTimerRef.current = setTimeout(() => {
          if (phaseRef.current === 'TIMED_OUT') setModalOpen(true);
        }, 380);

        void apiClient.timeoutArcadeRound(round.round_id).catch(() => {});
        if (isConnected && user) {
          void refreshProfile({ ...user, current_streak: 0 });
        }
      }
    }, 100);

    return () => {
      clearInterval(timer);
    };
  }, [
    isConnected,
    phase,
    reducedMotion,
    refreshProfile,
    round,
    roundDeadlineAt,
    roundTotalMs,
    runStats,
    snapBarRatio,
    triggerImpactFlash,
    triggerShake,
    user,
    vignetteOpacity,
  ]);

  // Animate rapid-fire win banner smoothly into bottom dock
  useEffect(() => {
    if (phase !== 'WIN_BANNER') {
      winBannerReveal.set(0);
      return;
    }
    if (reducedMotion) {
      winBannerReveal.set(1);
      return;
    }
    winBannerReveal.set(0);
    winBannerReveal.set(withSpring(1, { damping: 16, stiffness: 300, mass: 0.78 }));
  }, [phase, reducedMotion, winBannerReveal]);

  const activeStreakDisplay = isConnected && user ? user.current_streak : sessionStreak;
  const overdrive = getArcadeOverdrive(activeStreakDisplay);

  useEffect(() => {
    if (!overdrive.isFever || reducedMotion) {
      cancelAnimation(feverPulse);
      feverPulse.set(overdrive.isFever ? 0.65 : 0);
      return;
    }
    feverPulse.set(0.35);
    const id = setInterval(() => {
      feverPulse.set(
        withSequence(
          withTiming(1, { duration: 420, easing: Easing.inOut(Easing.quad) }),
          withTiming(0.35, { duration: 480, easing: Easing.inOut(Easing.quad) }),
        ),
      );
    }, 950);
    return () => {
      clearInterval(id);
      cancelAnimation(feverPulse);
    };
  }, [feverPulse, overdrive.isFever, reducedMotion]);

  const handleBattleTick = useCallback((step: number) => {
    playArcadeSfx('jitter', { pitchRatio: 0.9 + (step % 5) * 0.11 });
    triggerJitterHaptic();
  }, []);

  const handleRevealSlam = useCallback(() => {
    const res = guessResultRef.current;
    if (!res || phaseRef.current !== 'REVEALING') return;

    if (res.is_correct) {
      const nextStreak = res.current_streak;
      const nextTier = getArcadeOverdrive(nextStreak);
      const prevTier = getArcadeOverdrive(Math.max(0, nextStreak - 1));
      const crossedFeverTier =
        nextTier.tier !== prevTier.tier &&
        (nextTier.tier === 'FEVER' ||
          nextTier.tier === 'OVERDRIVE' ||
          nextTier.tier === 'RUG_GOD');

      const pitchRatio = Math.min(1.5, 1 + Math.max(0, nextStreak - 1) * 0.065);
      playArcadeSfx('win', { pitchRatio });
      if (crossedFeverTier) {
        setTimeout(() => playArcadeSfx('fever', { pitchRatio: 1.05 }), 110);
        triggerTierCallout(
          `${nextTier.label} MODE!`,
          `${formatMultiplier(nextTier.multiplier)} PTS · ${nextTier.guessSeconds}s FUSE`,
          nextTier.accentColor,
        );
      }

      triggerWinHaptic(nextStreak);
      const bigMove = Math.abs(res.pct_change) >= 3 || nextTier.isFever || Boolean(res.snap_call);
      triggerShake(bigMove ? 'win' : 'light');
      triggerImpactFlash(nextTier.isFever ? nextTier.accentColor : colors.seaDevilEmerald, 0.24);
      if (bigMove) {
        setSpeedlinesSeq((prev) => prev + 1);
      }
      triggerFloatingPop({
        points: res.points_awarded,
        snapCall: Boolean(res.snap_call),
        multiplier: res.streak_multiplier ?? prevTier.multiplier,
        accentColor: nextTier.isFever ? nextTier.accentColor : colors.seaDevilEmerald,
      });

      setRunStats((prev) => ({
        wins: prev.wins + 1,
        points: prev.points + res.points_awarded,
        peakStreak: Math.max(prev.peakStreak, nextStreak),
      }));

      phaseRef.current = 'WIN_BANNER';
      setPhase('WIN_BANNER');

      cancelAnimation(autoAdvanceRatio);
      autoAdvanceRatio.set(1);
      autoAdvanceRatio.set(
        withTiming(0, { duration: WIN_AUTO_ADVANCE_MS, easing: Easing.linear }),
      );
      clearPendingTimers();
      autoAdvanceTimerRef.current = setTimeout(() => {
        advanceFromWin();
      }, WIN_AUTO_ADVANCE_MS);
    } else {
      // The run is over: the losing tune, or the crash where that cannot play (web)
      if (!playResultStinger('defeat')) playArcadeSfx('rug');
      triggerRugHaptic();
      triggerShake('rug');
      triggerImpactFlash(colors.krakenCrimson, 0.34);

      setLastCompletedRun(runStats);
      setRunStats({ wins: 0, points: 0, peakStreak: 0 });
      phaseRef.current = 'LOSS_SUMMARY';
      setPhase('LOSS_SUMMARY');

      // Let the player clearly see Candle 31 slam on the full-size chart, then open the modal
      clearPendingTimers();
      lossModalTimerRef.current = setTimeout(() => {
        if (phaseRef.current === 'LOSS_SUMMARY') setModalOpen(true);
      }, LOSS_MODAL_DELAY_MS);
    }
  }, [
    advanceFromWin,
    autoAdvanceRatio,
    clearPendingTimers,
    runStats,
    triggerFloatingPop,
    triggerImpactFlash,
    triggerShake,
    triggerTierCallout,
  ]);

  const handleSwipeGuess = useCallback(
    async (direction: Direction) => {
      if (phaseRef.current !== 'PLAYING' || !round) return;

      phaseRef.current = 'SUBMITTING';
      setPhase('SUBMITTING');
      setLastGuessDirection(direction);
      setBurst((prev) => ({ direction, seq: (prev?.seq ?? 0) + 1 }));
      setErrorMessage(null);
      setBoardSubmitMessage(null);
      setBoardSubmitError(null);
      vignetteOpacity.set(0);

      playArcadeSfx('slam', { pitchRatio: direction === 'PUMP' ? 1.08 : 0.92 });
      triggerSlamHaptic();
      triggerShake('light');

      try {
        if (startRoundPromiseRef.current) {
          await startRoundPromiseRef.current;
          startRoundPromiseRef.current = null;
        }

        const res = await apiClient.submitArcadeGuess({
          round_id: round.round_id,
          direction,
          debug_sgt: debugSgtEnabled || undefined,
        });

        guessResultRef.current = res;
        setGuessResult(res);

        if (res.is_correct) {
          setSessionStreak(res.current_streak);
          setSessionPoints((prev) => prev + res.points_awarded);
          prefetchNextRound();
        } else {
          setSessionStreak(0);
        }

        if (res.credited) {
          if (user) {
            await refreshProfile({
              ...user,
              total_points:
                typeof res.total_points === 'number'
                  ? res.total_points
                  : user.total_points + res.points_awarded,
              current_streak: res.current_streak,
              best_streak: Math.max(user.best_streak, res.current_streak),
            });
          }
        } else {
          const sessionId = res.session_id ?? guestSessionIdRef.current;
          setUncreditedRoundIds((prev) => {
            const next = appendUncreditedRound(prev, round.round_id, res.credited);
            if (sessionId) {
              void saveArcadeSession({ sessionId, roundIds: next });
            }
            return next;
          });
        }

        phaseRef.current = 'REVEALING';
        setPhase('REVEALING');
      } catch (err) {
        if (err instanceof ApiError && err.status === 410) {
          setLastCompletedRun(runStats);
          setRunStats({ wins: 0, points: 0, peakStreak: 0 });
          setSessionStreak(0);
          phaseRef.current = 'TIMED_OUT';
          setPhase('TIMED_OUT');
          setModalOpen(true);
          playArcadeSfx('boom');
          playResultStinger('defeat');
          triggerRugHaptic();
          triggerShake('rug');
          return;
        }
        setErrorMessage(describeError(err, 'Your call could not be submitted.'));
        phaseRef.current = 'ERROR';
        setPhase('ERROR');
        setModalOpen(true);
      }
    },
    [
      debugSgtEnabled,
      prefetchNextRound,
      refreshProfile,
      round,
      runStats,
      triggerShake,
      user,
      vignetteOpacity,
    ],
  );

  const handleButtonGuess = useCallback(
    (direction: Direction) => {
      if (phaseRef.current !== 'PLAYING' || !round) return;
      if (swipeCardRef.current) {
        swipeCardRef.current.commitDirection(direction);
      } else {
        void handleSwipeGuess(direction);
      }
    },
    [handleSwipeGuess, round],
  );

  const handleFastTapSkip = useCallback(() => {
    if (phaseRef.current === 'REVEALING') {
      setSkipReveal(true);
      return;
    }
    if (phaseRef.current === 'WIN_BANNER') {
      advanceFromWin();
    }
  }, [advanceFromWin]);

  const handleSubmitLeaderboard = useCallback(async () => {
    if (uncreditedRoundIds.length === 0 || isSubmittingBoard) return;
    if (!isConnected) {
      setModalOpen(false);
      onNavigateToConnect?.();
      return;
    }
    const sessionId = guestSessionIdRef.current;
    if (!sessionId) {
      setBoardSubmitError('There are no guest rounds to claim on this device.');
      return;
    }

    setIsSubmittingBoard(true);
    setBoardSubmitError(null);
    setBoardSubmitMessage(null);

    const forgetGuestSession = () => {
      guestSessionIdRef.current = null;
      setUncreditedRoundIds([]);
      void clearArcadeSession();
    };

    try {
      const { message, signature } = await signLeaderboardSubmission(sessionId);
      const submitRes = await apiClient.submitLeaderboard({
        session_id: sessionId,
        signature,
        message,
        debug_sgt: debugSgtEnabled || undefined,
      });

      playArcadeSfx('fever', { pitchRatio: 1.05 });
      triggerWinHaptic(submitRes.current_streak);

      forgetGuestSession();
      setSessionStreak(submitRes.current_streak);
      setBoardSubmitMessage(
        `Claimed ${submitRes.rounds_credited} round(s): +${submitRes.points_credited} pts • Rank #${submitRes.rank}`,
      );

      if (user) {
        await refreshProfile({
          ...user,
          total_points: submitRes.total_points,
          current_streak: submitRes.current_streak,
          best_streak: submitRes.best_streak,
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        forgetGuestSession();
      }
      setBoardSubmitError(
        describeError(err, 'The guest rounds could not be claimed. Try again.'),
      );
    } finally {
      setIsSubmittingBoard(false);
    }
  }, [
    debugSgtEnabled,
    isConnected,
    isSubmittingBoard,
    onNavigateToConnect,
    refreshProfile,
    signLeaderboardSubmission,
    uncreditedRoundIds,
    user,
  ]);

  const revealSummary = guessResult
    ? computeArcadeRevealSummary(
        guessResult.entry_close_price,
        guessResult.next_close_price,
        guessResult.pct_change,
      )
    : null;

  const proofLink = chartProofLink(guessResult?.chart_proof);
  const realScale =
    round && guessResult
      ? realChartScale(round.candles, guessResult.entry_close_price, guessResult.chart_proof)
      : null;

  const headerPoints = isConnected && user ? user.total_points : sessionPoints;
  const headerStreak = activeStreakDisplay;
  const inPlay = phase === 'PLAYING' || phase === 'SUBMITTING';
  const expectedPointsNow = computeExpectedPoints({
    streak: headerStreak,
    hasSeekerSgt,
    snapActive: phase === 'PLAYING' && snapActive,
  });
  const guestRounds = uncreditedRoundIds.length;
  const fusePaused = phase !== 'PLAYING' && phase !== 'TIMED_OUT';
  const hasEndModalPhase =
    phase === 'LOSS_SUMMARY' || phase === 'TIMED_OUT' || phase === 'ERROR';

  // Animated styles
  const stageShakeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: stageShakeX.value }, { translateY: stageShakeY.value }],
  }));
  const vignetteAnimStyle = useAnimatedStyle(() => ({
    opacity: vignetteOpacity.value,
  }));
  const impactFlashStyle = useAnimatedStyle(() => ({
    opacity: impactFlashOpacity.value,
  }));
  const snapBarStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.max(0, Math.min(1, snapBarRatio.value)) }],
  }));
  const autoAdvanceBarStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.max(0, Math.min(1, autoAdvanceRatio.value)) }],
  }));
  const winBannerAnimStyle = useAnimatedStyle(() => ({
    opacity: winBannerReveal.value,
    transform: [{ translateY: (1 - winBannerReveal.value) * 14 }],
  }));
  const popAnimStyle = useAnimatedStyle(() => ({
    opacity: popOpacity.value,
    transform: [{ translateY: popTranslateY.value }, { scale: popScale.value }],
  }));
  const tierAnimStyle = useAnimatedStyle(() => ({
    opacity: tierOpacity.value,
    transform: [{ scale: tierScale.value }],
  }));
  const feverBorderAnimStyle = useAnimatedStyle(() => ({
    opacity: feverPulse.value,
  }));

  const duelNote = `+${formatPoints(expectedPointsNow)} pts${
    phase === 'PLAYING' && snapActive ? ' ⚡' : ''
  }`;

  return (
    <View style={styles.root}>
      {/* Full-screen pulsing crimson heartbeat vignette in the final 3 seconds */}
      <Animated.View
        pointerEvents="none"
        style={[styles.dangerVignette, vignetteAnimStyle]}
      />
      {/* Full-screen brief impact flash on slam / rug / explosion */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.impactFlash,
          { backgroundColor: impactFlashColor },
          impactFlashStyle,
        ]}
      />

      <ScreenHeader title="Arcade">
        <GhostButton
          onPress={handleToggleSfx}
          accessibilityLabel={sfxMuted ? 'Unmute arcade sound effects' : 'Mute arcade sound effects'}
          active={!sfxMuted}
          style={styles.soundBtn}
        >
          {sfxMuted ? <SoundOffIcon size={18} /> : <SoundOnIcon size={18} />}
        </GhostButton>
        <HudStat
          sprite="flame"
          value={`${headerStreak}`}
          playing={headerStreak > 0}
          color={overdrive.isFever ? overdrive.accentColor : colors.ivory}
          accessibilityLabel={`Streak ${headerStreak}`}
        />
        <HudStat
          sprite="coinSpin"
          value={formatPoints(headerPoints)}
          unit="pts"
          accessibilityLabel={`${headerPoints} bounty points`}
        />
      </ScreenHeader>

      <Animated.View style={[styles.stage, stageShakeStyle]}>
        {/* Compact Top Strip: Prompt + Overdrive Multiplier + Live 3s Snap Call Meter */}
        <View style={styles.promptRow}>
          <View style={styles.promptText}>
            <Text style={styles.prompt} numberOfLines={1}>
              {arcadePrompt(runStats.wins, phase === 'WIN_BANNER')}
            </Text>
          </View>
          <View style={styles.badgeRow}>
            {phase === 'PLAYING' && snapActive ? (
              <View style={styles.snapPill}>
                <Text style={styles.snapPillText}>⚡ SNAP +25%</Text>
                <View style={styles.snapTrack}>
                  <Animated.View style={[styles.snapFill, snapBarStyle]} />
                </View>
              </View>
            ) : null}
            <View
              style={[
                styles.tierPill,
                overdrive.isFever && {
                  borderColor: overdrive.accentColor,
                  backgroundColor: overdrive.glowColor,
                },
              ]}
            >
              <Text
                style={[
                  styles.tierPillText,
                  { color: overdrive.isFever ? overdrive.accentColor : colors.treasureGold },
                ]}
              >
                {overdrive.shortLabel}
              </Text>
            </View>
          </View>
        </View>

        {/* Lit Burning Fuse + Powder Keg Timer */}
        <View style={styles.fuseWrap}>
          <FuseTimer
            deadlineAt={roundDeadlineAt}
            totalMs={roundTotalMs}
            secondsLeft={phase === 'TIMED_OUT' ? 0 : remainingSeconds}
            urgentThreshold={3}
            paused={fusePaused}
            compact
            accentColor={overdrive.isFever ? overdrive.accentColor : colors.treasureGold}
          />
        </View>

        {/* Hero Full-Height Center Chart Stage (never shrinks or gets obscured!) */}
        <View style={styles.chartStage}>
          <View style={styles.chartUnderlay}>
            <Sprite name="helmSpin" width={52} playing={phase === 'LOADING'} />
          </View>

          <SwipeCard
            ref={swipeCardRef}
            onSwipe={(dir) => void handleSwipeGuess(dir)}
            lockOnCommit
            disabled={phase !== 'PLAYING'}
            instantResetKey={cardInstantKey}
            style={styles.chartSlot}
          >
            <View style={styles.chartLedgeWrap}>
              <View style={styles.chartLedge} />
              <Pressable
                style={[
                  styles.chartCard,
                  overdrive.isFever
                    ? { borderColor: overdrive.accentColor }
                    : styles.chartCardHeroRim,
                ]}
                disabled={phase !== 'REVEALING' && phase !== 'WIN_BANNER'}
                onPress={handleFastTapSkip}
              >
                {overdrive.isFever ? (
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.feverAuraBorder,
                      { borderColor: overdrive.accentColor },
                      feverBorderAnimStyle,
                    ]}
                  />
                ) : null}

                <SealedCandles
                  candles={phase === 'LOADING' || !round ? [] : round.candles}
                  roundKey={round?.round_id}
                  timeframeLabel={round ? round.timeframe.toUpperCase() : undefined}
                  revealedSymbol={guessResult?.revealed_token.symbol ?? null}
                  pendingCall={phase === 'SUBMITTING' ? lastGuessDirection : null}
                  outcome={
                    (phase === 'REVEALING' ||
                      phase === 'WIN_BANNER' ||
                      phase === 'LOSS_SUMMARY') &&
                    revealSummary
                      ? { movePct: revealSummary.pctChange }
                      : null
                  }
                  realScale={phase === 'LOSS_SUMMARY' ? realScale : null}
                  skipReveal={skipReveal}
                  feverGlow={overdrive.glowColor}
                  onBattleTick={handleBattleTick}
                  onRevealSlam={handleRevealSlam}
                />

                {phase === 'PLAYING' ? (
                  <View pointerEvents="none" style={styles.swipeCueBar}>
                    <Text style={[styles.swipeCueSide, styles.swipeCueDump]}>◄ DUMP</Text>
                    <Text style={styles.swipeCueCenter}>
                      {overdrive.isOverdrive
                        ? '⚡ REACT FAST — SWIPE OR TAP'
                        : 'SWIPE CHART OR TAP BELOW'}
                    </Text>
                    <Text style={[styles.swipeCueSide, styles.swipeCuePump]}>PUMP ►</Text>
                  </View>
                ) : null}
              </Pressable>
            </View>
          </SwipeCard>

          {/* Anime speedlines burst on Fever / Snap / big move slams */}
          {speedlinesSeq > 0 ? (
            <View pointerEvents="none" style={styles.speedlinesLayer}>
              <Sprite key={speedlinesSeq} name="fxSpeedlinesBurst" width={360} />
            </View>
          ) : null}

          <Burst shot={burst} size={230} />

          {/* Floating +PTS Pop */}
          {floatingPop ? (
            <Animated.View pointerEvents="none" style={[styles.floatingPopWrap, popAnimStyle]}>
              <Text style={[styles.floatingPopPts, { color: floatingPop.accentColor }]}>
                +{formatPoints(floatingPop.points)} PTS
              </Text>
              <View style={styles.floatingPopSubRow}>
                {floatingPop.multiplier > 1 ? (
                  <Text style={styles.floatingPopChip}>
                    {formatMultiplier(floatingPop.multiplier)} STREAK
                  </Text>
                ) : null}
                {floatingPop.snapCall ? (
                  <Text style={[styles.floatingPopChip, styles.floatingPopSnap]}>⚡ SNAP +25%</Text>
                ) : null}
              </View>
            </Animated.View>
          ) : null}

          {/* Tier-Up Callout (FEVER / OVERDRIVE / RUG GOD) */}
          {tierCallout ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.tierBanner,
                { borderColor: tierCallout.color },
                tierAnimStyle,
              ]}
            >
              <Text style={[styles.tierBannerTitle, { color: tierCallout.color }]}>
                {tierCallout.label}
              </Text>
              <Text style={styles.tierBannerSub}>{tierCallout.sublabel}</Text>
            </Animated.View>
          ) : null}
        </View>

        {/* Fixed-Height Bottom Action Dock: DuelBar / Rapid-Fire Win Strip / Post-Peek Bar */}
        {phase === 'WIN_BANNER' && guessResult && revealSummary ? (
          <Animated.View style={[styles.winBannerWrap, winBannerAnimStyle]}>
            <Pressable
              onPressIn={playSmallButtonTap}
              onPress={advanceFromWin}
              style={styles.winBanner}
              accessibilityRole="button"
              accessibilityLabel="Direct hit! Tap to jump to the next chart"
            >
              <View style={styles.winBannerTop}>
                <View style={styles.winBannerLeft}>
                  <View style={styles.winTitleRow}>
                    <Text style={styles.winHeadline}>DIRECT HIT!</Text>
                    <View style={styles.winPtsPill}>
                      <Text style={styles.winPtsText}>
                        +{formatPoints(guessResult.points_awarded)} PTS
                      </Text>
                    </View>
                    {guessResult.snap_call ? (
                      <View style={styles.winSnapChip}>
                        <Text style={styles.winSnapText}>⚡ SNAP</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.winTokenLine} numberOfLines={1}>
                    ${guessResult.revealed_token.symbol} · {revealSummary.formattedPct} · Streak{' '}
                    {guessResult.current_streak}
                    {guessResult.next_guess_seconds
                      ? ` · Next ${guessResult.next_guess_seconds}s`
                      : ''}
                  </Text>
                </View>
                <Text style={styles.winSkipHint}>NEXT ›</Text>
              </View>
              <View style={styles.autoAdvanceTrack}>
                <Animated.View style={[styles.autoAdvanceFill, autoAdvanceBarStyle]} />
              </View>
            </Pressable>
          </Animated.View>
        ) : hasEndModalPhase ? (
          <View style={styles.postPeekDock}>
            <ChunkyButton
              label="SUMMARY"
              tone="hull"
              compact
              onPress={() => setModalOpen(true)}
              accessibilityLabel="Open run summary popup"
              style={styles.postPeekSummaryBtn}
            />
            <ChunkyButton
              label="PLAY AGAIN"
              icon={<NextArrowIcon size={22} />}
              accessibilityLabel="Play another run"
              tone="gold"
              compact
              onPress={startNewRun}
              style={styles.postPeekPlayBtn}
            />
          </View>
        ) : (
          <View style={styles.actionDock}>
            <DuelBar
              onPump={() => handleButtonGuess('PUMP')}
              onDump={() => handleButtonGuess('DUMP')}
              disabled={!inPlay}
              busyLabel={
                phase === 'SUBMITTING' || phase === 'REVEALING'
                  ? 'Next candle live…'
                  : null
              }
              note={duelNote}
            />
          </View>
        )}
      </Animated.View>

      {/* After a rug the chart shows its real prices and times, and the footer links to the same
          chart and its raw candles on GeckoTerminal. While the result scroll is open its own
          Verify button does that job. */}
      {phase === 'LOSS_SUMMARY' && !modalOpen && guessResult && proofLink ? (
        <ChartProof
          symbol={guessResult.revealed_token.symbol}
          link={proofLink}
          onPressIn={playSmallButtonTap}
        />
      ) : (
        <CoinGeckoAttribution />
      )}

      {/* Centered Popup Modal for RUGGED! / KEG BLEW! / Chart Squall — never clips on small screens */}
      <Modal
        visible={modalOpen && hasEndModalPhase}
        transparent
        animationType="fade"
        onRequestClose={() => setModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <ScrollView
            contentContainerStyle={styles.modalScrollContent}
            showsVerticalScrollIndicator={false}
          >
            <ScrollCard
              key={`${phase}-${round?.round_id ?? 'modal'}`}
              width={scrollModalWidth}
              contentStyle={styles.modalScrollInner}
            >
              {phase === 'LOSS_SUMMARY' && guessResult && revealSummary ? (
                <>
                  <Sprite name="sceneLoss" width={sceneSpriteWidth} loopFps={6} />

                  <View style={styles.modalTitleRow}>
                    <Text style={[styles.modalHeadline, { color: colors.strawHatRed }]}>
                      RUGGED!
                    </Text>
                    {lastGuessDirection ? (
                      <View
                        style={[
                          styles.callChip,
                          lastGuessDirection === 'PUMP'
                            ? styles.callChipPump
                            : styles.callChipDump,
                        ]}
                      >
                        <Text
                          style={[
                            styles.callChipText,
                            {
                              color:
                                lastGuessDirection === 'PUMP'
                                  ? EMERALD_INK
                                  : colors.strawHatRed,
                            },
                          ]}
                        >
                          CALLED {lastGuessDirection}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  <Text style={styles.modalToken} numberOfLines={1}>
                    ${guessResult.revealed_token.symbol} · {guessResult.revealed_token.name}
                  </Text>

                  <View style={styles.modalLedger}>
                    <LedgerRow
                      label="Entry → Close"
                      value={`${revealSummary.entryPriceText} → ${revealSummary.nextPriceText}`}
                    />
                    <LedgerRow
                      label="Actual Move"
                      value={revealSummary.formattedPct}
                      valueStyle={{
                        color: revealSummary.isPositiveMove ? EMERALD_INK : colors.strawHatRed,
                      }}
                    />
                    {proofLink ? (
                      <>
                        <LedgerRow label="Candle" value={proofLink.candleLabel} />
                        <ChartProof
                          variant="button"
                          symbol={guessResult.revealed_token.symbol}
                          link={proofLink}
                          onPressIn={playSmallButtonTap}
                          style={styles.modalProofBtn}
                        />
                      </>
                    ) : null}
                  </View>

                  <View style={styles.runSummaryRow}>
                    <View style={styles.runStatBox}>
                      <Text style={styles.runStatLabel}>PEAK STREAK</Text>
                      <Text style={styles.runStatValue}>{lastCompletedRun.peakStreak}</Text>
                    </View>
                    <View style={styles.runStatBox}>
                      <Text style={styles.runStatLabel}>RUN POINTS</Text>
                      <Text style={[styles.runStatValue, styles.rewardValueWin]}>
                        +{formatPoints(lastCompletedRun.points)}
                      </Text>
                    </View>
                    <View style={styles.runStatBox}>
                      <Text style={styles.runStatLabel}>HITS</Text>
                      <Text style={styles.runStatValue}>{lastCompletedRun.wins}</Text>
                    </View>
                  </View>
                </>
              ) : phase === 'TIMED_OUT' ? (
                <>
                  <Sprite name="sceneTimeout" width={sceneSpriteWidth} loopFps={6} />
                  <Text style={[styles.modalHeadline, { color: colors.strawHatRed }]}>
                    KEG BLEW!
                  </Text>
                  <Text style={styles.modalBody}>
                    Fuse ran out — your Overdrive streak reset to 0.
                  </Text>
                  <View style={styles.runSummaryRow}>
                    <View style={styles.runStatBox}>
                      <Text style={styles.runStatLabel}>PEAK STREAK</Text>
                      <Text style={styles.runStatValue}>{lastCompletedRun.peakStreak}</Text>
                    </View>
                    <View style={styles.runStatBox}>
                      <Text style={styles.runStatLabel}>RUN POINTS</Text>
                      <Text style={[styles.runStatValue, styles.rewardValueWin]}>
                        +{formatPoints(lastCompletedRun.points)}
                      </Text>
                    </View>
                    <View style={styles.runStatBox}>
                      <Text style={styles.runStatLabel}>HITS</Text>
                      <Text style={styles.runStatValue}>{lastCompletedRun.wins}</Text>
                    </View>
                  </View>
                </>
              ) : (
                <>
                  <Text style={styles.modalHeadline}>CHART SQUALL</Text>
                  <Text style={styles.modalBody}>
                    {errorMessage ?? 'Could not deal a new mystery chart.'}
                  </Text>
                </>
              )}

              {/* Guest claim strip inside modal when uncredited rounds or claim notices exist */}
              {guestRounds > 0 || boardSubmitMessage || boardSubmitError ? (
                <View
                  style={[
                    styles.modalClaimBox,
                    boardSubmitError
                      ? styles.modalClaimError
                      : boardSubmitMessage
                        ? styles.modalClaimSuccess
                        : styles.modalClaimPending,
                  ]}
                >
                  <Text style={styles.modalClaimText} numberOfLines={2}>
                    {boardSubmitError ??
                      boardSubmitMessage ??
                      `${guestRounds} guest ${guestRounds === 1 ? 'round' : 'rounds'} ready to claim`}
                  </Text>
                  {guestRounds > 0 ? (
                    <ChunkyButton
                      label={isSubmittingBoard ? 'Signing…' : isConnected ? 'Claim' : 'Connect'}
                      tone="emerald"
                      compact
                      busy={isSubmittingBoard}
                      onPress={() => void handleSubmitLeaderboard()}
                    />
                  ) : boardSubmitMessage && onNavigateToLeaderboard ? (
                    <ChunkyButton
                      label="Bounties"
                      tone="hull"
                      compact
                      onPress={() => {
                        setModalOpen(false);
                        onNavigateToLeaderboard();
                      }}
                    />
                  ) : null}
                </View>
              ) : null}

              <View style={styles.modalActions}>
                <ChunkyButton
                  label={phase === 'ERROR' ? 'TRY AGAIN' : 'PLAY AGAIN'}
                  icon={phase === 'ERROR' ? <RefreshIcon size={24} /> : <NextArrowIcon size={24} />}
                  accessibilityLabel={phase === 'ERROR' ? 'Try again' : 'Play another run'}
                  tone="gold"
                  compact
                  onPress={startNewRun}
                  style={styles.modalPrimaryBtn}
                />
                {phase !== 'ERROR' ? (
                  <Pressable
                    onPressIn={playSmallButtonTap}
                    onPress={() => setModalOpen(false)}
                    style={styles.modalSecondaryBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Close popup to view the full chart"
                  >
                    <Text style={styles.modalSecondaryText}>VIEW CHART</Text>
                  </Pressable>
                ) : null}
              </View>
            </ScrollCard>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

function ArcadeScreenStandalone({
  onNavigateToConnect,
  onNavigateToLeaderboard,
}: {
  onNavigateToConnect?: () => void;
  onNavigateToLeaderboard?: () => void;
}) {
  const standaloneAuth = useMwaAuth();
  return (
    <ArcadeScreenContent
      auth={standaloneAuth}
      onNavigateToConnect={onNavigateToConnect}
      onNavigateToLeaderboard={onNavigateToLeaderboard}
    />
  );
}

export function ArcadeScreen(props: ArcadeScreenProps) {
  const contextAuth = useOptionalMwaAuthContext();
  const resolvedAuth = props.auth ?? contextAuth;

  if (resolvedAuth) {
    return (
      <ArcadeScreenContent
        auth={resolvedAuth}
        onNavigateToConnect={props.onNavigateToConnect}
        onNavigateToLeaderboard={props.onNavigateToLeaderboard}
      />
    );
  }

  return (
    <ArcadeScreenStandalone
      onNavigateToConnect={props.onNavigateToConnect}
      onNavigateToLeaderboard={props.onNavigateToLeaderboard}
    />
  );
}

export default ArcadeScreen;

const { colors, type, fonts } = pirateTheme;
const EMERALD_INK = colors.emeraldInk;

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  dangerVignette: {
    ...StyleSheet.absoluteFill,
    borderWidth: 8,
    borderColor: colors.krakenCrimson,
    backgroundColor: 'rgba(255, 51, 88, 0.14)',
    zIndex: 30,
  },
  impactFlash: {
    ...StyleSheet.absoluteFill,
    zIndex: 25,
  },
  soundBtn: {
    minWidth: 38,
    minHeight: 36,
    paddingHorizontal: 9,
  },
  stage: {
    flex: 1,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  promptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    gap: 8,
    marginTop: 2,
  },
  promptText: {
    flex: 1,
  },
  prompt: {
    ...type.bodyBold,
    fontSize: 16,
    lineHeight: 20,
    color: colors.ivory,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tierPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: 'rgba(19, 39, 74, 0.94)',
  },
  tierPillText: {
    fontFamily: fonts.display,
    fontSize: 12,
    lineHeight: 15,
    letterSpacing: 0.6,
  },
  snapPill: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 8,
    backgroundColor: 'rgba(0, 229, 160, 0.14)',
    borderWidth: 1.5,
    borderColor: colors.seaDevilEmerald,
    minWidth: 86,
  },
  snapPillText: {
    fontFamily: fonts.hudBold,
    fontSize: 9,
    lineHeight: 11,
    letterSpacing: 0.5,
    color: colors.seaDevilEmerald,
    textAlign: 'center',
  },
  snapTrack: {
    height: 2.5,
    marginTop: 2,
    borderRadius: 99,
    backgroundColor: 'rgba(0, 229, 160, 0.2)',
    overflow: 'hidden',
  },
  snapFill: {
    height: '100%',
    width: '100%',
    backgroundColor: colors.seaDevilEmerald,
    transformOrigin: 'left center',
  },
  fuseWrap: {
    marginHorizontal: 14,
    marginTop: 2,
  },

  // Hero center chart stage with elevated 3D ink ledge and luminous border
  chartStage: {
    flex: 1,
    minHeight: 220,
    marginHorizontal: 14,
    marginTop: 4,
    marginBottom: 8,
  },
  chartUnderlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 2,
    borderColor: 'rgba(163, 184, 217, 0.18)',
    borderStyle: 'dashed',
  },
  chartSlot: {
    flex: 1,
  },
  chartLedgeWrap: {
    flex: 1,
    paddingBottom: 5,
  },
  chartLedge: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 5,
    bottom: 0,
    borderRadius: 14,
    backgroundColor: colors.ink,
  },
  chartCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: '#0D2245',
    overflow: 'hidden',
  },
  chartCardHeroRim: {
    borderColor: '#2A558F',
  },
  feverAuraBorder: {
    ...StyleSheet.absoluteFill,
    borderRadius: 11,
    borderWidth: 3,
    zIndex: 8,
  },
  speedlinesLayer: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderRadius: 14,
  },
  floatingPopWrap: {
    position: 'absolute',
    top: '36%',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 20,
  },
  floatingPopPts: {
    fontFamily: fonts.display,
    fontSize: 34,
    lineHeight: 38,
    textShadowColor: colors.ink,
    textShadowOffset: { width: 0, height: 3 },
    textShadowRadius: 2,
  },
  floatingPopSubRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 2,
  },
  floatingPopChip: {
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    color: colors.ivory,
    backgroundColor: 'rgba(20, 17, 15, 0.88)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  floatingPopSnap: {
    color: colors.seaDevilEmerald,
  },
  tierBanner: {
    position: 'absolute',
    top: 38,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 2.5,
    backgroundColor: 'rgba(11, 26, 51, 0.94)',
    alignItems: 'center',
    zIndex: 22,
  },
  tierBannerTitle: {
    fontFamily: fonts.display,
    fontSize: 20,
    lineHeight: 24,
    letterSpacing: 1,
  },
  tierBannerSub: {
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    color: colors.ivory,
    letterSpacing: 0.7,
  },
  swipeCueBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(163, 184, 217, 0.2)',
    backgroundColor: 'rgba(8, 19, 38, 0.82)',
  },
  swipeCueSide: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 13,
    letterSpacing: 0.8,
  },
  swipeCueDump: {
    color: colors.krakenCrimson,
    opacity: 0.9,
  },
  swipeCuePump: {
    color: colors.seaDevilEmerald,
    opacity: 0.9,
  },
  swipeCueCenter: {
    fontFamily: fonts.hud,
    fontSize: 10,
    lineHeight: 13,
    letterSpacing: 1,
    color: colors.slate,
    opacity: 0.85,
  },

  actionDock: {
    paddingHorizontal: 14,
  },
  postPeekDock: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 2,
    paddingBottom: 4,
  },
  postPeekSummaryBtn: {
    flex: 1,
  },
  postPeekPlayBtn: {
    flex: 1.55,
  },

  // Compact rapid-fire win banner (same height as DuelBar so chart never jumps)
  winBannerWrap: {
    marginHorizontal: 14,
    paddingBottom: 4,
  },
  winBanner: {
    borderRadius: 14,
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: '#0C352E',
    overflow: 'hidden',
  },
  winBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 10,
  },
  winBannerLeft: {
    flex: 1,
    gap: 3,
  },
  winTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
  },
  winHeadline: {
    fontFamily: fonts.display,
    fontSize: 20,
    lineHeight: 24,
    color: colors.seaDevilEmerald,
    letterSpacing: 0.6,
  },
  winPtsPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: colors.treasureGold,
    borderWidth: 1.5,
    borderColor: colors.ink,
  },
  winPtsText: {
    fontFamily: fonts.hudBold,
    fontSize: 12,
    lineHeight: 15,
    color: colors.ink,
  },
  winSnapChip: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(0, 229, 160, 0.2)',
    borderWidth: 1,
    borderColor: colors.seaDevilEmerald,
  },
  winSnapText: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 13,
    color: colors.seaDevilEmerald,
  },
  winTokenLine: {
    ...type.caption,
    color: colors.ivory,
    opacity: 0.9,
  },
  winSkipHint: {
    fontFamily: fonts.display,
    fontSize: 13,
    lineHeight: 16,
    color: colors.treasureGold,
    letterSpacing: 0.8,
  },
  autoAdvanceTrack: {
    height: 4,
    width: '100%',
    backgroundColor: 'rgba(0, 229, 160, 0.18)',
  },
  autoAdvanceFill: {
    height: '100%',
    width: '100%',
    backgroundColor: colors.seaDevilEmerald,
    transformOrigin: 'left center',
  },

  // Centered ScrollCard Popup Modal (unrolls over dimmed backdrop; never clipped)
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(7, 16, 32, 0.78)',
  },
  modalScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 14,
  },
  modalScrollInner: {
    alignItems: 'center',
    gap: 10,
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  modalHeadline: {
    ...type.title,
    fontSize: 26,
    lineHeight: 30,
    color: colors.ink,
    textAlign: 'center',
  },
  callChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1.5,
  },
  callChipPump: {
    borderColor: EMERALD_INK,
    backgroundColor: 'rgba(0, 121, 95, 0.12)',
  },
  callChipDump: {
    borderColor: colors.strawHatRed,
    backgroundColor: 'rgba(217, 43, 43, 0.12)',
  },
  callChipText: {
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.8,
  },
  modalToken: {
    ...type.bodyBold,
    fontSize: 16,
    color: colors.ink,
    textAlign: 'center',
  },
  modalBody: {
    ...type.body,
    color: colors.ink,
    textAlign: 'center',
  },
  modalLedger: {
    width: '100%',
    gap: 5,
    paddingTop: 8,
    borderTopWidth: 2,
    borderTopColor: colors.ink,
  },
  modalProofBtn: {
    marginTop: 3,
  },
  runSummaryRow: {
    width: '100%',
    flexDirection: 'row',
    gap: 8,
  },
  runStatBox: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 4,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: 'rgba(20, 17, 15, 0.06)',
  },
  runStatLabel: {
    fontFamily: fonts.hudBold,
    fontSize: 9,
    lineHeight: 11,
    letterSpacing: 0.5,
    color: colors.sepiaMuted,
  },
  runStatValue: {
    fontFamily: fonts.display,
    fontSize: 18,
    lineHeight: 22,
    color: colors.ink,
    marginTop: 2,
  },
  rewardValueWin: {
    color: EMERALD_INK,
  },
  modalClaimBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: 'rgba(20, 17, 15, 0.08)',
  },
  modalClaimPending: {
    borderLeftWidth: 4,
    borderLeftColor: colors.treasureGold,
  },
  modalClaimSuccess: {
    borderLeftWidth: 4,
    borderLeftColor: EMERALD_INK,
  },
  modalClaimError: {
    borderLeftWidth: 4,
    borderLeftColor: colors.strawHatRed,
  },
  modalClaimText: {
    ...type.caption,
    flex: 1,
    color: colors.ink,
    fontFamily: fonts.hudBold,
  },
  modalActions: {
    width: '100%',
    gap: 8,
    marginTop: 4,
    alignItems: 'center',
  },
  modalPrimaryBtn: {
    width: '100%',
  },
  modalSecondaryBtn: {
    paddingVertical: 6,
    paddingHorizontal: 14,
  },
  modalSecondaryText: {
    fontFamily: fonts.hudBold,
    fontSize: 12,
    lineHeight: 15,
    letterSpacing: 1,
    color: colors.sepiaMuted,
  },
});
