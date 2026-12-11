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
import { TicketCounter } from '../components/blitz/TicketCounter';
import { ChartProof } from '../components/ChartProof';
import { CoinGeckoAttribution } from '../components/CoinGeckoAttribution';
import { DemoFuse } from '../components/DemoFuse';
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
import { useArcadeDemo } from '../hooks/useArcadeDemo';
import { useBlitzTickets } from '../hooks/useBlitzTickets';
import { ApiError, apiClient } from '../services/apiClient';
import { loadArcadeSession, saveArcadeSession } from '../services/arcadeSession';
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
import { DEMO_TIMING, demoCaption, demoVerdict } from '../utils/arcadeDemo';
import {
  arcadeGate,
  isNoTicketsError,
  isPrefetchExpiredError,
  isPrefetchFresh,
  nextRunAction,
  ticketBadge,
} from '../utils/arcadeTickets';
import { formatMovePct, formatPoints } from '../utils/format';

export const ARCADE_ROUND_SECONDS = 10;
const WIN_AUTO_ADVANCE_MS = 1850;
const LOSS_MODAL_DELAY_MS = 560;
const SNAP_WINDOW_MS = ARCADE_SNAP_CALL_SECONDS * 1000;

type ArcadePhase =
  // Before a run: the chart plays the how-to-play loop and nothing is dealt until PLAY
  | 'GATE'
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
  const roundedPct = Number(pct.toFixed(4));
  return {
    // Keep clean 4-decimal rounding for normal moves, but never round a real move down to 0
    pctChange: roundedPct !== 0 || nextClosePrice === entryClosePrice ? roundedPct : pct,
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
  /** True while a scored (ticketed) chart is loading or on the clock. */
  onLiveScoredChange?: (live: boolean) => void;
}

