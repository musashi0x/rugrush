import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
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
import { Sprite } from '../components/art/Sprite';
import { SPRITES } from '../components/art/sprites';
import { SealedCandles } from '../components/charts/SealedCandles';
import { CoinGeckoAttribution } from '../components/CoinGeckoAttribution';
import { formatChartPrice } from '../components/charts/chartData';
import { SwipeCard, type SwipeCardHandle } from '../components/SwipeCard';
import { ChunkyButton, DuelBar, GhostButton } from '../components/ui/Buttons';
import { HudStat, LedgerRow, ScreenHeader } from '../components/ui/Hud';
import { NextArrowIcon, RefreshIcon } from '../components/ui/PirateIcons';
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
import { describeError } from '../services/errors';
import { serverNow } from '../services/serverClock';
import { pirateTheme } from '../theme/pirateTheme';
import { formatMovePct, formatPoints } from '../utils/format';
import type {
  ArcadeGuessResponse,
  ArcadeRoundResponse,
  Direction,
} from '../types/api';

export const ARCADE_ROUND_SECONDS = 10;

type ArcadePhase =
  | 'LOADING'
  | 'PLAYING'
  | 'SUBMITTING'
  | 'REVEALED'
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

function truncateAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}...${address.slice(-6)}`;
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

  const [phase, setPhase] = useState<ArcadePhase>('LOADING');
  const [round, setRound] = useState<ArcadeRoundResponse | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(ARCADE_ROUND_SECONDS);
  const [cardResetKey, setCardResetKey] = useState(0);
  const [guessResult, setGuessResult] = useState<ArcadeGuessResponse | null>(
    null,
  );
  const [lastGuessDirection, setLastGuessDirection] =
    useState<Direction | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Session progress & guest uncredited reconciliation state
  const [sessionStreak, setSessionStreak] = useState(0);
  const [sessionPoints, setSessionPoints] = useState(0);
  const [uncreditedRoundIds, setUncreditedRoundIds] = useState<string[]>([]);

  // Leaderboard submission state
  const [isSubmittingBoard, setIsSubmittingBoard] = useState(false);
  const [boardSubmitMessage, setBoardSubmitMessage] = useState<string | null>(
    null,
  );
  const [boardSubmitError, setBoardSubmitError] = useState<string | null>(null);
  // The flare / splash that marks a call being locked in
  const [burst, setBurst] = useState<{ direction: Direction; seq: number } | null>(null);
  const swipeCardRef = useRef<SwipeCardHandle>(null);
  const lastUrgentTickRef = useRef<number | null>(null);
  const reducedMotion = useReducedMotion();

  // Smooth UI-thread countdown bar + urgent tick pulse + verdict panel reveal motion
  const timerRatio = useSharedValue(1);
  const clockScale = useSharedValue(1);
  const verdictReveal = useSharedValue(0);

  const phaseRef = useRef<ArcadePhase>(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  // The session id the next round request should carry (kept in a ref so fetching a round
  // never depends on render timing).
  const guestSessionIdRef = useRef<string | null>(null);

  const fetchRound = useCallback(async () => {
    try {
      const nextRound = await apiClient.getArcadeRound(guestSessionIdRef.current);
      if (nextRound.session_id && nextRound.session_id !== guestSessionIdRef.current) {
        guestSessionIdRef.current = nextRound.session_id;
      }
      setRound(nextRound);
      setRemainingSeconds(nextRound.guess_seconds ?? ARCADE_ROUND_SECONDS);
      setCardResetKey((prev) => prev + 1);
      phaseRef.current = 'PLAYING';
      setPhase('PLAYING');
    } catch (err) {
      setErrorMessage(describeError(err, 'Could not deal a new mystery chart.'));
      setPhase('ERROR');
    }
  }, []);

  const loadNextRound = useCallback(() => {
    setPhase('LOADING');
    setErrorMessage(null);
    setGuessResult(null);
    setLastGuessDirection(null);
    void fetchRound();
  }, [fetchRound]);

  // First round: restore the guest session (so rounds played earlier can still be claimed),
  // then deal a chart.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await loadArcadeSession();
      if (cancelled) return;
      if (stored) {
        guestSessionIdRef.current = stored.sessionId;
        setUncreditedRoundIds(stored.roundIds);
      }
      await fetchRound();
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchRound]);

  // Countdown while PLAYING. The round's start is a server timestamp, so the timer runs on the
  // server clock and shows exactly the seconds the server will still accept a guess for.
  useEffect(() => {
    if (phase !== 'PLAYING' || !round) {
      cancelAnimation(timerRatio);
      if (phase === 'LOADING') timerRatio.set(1);
      if (phase === 'TIMED_OUT') timerRatio.set(0);
      lastUrgentTickRef.current = null;
      return;
    }

    const guessSeconds = round.guess_seconds ?? ARCADE_ROUND_SECONDS;
    const totalMs = guessSeconds * 1000;
    const deadlineMs =
      Number.isFinite(round.server_time) && round.server_time > 0
        ? round.server_time + totalMs
        : serverNow() + totalMs;

    const initialRemaining = Math.max(0, deadlineMs - serverNow());
    timerRatio.set(Math.min(1, initialRemaining / Math.max(1, totalMs)));
    timerRatio.set(withTiming(0, { duration: initialRemaining, easing: Easing.linear }));
    lastUrgentTickRef.current = null;

    const timer = setInterval(() => {
      if (phaseRef.current !== 'PLAYING') return;
      const msLeft = deadlineMs - serverNow();
      const secs = Math.min(guessSeconds, Math.max(0, Math.ceil(msLeft / 1000)));
      setRemainingSeconds(secs);

      if (secs > 0 && secs <= 3 && lastUrgentTickRef.current !== secs) {
        lastUrgentTickRef.current = secs;
        if (Platform.OS !== 'web') {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        }
        if (!reducedMotion) {
          clockScale.set(
            withSequence(
              withTiming(1.24, { duration: 90, easing: Easing.out(Easing.quad) }),
              withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) }),
            ),
          );
        }
      }

      if (msLeft <= 0) {
        clearInterval(timer);
        setSessionStreak(0);
        setPhase('TIMED_OUT');
        if (Platform.OS !== 'web') {
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Warning,
          ).catch(() => {});
        }
      }
    }, 200);

    return () => {
      clearInterval(timer);
      cancelAnimation(timerRatio);
    };
  }, [clockScale, phase, reducedMotion, round, timerRatio]);

  // Animate verdict/timeout/error panel smoothly into view
  useEffect(() => {
    const showPanel = phase === 'REVEALED' || phase === 'TIMED_OUT' || phase === 'ERROR';
    if (!showPanel) {
      verdictReveal.set(0);
      return;
    }
    if (reducedMotion) {
      verdictReveal.set(1);
      return;
    }
    verdictReveal.set(0);
    verdictReveal.set(withSpring(1, { damping: 18, stiffness: 260, mass: 0.85 }));
  }, [phase, reducedMotion, verdictReveal]);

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

      try {
        const res = await apiClient.submitArcadeGuess({
          round_id: round.round_id,
          direction,
          debug_sgt: debugSgtEnabled || undefined,
        });

        setGuessResult(res);
        setPhase('REVEALED');
        // A swiped chart card flew off the table; bring it back to show candle 31
        setCardResetKey((prev) => prev + 1);

        if (res.is_correct) {
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => {});
          setSessionStreak((prev) =>
            res.credited ? res.current_streak : prev + 1,
          );
          setSessionPoints((prev) => prev + res.points_awarded);
        } else {
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Error,
          ).catch(() => {});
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
      } catch (err) {
        if (err instanceof ApiError && err.status === 410) {
          // The server's clock ran out first: same outcome as the on-screen timer expiring
          setSessionStreak(0);
          setPhase('TIMED_OUT');
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Warning,
          ).catch(() => {});
          return;
        }
        setErrorMessage(describeError(err, 'Your call could not be submitted.'));
        setCardResetKey((prev) => prev + 1);
        setPhase('ERROR');
      }
    },
    [debugSgtEnabled, refreshProfile, round, user],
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

  const handleSubmitLeaderboard = useCallback(async () => {
    if (uncreditedRoundIds.length === 0 || isSubmittingBoard) return;
    if (!isConnected) {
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

      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => {});

      forgetGuestSession();
      setSessionStreak(submitRes.current_streak);
      setBoardSubmitMessage(
        `Claimed ${submitRes.rounds_credited} guest round(s): ${submitRes.wins_credited} hit, ${submitRes.losses_credited} missed • +${submitRes.points_credited} pts • Global Rank #${submitRes.rank}`,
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
        // Already credited (e.g. claimed from this wallet before): nothing left to claim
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

  // Signed in: show the real bounty total. Guest: what this session would be worth.
  const headerPoints = isConnected && user ? user.total_points : sessionPoints;
  const headerStreak = isConnected && user ? user.current_streak : sessionStreak;
  const roundSeconds = round?.guess_seconds ?? ARCADE_ROUND_SECONDS;

  const inPlay = phase === 'PLAYING' || phase === 'SUBMITTING';
  const urgent = phase === 'PLAYING' && remainingSeconds <= 3;
  const hourglassFrames = SPRITES.hourglass.frames;
  const hourglassFrame =
    phase === 'PLAYING'
      ? Math.round((1 - remainingSeconds / roundSeconds) * (hourglassFrames - 1))
      : phase === 'LOADING'
        ? 0
        : hourglassFrames - 1;
  const pointsPerHit = hasSeekerSgt ? 100 : 50;
  const guestRounds = uncreditedRoundIds.length;

  const timerBarStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.max(0, Math.min(1, timerRatio.value)) }],
  }));
  const clockAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: clockScale.value }],
  }));
  const verdictAnimStyle = useAnimatedStyle(() => ({
    opacity: verdictReveal.value,
    transform: [{ translateY: (1 - verdictReveal.value) * 18 }],
  }));

  return (
    <View style={styles.root}>
      <ScreenHeader title="Arcade">
        <HudStat
          sprite="flame"
          value={`${headerStreak}`}
          playing={headerStreak > 0}
          color={headerStreak >= 3 ? colors.treasureGold : colors.ivory}
          accessibilityLabel={`Streak ${headerStreak}`}
        />
        <HudStat
          sprite="coinSpin"
          value={formatPoints(headerPoints)}
          unit="pts"
          accessibilityLabel={`${headerPoints} bounty points`}
        />
      </ScreenHeader>

      <View style={styles.stage}>
        <View style={styles.promptRow}>
          <View style={styles.promptText}>
            <Text style={styles.prompt}>Candle 31: higher or lower?</Text>
            <Text style={styles.promptMeta}>
              {round ? `${round.timeframe.toUpperCase()} candles · ` : ''}token hidden until you
              call it
            </Text>
          </View>
          <View
            style={[styles.clock, urgent && styles.clockPillUrgent]}
            accessible
            accessibilityRole="timer"
            accessibilityLabel={`${remainingSeconds} seconds left`}
          >
            <Sprite name="hourglass" width={40} frame={hourglassFrame} />
            <Animated.Text
              style={[styles.clockSeconds, urgent && styles.clockUrgent, clockAnimStyle]}
            >
              {phase === 'PLAYING' ? remainingSeconds : '–'}
            </Animated.Text>
          </View>
        </View>

        {/* Peripheral countdown bar so players can track time without looking away from the candles */}
        <View style={styles.timerTrack} importantForAccessibility="no-hide-descendants">
          <Animated.View
            style={[
              styles.timerFill,
              urgent && styles.timerFillUrgent,
              timerBarStyle,
            ]}
          />
        </View>

        <View style={styles.chartStage}>
          {/* What is left on the table while the chart card is in flight */}
          <View style={styles.chartUnderlay}>
            <Sprite name="helmSpin" width={56} playing={phase === 'SUBMITTING'} />
          </View>
          <SwipeCard
            ref={swipeCardRef}
            onSwipe={(dir) => void handleSwipeGuess(dir)}
            disabled={phase !== 'PLAYING'}
            resetKey={cardResetKey}
            style={styles.chartSlot}
          >
            <View style={styles.chartCard}>
              <SealedCandles
                candles={phase === 'LOADING' || !round ? [] : round.candles}
                outcome={
                  phase === 'REVEALED' && revealSummary
                    ? { movePct: revealSummary.pctChange }
                    : null
                }
              />
              {phase === 'PLAYING' ? (
                <View pointerEvents="none" style={styles.swipeCueBar}>
                  <Text style={[styles.swipeCueSide, styles.swipeCueDump]}>◄ DUMP</Text>
                  <Text style={styles.swipeCueCenter}>SWIPE CHART OR TAP BELOW</Text>
                  <Text style={[styles.swipeCueSide, styles.swipeCuePump]}>PUMP ►</Text>
                </View>
              ) : null}
            </View>
          </SwipeCard>
          <Burst shot={burst} size={240} />
        </View>

        {guestRounds > 0 || boardSubmitMessage || boardSubmitError ? (
          <View
            style={[
              styles.claimRow,
              boardSubmitError
                ? styles.claimRowError
                : boardSubmitMessage
                  ? styles.claimRowSuccess
                  : styles.claimRowPending,
            ]}
          >
            <Text
              style={[styles.claimText, boardSubmitError ? styles.claimTextError : null]}
              numberOfLines={2}
            >
              {boardSubmitError ??
                boardSubmitMessage ??
                `${guestRounds} guest ${guestRounds === 1 ? 'round' : 'rounds'} ready to claim on the board`}
            </Text>
            {guestRounds > 0 ? (
              <GhostButton
                onPress={() => void handleSubmitLeaderboard()}
                disabled={isSubmittingBoard}
                active={isConnected}
                label={isSubmittingBoard ? 'Signing…' : isConnected ? 'Claim' : 'Connect'}
                accessibilityLabel={
                  isConnected
                    ? 'Sign once to add your guest rounds to the leaderboard'
                    : 'Connect a wallet to claim your guest rounds'
                }
              >
                {isSubmittingBoard ? <Sprite name="helmSpin" width={20} /> : null}
              </GhostButton>
            ) : boardSubmitMessage && onNavigateToLeaderboard ? (
              <GhostButton
                onPress={onNavigateToLeaderboard}
                active
                label="Bounties"
                accessibilityLabel="Open the bounty board"
              >
                {null}
              </GhostButton>
            ) : null}
            {!guestRounds && (boardSubmitMessage || boardSubmitError) ? (
              <Pressable
                onPress={() => {
                  setBoardSubmitMessage(null);
                  setBoardSubmitError(null);
                }}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Dismiss notice"
              >
                <Text style={styles.claimDismiss}>✕</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {phase === 'REVEALED' && guessResult && revealSummary ? (
          <Animated.View style={[styles.verdictWrap, verdictAnimStyle]}>
            <View style={styles.verdictLedge} />
            <View style={styles.verdictPanel}>
              <View style={styles.verdictTop}>
                <View style={styles.verdictText}>
                  <View style={styles.verdictTitleRow}>
                    <Text
                      style={[
                        styles.verdictHeadline,
                        { color: guessResult.is_correct ? EMERALD_INK : colors.strawHatRed },
                      ]}
                    >
                      {guessResult.is_correct ? 'Direct hit' : 'Rugged'}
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
                  <Text style={styles.verdictToken} numberOfLines={1}>
                    ${guessResult.revealed_token.symbol} · {guessResult.revealed_token.name}
                  </Text>
                  <Text style={styles.verdictAddress}>
                    {truncateAddress(guessResult.revealed_token.address)}
                  </Text>
                </View>
                {lastGuessDirection ? (
                  <Sprite
                    key={round?.round_id ?? 'stamp'}
                    name={lastGuessDirection === 'PUMP' ? 'stampPump' : 'stampDump'}
                    width={118}
                  />
                ) : null}
              </View>

              <View style={styles.verdictLedger}>
                <LedgerRow label="Candle 30" value={revealSummary.entryPriceText} />
                <LedgerRow label="Candle 31" value={revealSummary.nextPriceText} />
                <LedgerRow
                  label="Move"
                  value={revealSummary.formattedPct}
                  valueStyle={{
                    color: revealSummary.isPositiveMove ? EMERALD_INK : colors.strawHatRed,
                  }}
                />
              </View>

              <View style={styles.verdictReward}>
                <View style={styles.rewardItem}>
                  <Sprite name="coinSpin" width={22} playing={guessResult.points_awarded > 0} />
                  <Text
                    style={[
                      styles.rewardValue,
                      guessResult.points_awarded > 0
                        ? styles.rewardValueWin
                        : styles.rewardValueMuted,
                    ]}
                  >
                    {guessResult.points_awarded > 0
                      ? `+${formatPoints(guessResult.points_awarded)} pts`
                      : '0 pts'}
                  </Text>
                </View>
                <View style={styles.rewardItem}>
                  <Sprite name="flame" width={22} playing={guessResult.is_correct} />
                  <Text style={styles.rewardValue}>
                    {guessResult.is_correct
                      ? `${guessResult.credited ? guessResult.current_streak : sessionStreak} streak`
                      : 'Streak reset'}
                  </Text>
                </View>
                <Text style={styles.rewardNote} numberOfLines={1}>
                  {guessResult.credited ? 'Credited' : 'Guest'}
                </Text>
              </View>

              <ChunkyButton
                icon={<NextArrowIcon size={36} />}
                accessibilityLabel="Next chart"
                tone={guessResult.is_correct ? 'emerald' : 'gold'}
                onPress={loadNextRound}
                style={styles.verdictCta}
              />
            </View>
          </Animated.View>
        ) : phase === 'TIMED_OUT' ? (
          <Animated.View style={[styles.verdictWrap, verdictAnimStyle]}>
            <View style={styles.verdictLedge} />
            <View style={styles.verdictPanel}>
              <View style={styles.timeoutScene}>
                <Sprite name="sceneTimeout" width={220} loopFps={6} />
              </View>
              <Text style={[styles.verdictHeadline, styles.centered]}>Out of time</Text>
              <Text style={[styles.verdictBody, styles.centered]}>
                No call was locked, so this chart does not count. Your streak is back to 0.
              </Text>
              <ChunkyButton
                icon={<NextArrowIcon size={36} />}
                accessibilityLabel="Next chart"
                onPress={loadNextRound}
                style={styles.verdictCta}
              />
            </View>
          </Animated.View>
        ) : phase === 'ERROR' ? (
          <Animated.View style={[styles.verdictWrap, verdictAnimStyle]}>
            <View style={styles.verdictLedge} />
            <View style={styles.verdictPanel}>
              <Text style={[styles.verdictHeadline, styles.centered]}>Chart squall</Text>
              <Text style={[styles.verdictBody, styles.centered]}>
                {errorMessage ?? 'Could not deal a new mystery chart.'}
              </Text>
              <ChunkyButton
                icon={<RefreshIcon size={30} />}
                accessibilityLabel="Try again"
                onPress={loadNextRound}
                style={styles.verdictCta}
              />
            </View>
          </Animated.View>
        ) : (
          <View style={styles.actionDock}>
            <DuelBar
              onPump={() => handleButtonGuess('PUMP')}
              onDump={() => handleButtonGuess('DUMP')}
              disabled={!inPlay}
              busyLabel={phase === 'SUBMITTING' ? 'Lifting the fog…' : null}
              note={`+${pointsPerHit} pts${hasSeekerSgt ? ' (2×)' : ''}`}
            />
          </View>
        )}
      </View>

      <CoinGeckoAttribution />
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
    paddingHorizontal: 18,
    gap: 12,
    marginTop: 8,
  },
  promptText: {
    flex: 1,
  },
  prompt: {
    ...type.bodyBold,
    fontSize: 18,
    lineHeight: 23,
    color: colors.ivory,
  },
  promptMeta: {
    ...type.caption,
    color: colors.slate,
    marginTop: 1,
  },
  clock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 14,
    backgroundColor: 'rgba(19, 39, 74, 0.85)',
    borderWidth: 2,
    borderColor: colors.ink,
  },
  clockPillUrgent: {
    borderColor: colors.krakenCrimson,
    backgroundColor: 'rgba(255, 51, 88, 0.16)',
  },
  clockSeconds: {
    ...type.figure,
    fontSize: 28,
    lineHeight: 32,
    minWidth: 28,
    textAlign: 'right',
    color: colors.treasureGold,
  },
  clockUrgent: {
    color: colors.krakenCrimson,
  },
  timerTrack: {
    height: 4,
    marginHorizontal: 18,
    marginTop: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(163, 184, 217, 0.16)',
    overflow: 'hidden',
  },
  timerFill: {
    height: '100%',
    width: '100%',
    borderRadius: 999,
    backgroundColor: colors.treasureGold,
    transformOrigin: 'left center',
  },
  timerFillUrgent: {
    backgroundColor: colors.krakenCrimson,
  },

  chartStage: {
    flex: 1,
    minHeight: 150,
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 10,
  },
  chartUnderlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 2,
    borderColor: 'rgba(163, 184, 217, 0.18)',
    borderStyle: 'dashed',
  },
  chartSlot: {
    flex: 1,
  },
  chartCard: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: '#0E2140',
    overflow: 'hidden',
  },
  swipeCueBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(163, 184, 217, 0.18)',
    backgroundColor: 'rgba(11, 26, 51, 0.72)',
  },
  swipeCueSide: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 13,
    letterSpacing: 0.8,
  },
  swipeCueDump: {
    color: colors.krakenCrimson,
    opacity: 0.85,
  },
  swipeCuePump: {
    color: colors.seaDevilEmerald,
    opacity: 0.85,
  },
  swipeCueCenter: {
    fontFamily: fonts.hud,
    fontSize: 10,
    lineHeight: 13,
    letterSpacing: 1,
    color: colors.slate,
    opacity: 0.75,
  },

  claimRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(19, 39, 74, 0.9)',
    borderWidth: 2,
    borderColor: colors.ink,
    borderLeftWidth: 4,
  },
  claimRowPending: {
    borderLeftColor: colors.treasureGold,
  },
  claimRowSuccess: {
    borderLeftColor: colors.seaDevilEmerald,
  },
  claimRowError: {
    borderLeftColor: colors.krakenCrimson,
  },
  claimText: {
    ...type.caption,
    fontSize: 13,
    lineHeight: 17,
    flex: 1,
    color: colors.ivory,
  },
  claimTextError: {
    color: colors.krakenCrimson,
  },
  claimDismiss: {
    fontFamily: fonts.hudBold,
    fontSize: 16,
    color: colors.slate,
    paddingHorizontal: 4,
  },

  actionDock: {
    paddingHorizontal: 16,
  },

  // The verdict is written on cel-shaded parchment that takes the place of the controls
  verdictWrap: {
    marginHorizontal: 16,
    paddingBottom: 4,
  },
  verdictLedge: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 4,
    bottom: 0,
    borderRadius: 12,
    backgroundColor: colors.ink,
  },
  verdictPanel: {
    padding: 14,
    gap: 10,
    borderRadius: 12,
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: colors.parchment,
  },
  verdictTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  verdictText: {
    flex: 1,
  },
  verdictTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  verdictHeadline: {
    ...type.title,
    fontSize: 25,
    lineHeight: 30,
    color: colors.ink,
  },
  callChip: {
    paddingHorizontal: 7,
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
  verdictToken: {
    ...type.bodyBold,
    color: colors.ink,
    marginTop: 2,
  },
  verdictAddress: {
    ...type.mono,
    fontSize: 13,
    color: colors.ink,
    opacity: 0.55,
  },
  verdictBody: {
    ...type.body,
    color: colors.ink,
  },
  centered: {
    textAlign: 'center',
  },
  verdictLedger: {
    gap: 4,
    paddingTop: 8,
    borderTopWidth: 2,
    borderTopColor: colors.ink,
  },
  verdictReward: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  rewardItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  rewardValue: {
    ...type.value,
    fontSize: 18,
    lineHeight: 22,
    color: colors.ink,
  },
  rewardValueWin: {
    color: EMERALD_INK,
  },
  rewardValueMuted: {
    color: colors.sepiaMuted,
  },
  rewardNote: {
    ...type.label,
    flex: 1,
    textAlign: 'right',
    color: colors.ink,
    opacity: 0.62,
    fontFamily: fonts.hud,
  },
  timeoutScene: {
    alignItems: 'center',
  },
  verdictCta: {
    minWidth: 164,
    alignSelf: 'center',
  },
});