interface FloatingPointsPop {
  seq: number;
  points: number;
  practice: boolean;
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
  onLiveScoredChange,
}: {
  auth: UseMwaAuthReturn;
  onNavigateToConnect?: () => void;
  onLiveScoredChange?: (live: boolean) => void;
}) {
  const {
    user,
    walletAddress,
    isConnected,
    hasSeekerSgt,
    debugSgtEnabled,
    refreshBalance,
    refreshProfile,
  } = auth;

  // A signed-in run rides on one ticket, the same tickets Blitz spends. A guest plays practice.
  const ticketCounter = useBlitzTickets(isConnected ? walletAddress : null);
  const {
    tickets,
    setTickets,
    refresh: refreshTickets,
    clearMessages: clearTicketMessages,
  } = ticketCounter;
  const [ticketSheetOpen, setTicketSheetOpen] = useState(false);

  const { width: windowWidth } = useWindowDimensions();
  const scrollModalWidth = Math.min(Math.max(280, windowWidth - 28), 384);
  const sceneSpriteWidth = Math.min(200, Math.round(scrollModalWidth * 0.56));

  const [phase, setPhase] = useState<ArcadePhase>('GATE');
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

  // Session progress and run summary
  const [sessionStreak, setSessionStreak] = useState(0);
  const [runStats, setRunStats] = useState<RunStats>({ wins: 0, points: 0, peakStreak: 0 });
  const [lastCompletedRun, setLastCompletedRun] = useState<RunStats>({
    wins: 0,
    points: 0,
    peakStreak: 0,
  });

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
  /** The chart on stage, for the cleanup that runs when the player leaves the Arcade. */
  const roundRef = useRef<ArcadeRoundResponse | null>(null);
  const prefetchedRoundRef = useRef<ArcadeRoundResponse | null>(null);
  const prefetchPromiseRef = useRef<Promise<ArcadeRoundResponse | null> | null>(null);
  /** Resolves to the outcome of starting the clock of a prefetched chart on stage. */
  const startRoundPromiseRef = useRef<
    Promise<'ok' | 'prefetch_expired' | 'no_tickets' | 'failed'> | null
  >(null);
  const fetchFreshRoundRef = useRef<() => Promise<void>>(async () => {});
  const mountedRef = useRef(true);
  /** The profile as last rendered, for callbacks that must not re-run when it changes. */
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);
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

  /** Keeps a guest's session id across restarts so their practice streak carries on. */
  const rememberGuestSession = useCallback((sessionId: string | null | undefined) => {
    if (!sessionId || sessionId === guestSessionIdRef.current) return;
    guestSessionIdRef.current = sessionId;
    void saveArcadeSession({ sessionId });
  }, []);

  /** Back to the gate: nothing on stage, nothing dealt, until the player starts a run. */
  const enterGate = useCallback(() => {
    clearPendingTimers();
    advancingRef.current = false;
    prefetchedRoundRef.current = null;
    prefetchPromiseRef.current = null;
    roundRef.current = null;
    setModalOpen(false);
    setErrorMessage(null);
    phaseRef.current = 'GATE';
    setPhase('GATE');
  }, [clearPendingTimers]);

  // Activate a round (fresh or prefetched) immediately on stage
  const activateRound = useCallback(
    (nextRound: ArcadeRoundResponse, opts: { isPrefetched: boolean }) => {
      clearPendingTimers();
      advancingRef.current = false;
      setModalOpen(false);
      rememberGuestSession(nextRound.session_id);
      roundRef.current = nextRound;
      // Nothing may cover a chart whose fuse is burning
      setTicketSheetOpen(false);
      if (typeof nextRound.tickets === 'number') setTickets(nextRound.tickets);
      // Sync resumed streak from the server for both signed-in and guest runs
      const serverStreak =
        typeof nextRound.active_streak === 'number' && nextRound.active_streak >= 0
          ? nextRound.active_streak
          : null;
      if (nextRound.practice === false) {
        const profile = userRef.current;
        if (profile && serverStreak !== null && serverStreak !== profile.current_streak) {
          void refreshProfile({ ...profile, current_streak: serverStreak });
        }
      } else if (serverStreak !== null) {
        setSessionStreak(serverStreak);
      }
      if (serverStreak !== null && serverStreak > 0) {
        setRunStats((prev) =>
          serverStreak > prev.peakStreak ? { ...prev, peakStreak: serverStreak } : prev,
        );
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
        const roundId = nextRound.round_id;
        startRoundPromiseRef.current = apiClient
          .startArcadeRound(roundId)
          .then(() => 'ok' as const)
          .catch((err) => {
            if (isNoTicketsError(err)) {
              if (mountedRef.current && roundRef.current?.round_id === roundId) {
                setTickets(0);
                enterGate();
              }
              return 'no_tickets' as const;
            }
            if (isPrefetchExpiredError(err)) {
              if (
                mountedRef.current &&
                roundRef.current?.round_id === roundId &&
                phaseRef.current === 'PLAYING'
              ) {
                phaseRef.current = 'LOADING';
                setPhase('LOADING');
                void fetchFreshRoundRef.current();
              }
              return 'prefetch_expired' as const;
            }
            return 'failed' as const;
          });
      } else {
        startRoundPromiseRef.current = null;
      }
    },
    [
      clearPendingTimers,
      enterGate,
      refreshProfile,
      rememberGuestSession,
      setTickets,
      snapBarRatio,
      vignetteOpacity,
    ],
  );

  const prefetchNextRound = useCallback(() => {
    prefetchedRoundRef.current = null;
    const promise = apiClient
      .getArcadeRound(guestSessionIdRef.current, { prefetch: true, ticket: isConnected })
      .then((next) => {
        rememberGuestSession(next.session_id);
        prefetchedRoundRef.current = next;
        return next;
      })
      .catch(() => null);
    prefetchPromiseRef.current = promise;
  }, [isConnected, rememberGuestSession]);

  const fetchFreshRound = useCallback(async () => {
    prefetchedRoundRef.current = null;
    prefetchPromiseRef.current = null;
    try {
      const dealt = await apiClient.getArcadeRound(guestSessionIdRef.current, {
        ticket: isConnected,
      });
      // The player left while the chart was on its way: its clock never starts, so it is free
      if (!mountedRef.current) return;
      if (dealt.practice === false) {
        // A scored chart arrives with its clock stopped. Start it before showing the chart: the
        // server refuses when the ticket is gone or the last chart is still burning.
        const started = await apiClient.startArcadeRound(dealt.round_id);
        if (!mountedRef.current) {
          // The player left while /start was in flight: close the clock now so the balance is
          // already accurate on the next screen instead of dropping later.
          void apiClient.timeoutArcadeRound(dealt.round_id).catch(() => {});
          const profile = userRef.current;
          if (profile) void refreshProfile({ ...profile, current_streak: 0 });
          return;
        }
        activateRound(
          { ...dealt, deadline_at: started.deadline_at, server_time: started.server_time },
          { isPrefetched: false },
        );
        return;
      }
      activateRound(dealt, { isPrefetched: dealt.prefetched === true });
    } catch (err) {
      if (!mountedRef.current) return;
      // The last ticket went somewhere else (a Blitz call, a cash-out, a chart left unanswered)
      if (isNoTicketsError(err)) {
        setTickets(0);
        enterGate();
        return;
      }
      setErrorMessage(describeError(err, 'Could not deal a new mystery chart.'));
      phaseRef.current = 'ERROR';
      setPhase('ERROR');
      setModalOpen(true);
    }
  }, [activateRound, enterGate, isConnected, refreshProfile, setTickets]);

  useEffect(() => {
    fetchFreshRoundRef.current = fetchFreshRound;
  }, [fetchFreshRound]);

  const startNewRun = useCallback(() => {
    // One deal per press: a second chart on its way would be a second clock
    if (phaseRef.current === 'LOADING') return;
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
      if (!mountedRef.current) return;

      if (ready && isPrefetchFresh(ready, serverNow())) {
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

  // Nothing is dealt when the screen opens: the chart plays the how-to-play loop until the
  // player presses PLAY. A guest's stored session keeps their demo streak going.
  useEffect(() => {
    if (isConnected) return;
    let cancelled = false;
    void loadArcadeSession().then((stored) => {
      if (!cancelled && stored && !guestSessionIdRef.current) {
        guestSessionIdRef.current = stored.sessionId;
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isConnected]);
  useEffect(() => clearPendingTimers, [clearPendingTimers]);

  const isLiveScored =
    isConnected && (phase === 'LOADING' || (phase === 'PLAYING' && round?.practice === false));
  useEffect(() => {
    onLiveScoredChange?.(isLiveScored);
  }, [isLiveScored, onLiveScoredChange]);
  useEffect(() => () => onLiveScoredChange?.(false), [onLiveScoredChange]);

  // Leaving the Arcade with a scored chart still up is losing it. Tell the server now, so the
  // ticket count is already right on the next screen instead of dropping at the next deal.
  const forfeitLiveRound = useCallback(() => {
    const live = roundRef.current;
    if (live && live.practice === false && phaseRef.current === 'PLAYING') {
      void apiClient.timeoutArcadeRound(live.round_id).catch(() => {});
      const profile = userRef.current;
      if (profile) void refreshProfile({ ...profile, current_streak: 0 });
    }
  }, [refreshProfile]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      forfeitLiveRound();
    };
  }, [forfeitLiveRound]);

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

        // The burnt fuse takes the run's ticket: count it now, then take the server's number
        if (round.practice === false && tickets !== null) setTickets(Math.max(0, tickets - 1));
        void apiClient
          .timeoutArcadeRound(round.round_id)
          .then((res) => {
            if (typeof res.tickets === 'number') setTickets(res.tickets);
          })
          .catch(() => {});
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
    setTickets,
    snapBarRatio,
    tickets,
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
        practice: !res.credited,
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
      vignetteOpacity.set(0);

      playArcadeSfx('slam', { pitchRatio: direction === 'PUMP' ? 1.08 : 0.92 });
      triggerSlamHaptic();
      triggerShake('light');

      try {
        if (startRoundPromiseRef.current) {
          const startOutcome = await startRoundPromiseRef.current;
          startRoundPromiseRef.current = null;
          if (startOutcome === 'no_tickets') {
            setTickets(0);
            enterGate();
            return;
          }
          if (startOutcome === 'prefetch_expired') {
            phaseRef.current = 'LOADING';
            setPhase('LOADING');
            await fetchFreshRound();
            return;
          }
          // The first try was lost. The server takes no call on a scored chart it never started.
          if (startOutcome === 'failed') await apiClient.startArcadeRound(round.round_id);
        }

        const res = await apiClient.submitArcadeGuess({
          round_id: round.round_id,
          direction,
          debug_sgt: debugSgtEnabled || undefined,
        });

        guessResultRef.current = res;
        setGuessResult(res);
        if (typeof res.tickets === 'number') setTickets(res.tickets);

        if (res.is_correct) {
          setSessionStreak(res.current_streak);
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
        }

        phaseRef.current = 'REVEALING';
        setPhase('REVEALING');
      } catch (err) {
        if (isNoTicketsError(err)) {
          setTickets(0);
          enterGate();
          return;
        }
        if (isPrefetchExpiredError(err)) {
          phaseRef.current = 'LOADING';
          setPhase('LOADING');
          await fetchFreshRound();
          return;
        }
        if (err instanceof ApiError && err.status === 410) {
          // Too late is a burnt fuse: on a scored run it took the ticket
          if (round.practice === false) {
            if (tickets !== null) setTickets(Math.max(0, tickets - 1));
            void refreshTickets();
          }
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
        if (round.practice === false) {
          // Whether the call landed is unknown. Close the chart now, so it cannot run out later
          // and end the next run from behind; then show what the wallet really holds.
          void apiClient
            .timeoutArcadeRound(round.round_id)
            .catch(() => {})
            .finally(() => void refreshTickets());
        }
        setErrorMessage(describeError(err, 'Your call could not be submitted.'));
        phaseRef.current = 'ERROR';
        setPhase('ERROR');
        setModalOpen(true);
      }
    },
    [
      debugSgtEnabled,
      enterGate,
      fetchFreshRound,
      prefetchNextRound,
      refreshProfile,
      refreshTickets,
      round,
      runStats,
      setTickets,
      tickets,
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

  const openTicketSheet = useCallback(() => {
    clearTicketMessages();
    // One sheet at a time: the result scroll steps aside for the ticket counter
    setModalOpen(false);
    setTicketSheetOpen(true);
    void refreshTickets();
    void refreshBalance();
  }, [clearTicketMessages, refreshBalance, refreshTickets]);
  const closeTicketSheet = useCallback(() => setTicketSheetOpen(false), []);

  // The how-to-play loop: the real card swipes itself and the real chart reveals candle 31,
  // on canned charts. The player can swipe it too. No server, no sound, nothing at stake.
  const swipeDemoCard = useCallback((direction: Direction) => {
    swipeCardRef.current?.commitDirection(direction);
  }, []);
  const {
    scene: demoScene,
    step: demoStep,
    playKey: demoKey,
    call: callDemo,
    landed: demoLanded,
  } = useArcadeDemo(phase === 'GATE' && !ticketSheetOpen, swipeDemoCard);
  const handleDemoCall = useCallback(
    (direction: Direction) => {
      callDemo(direction);
      setBurst((prev) => ({ direction, seq: (prev?.seq ?? 0) + 1 }));
    },
    [callDemo],
  );
  const atGate = phase === 'GATE';
  const demoVerdictShown =
    atGate && demoStep.stage === 'result' ? demoVerdict(demoScene, demoStep.call) : null;
  // The loop starts a chart that was still asking over when the ticket counter closes, so
  // that chart gets a fresh fuse then too
  const demoFuseKey = demoStep.stage === 'ask' && ticketSheetOpen ? `${demoKey}-held` : demoKey;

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

  const headerPoints = user?.total_points ?? 0;
  const headerStreak = activeStreakDisplay;
  const inPlay = phase === 'PLAYING' || phase === 'SUBMITTING';
  const expectedPointsNow = computeExpectedPoints({
    streak: headerStreak,
    hasSeekerSgt,
    snapActive: phase === 'PLAYING' && snapActive,
  });
  // PLAY is always PLAY: without a ticket it opens the ticket counter in place of a run
  const gate = arcadeGate(isConnected, tickets);
  const handleGateAction = gate.action === 'buy' ? openTicketSheet : startNewRun;
  const handlePlayAgain =
    nextRunAction(isConnected, tickets) === 'buy' ? openTicketSheet : startNewRun;
  const playAgainLabel = 'PLAY AGAIN';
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

  const duelNote = isConnected
    ? `+${formatPoints(expectedPointsNow)} pts${phase === 'PLAYING' && snapActive ? ' ⚡' : ''}`
    : phase === 'PLAYING' && snapActive
      ? 'Demo · ⚡ SNAP'
      : 'Demo · Free';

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
        {isConnected ? (
          <HudStat
            compact
            value={ticketBadge(tickets)}
            color={tickets === 0 ? colors.treasureGold : colors.ivory}
            // Only between runs: the fuse of the next chart would burn behind the sheet
            onPress={phase === 'GATE' || hasEndModalPhase ? openTicketSheet : undefined}
            accessibilityLabel={`${tickets ?? 0} tickets. Tap to buy tickets or cash out.`}
          />
        ) : null}
        <HudStat
          sprite="flame"
          value={`${headerStreak}`}
          playing={headerStreak > 0}
          color={overdrive.isFever ? overdrive.accentColor : colors.ivory}
          accessibilityLabel={`Streak ${headerStreak}`}
        />
        {isConnected ? (
          <HudStat
            sprite="coinSpin"
            value={formatPoints(headerPoints)}
            unit="pts"
            accessibilityLabel={`${headerPoints} bounty points`}
          />
        ) : null}
      </ScreenHeader>

      <Animated.View style={[styles.stage, stageShakeStyle]}>
        {/* Compact Top Strip: Prompt + Overdrive Multiplier + Live 3s Snap Call Meter */}
        <View style={styles.promptRow}>
          <View style={styles.promptText}>
            <Text style={styles.prompt} numberOfLines={1}>
              {atGate
                ? demoCaption({
                    scene: demoScene,
                    stage: demoStep.stage,
                    call: demoStep.call,
                    ranked: isConnected,
                  })
                : arcadePrompt(
                    runStats.wins,
                    phase === 'WIN_BANNER',
                    !isConnected,
                    headerStreak,
                  )}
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
          {atGate ? (
            <DemoFuse
              key={demoFuseKey}
              totalMs={DEMO_TIMING.fuseMs}
              frozen={demoStep.call !== null || ticketSheetOpen}
            />
          ) : (
            <FuseTimer
              deadlineAt={roundDeadlineAt}
              totalMs={roundTotalMs}
              secondsLeft={phase === 'TIMED_OUT' ? 0 : remainingSeconds}
              urgentThreshold={3}
              paused={fusePaused}
              compact
              accentColor={overdrive.isFever ? overdrive.accentColor : colors.treasureGold}
            />
          )}
        </View>

        {/* Hero Full-Height Center Chart Stage (never shrinks or gets obscured!) */}
        <View style={styles.chartStage}>
          <View style={styles.chartUnderlay}>
            <Sprite name="helmSpin" width={52} playing={phase === 'LOADING'} />
          </View>

          <SwipeCard
            ref={swipeCardRef}
            onSwipe={(dir) => (atGate ? handleDemoCall(dir) : void handleSwipeGuess(dir))}
            lockOnCommit
            disabled={atGate ? demoStep.stage !== 'ask' : phase !== 'PLAYING'}
            instantResetKey={atGate ? demoKey : cardInstantKey}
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

                {atGate ? (
                  <SealedCandles
                    candles={demoScene.candles}
                    roundKey={demoKey}
                    timeframeLabel={demoScene.timeframe.toUpperCase()}
                    outcome={demoStep.call ? { movePct: demoScene.movePct } : null}
                    onRevealSlam={demoLanded}
                  />
                ) : (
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
                )}

                {phase === 'PLAYING' || atGate ? (
                  <View pointerEvents="none" style={styles.swipeCueBar}>
                    <Text style={[styles.swipeCueSide, styles.swipeCueDump]}>◄ DUMP</Text>
                    <Text style={styles.swipeCueCenter}>
                      {atGate
                        ? 'HOW TO PLAY · SWIPE TO TRY'
                        : overdrive.isOverdrive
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

          {/* Floating +PTS Pop (or DIRECT HIT! in guest demo) */}
          {floatingPop ? (
            <Animated.View pointerEvents="none" style={[styles.floatingPopWrap, popAnimStyle]}>
              <Text style={[styles.floatingPopPts, { color: floatingPop.accentColor }]}>
                {floatingPop.practice ? 'DIRECT HIT!' : `+${formatPoints(floatingPop.points)} PTS`}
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

          {/* How-to-play verdict: stamped on, held, gone. No sound, nothing at stake. */}
          {demoVerdictShown ? (
            <View
              pointerEvents="none"
              style={[
                styles.tierBanner,
                {
                  borderColor: demoVerdictShown.win
                    ? colors.seaDevilEmerald
                    : colors.krakenCrimson,
                },
              ]}
            >
              <Text
                style={[
                  styles.tierBannerTitle,
                  {
                    color: demoVerdictShown.win ? colors.seaDevilEmerald : colors.krakenCrimson,
                  },
                ]}
              >
                {demoVerdictShown.label}
              </Text>
              <Text style={styles.tierBannerSub}>{demoVerdictShown.detail}</Text>
            </View>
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
                    {guessResult.credited ? (
                      <View style={styles.winPtsPill}>
                        <Text style={styles.winPtsText}>
                          +{formatPoints(guessResult.points_awarded)} PTS
                        </Text>
                      </View>
                    ) : null}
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
        ) : phase === 'GATE' ? (
          <View style={styles.actionDock}>
            <ChunkyButton
              label={gate.label}
              icon={<NextArrowIcon size={24} />}
              tone="gold"
              onPress={handleGateAction}
              accessibilityLabel={
                !isConnected
                  ? 'Play a demo run. Free, no points.'
                  : gate.action === 'buy'
                    ? 'Play. You need a ticket: opens the ticket counter.'
                    : 'Play. One ticket rides on the run.'
              }
            />
          </View>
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
              label={phase === 'ERROR' ? 'TRY AGAIN' : playAgainLabel}
              icon={<NextArrowIcon size={22} />}
              accessibilityLabel={phase === 'ERROR' ? 'Try again' : playAgainLabel}
              tone="gold"
              compact
              onPress={phase === 'ERROR' ? startNewRun : handlePlayAgain}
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
                      <Text style={styles.runStatLabel}>
                        {round?.practice === false ? 'RUN POINTS' : 'MODE'}
                      </Text>
                      <Text
                        style={[
                          styles.runStatValue,
                          round?.practice === false && styles.rewardValueWin,
                        ]}
                      >
                        {round?.practice === false
                          ? `+${formatPoints(lastCompletedRun.points)}`
                          : 'DEMO'}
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
                      <Text style={styles.runStatLabel}>
                        {round?.practice === false ? 'RUN POINTS' : 'MODE'}
                      </Text>
                      <Text
                        style={[
                          styles.runStatValue,
                          round?.practice === false && styles.rewardValueWin,
                        ]}
                      >
                        {round?.practice === false
                          ? `+${formatPoints(lastCompletedRun.points)}`
                          : 'DEMO'}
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

              {/* What the run cost: a ticket for a signed-in player, nothing for a guest */}
              {phase === 'ERROR' ? null : round?.practice === false ? (
                <Text style={styles.modalTicketLine}>Ticket lost</Text>
              ) : isConnected ? null : (
                <View style={[styles.modalClaimBox, styles.modalClaimPending]}>
                  <Text style={styles.modalClaimText} numberOfLines={2}>
                    Demo run: no points. Connect a wallet to score.
                  </Text>
                  <ChunkyButton
                    label="Connect"
                    tone="emerald"
                    compact
                    onPress={() => {
                      setModalOpen(false);
                      onNavigateToConnect?.();
                    }}
                  />
                </View>
              )}

              <View style={styles.modalActions}>
                <ChunkyButton
                  label={phase === 'ERROR' ? 'TRY AGAIN' : playAgainLabel}
                  icon={phase === 'ERROR' ? <RefreshIcon size={24} /> : <NextArrowIcon size={24} />}
                  accessibilityLabel={phase === 'ERROR' ? 'Try again' : playAgainLabel}
                  tone="gold"
                  compact
                  onPress={phase === 'ERROR' ? startNewRun : handlePlayAgain}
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

      {isConnected ? (
        <TicketCounter
          auth={auth}
          counter={ticketCounter}
          visible={ticketSheetOpen}
          onClose={closeTicketSheet}
          rules="1 ticket = 1 run · yours until you are rugged"
        />
      ) : null}
    </View>
  );
}

function ArcadeScreenStandalone({
  onNavigateToConnect,
  onLiveScoredChange,
}: {
  onNavigateToConnect?: () => void;
  onLiveScoredChange?: (live: boolean) => void;
}) {
  const standaloneAuth = useMwaAuth();
  return (
    <ArcadeScreenContent
      auth={standaloneAuth}
      onNavigateToConnect={onNavigateToConnect}
      onLiveScoredChange={onLiveScoredChange}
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
        onLiveScoredChange={props.onLiveScoredChange}
      />
    );
  }

  return (
    <ArcadeScreenStandalone
      onNavigateToConnect={props.onNavigateToConnect}
      onLiveScoredChange={props.onLiveScoredChange}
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
  modalTicketLine: {
    ...type.caption,
    color: colors.ink,
    fontFamily: fonts.hudBold,
    textAlign: 'center',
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
