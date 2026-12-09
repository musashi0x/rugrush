import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CoinGeckoAttribution } from '../components/CoinGeckoAttribution';
import { CountdownOverlay } from '../components/CountdownOverlay';
import { LiveChart, formatChartPrice } from '../components/LiveChart';
import {
  CutlassIcon,
  LogPoseIcon,
  MeraFlameIcon,
  SkullCrossIcon,
} from '../components/OnePieceIcons';
import { SwipeCard } from '../components/SwipeCard';
import {
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { ApiError, apiClient } from '../services/apiClient';
import { pirateTheme } from '../theme/pirateTheme';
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
  const computedPct =
    typeof serverPctChange === 'number' && Number.isFinite(serverPctChange)
      ? serverPctChange
      : entryClosePrice > 0
        ? Number(
            (
              ((nextClosePrice - entryClosePrice) / entryClosePrice) *
              100
            ).toFixed(2),
          )
        : 0;
  const prefix = computedPct > 0 ? '+' : '';
  return {
    pctChange: computedPct,
    formattedPct: `${prefix}${computedPct.toFixed(2)}%`,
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
  const [hasLiveCreditedRounds, setHasLiveCreditedRounds] = useState(false);

  // Leaderboard submission state
  const [isSubmittingBoard, setIsSubmittingBoard] = useState(false);
  const [boardSubmitMessage, setBoardSubmitMessage] = useState<string | null>(
    null,
  );
  const [boardSubmitError, setBoardSubmitError] = useState<string | null>(null);

  const phaseRef = useRef<ArcadePhase>(phase);
  phaseRef.current = phase;

  // Reanimated reveal stamp animation
  const revealScale = useSharedValue(0.85);
  const revealOpacity = useSharedValue(0);

  const revealAnimatedStyle = useAnimatedStyle(() => ({
    opacity: revealOpacity.value,
    transform: [{ scale: revealScale.value }],
  }));

  const loadNextRound = useCallback(async () => {
    setPhase('LOADING');
    setErrorMessage(null);
    setGuessResult(null);
    setLastGuessDirection(null);
    setRemainingSeconds(ARCADE_ROUND_SECONDS);
    revealScale.value = 0.85;
    revealOpacity.value = 0;

    try {
      const nextRound = await apiClient.getArcadeRound();
      setRound(nextRound);
      setCardResetKey((prev) => prev + 1);
      setPhase('PLAYING');
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Failed to load anonymized OHLCV chart.';
      setErrorMessage(msg);
      setPhase('ERROR');
    }
  }, [revealOpacity, revealScale]);

  useEffect(() => {
    void loadNextRound();
  }, [loadNextRound]);

  // 10-second countdown timer while PLAYING
  useEffect(() => {
    if (phase !== 'PLAYING' || !round) return;

    const deadlineMs = Date.now() + ARCADE_ROUND_SECONDS * 1000;
    setRemainingSeconds(ARCADE_ROUND_SECONDS);

    const timer = setInterval(() => {
      if (phaseRef.current !== 'PLAYING') return;
      const msLeft = deadlineMs - Date.now();
      const secs = Math.max(0, Math.ceil(msLeft / 1000));
      setRemainingSeconds(secs);

      if (msLeft <= 0) {
        clearInterval(timer);
        setSessionStreak(0);
        setPhase('TIMED_OUT');
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Warning,
        ).catch(() => {});
      }
    }, 200);

    return () => clearInterval(timer);
  }, [phase, round]);

  const handleSwipeGuess = useCallback(
    async (direction: Direction) => {
      if (phaseRef.current !== 'PLAYING' || !round) return;

      setPhase('SUBMITTING');
      setLastGuessDirection(direction);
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
        revealOpacity.value = withTiming(1, { duration: 240 });
        revealScale.value = withSpring(1, { damping: 12, stiffness: 180 });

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
          setHasLiveCreditedRounds(true);
          if (user) {
            await refreshProfile({
              ...user,
              total_points: user.total_points + res.points_awarded,
              current_streak: res.current_streak,
              best_streak: Math.max(user.best_streak, res.current_streak),
            });
          }
        } else {
          setUncreditedRoundIds((prev) =>
            appendUncreditedRound(prev, round.round_id, res.credited),
          );
        }
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Failed to submit Arcade prediction.';
        setErrorMessage(msg);
        setCardResetKey((prev) => prev + 1);
        setPhase('ERROR');
      }
    },
    [debugSgtEnabled, refreshProfile, revealOpacity, revealScale, round, user],
  );

  const handleSubmitLeaderboard = useCallback(async () => {
    if (uncreditedRoundIds.length === 0 || isSubmittingBoard) return;
    if (!isConnected) {
      onNavigateToConnect?.();
      return;
    }

    setIsSubmittingBoard(true);
    setBoardSubmitError(null);
    setBoardSubmitMessage(null);

    try {
      const { message, signature } =
        await signLeaderboardSubmission(uncreditedRoundIds);

      const submitRes = await apiClient.submitLeaderboard({
        round_ids: uncreditedRoundIds,
        signature,
        message,
        debug_sgt: debugSgtEnabled || undefined,
      });

      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => {});

      setUncreditedRoundIds([]);
      setHasLiveCreditedRounds(true);
      setBoardSubmitMessage(
        `Credited +${submitRes.points_credited} pts across ${submitRes.rounds_credited} round(s) • Global Rank #${submitRes.rank}!`,
      );

      if (user) {
        await refreshProfile({
          ...user,
          total_points: submitRes.total_points,
          best_streak: submitRes.best_streak,
        });
      }
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Leaderboard submission cancelled or failed.';
      setBoardSubmitError(msg);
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

  const isFullScreenPlay = phase === 'PLAYING' || phase === 'SUBMITTING';

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={isFullScreenPlay ? styles.hudRoot : styles.flexRoot}>
        {/* Top Arcade HUD Bar */}
        <View style={styles.headerRow}>
          <View style={styles.headerLeft}>
            <View style={styles.titleIconRow}>
              <LogPoseIcon size={20} />
              <Text style={styles.screenTitle}>BLIND ARCADE</Text>
            </View>
            <Text style={styles.screenSubtitle}>
              30 Mystery Candles • Predict #31
            </Text>
          </View>
          <View style={styles.streakBox}>
            <View style={styles.inlineIconRow}>
              <Text style={styles.streakValue}>{sessionStreak}</Text>
              <MeraFlameIcon size={16} />
              <Text style={styles.streakValue}> / {sessionPoints}p</Text>
            </View>
            <Text style={styles.streakLabel}>
              {hasSeekerSgt ? 'SGT 2X READY' : 'STREAK / PTS'}
            </Text>
          </View>
        </View>

        {/* Active 30-Candle Full-Screen Arcade HUD */}
        {isFullScreenPlay && round ? (
          <View style={styles.playHudStage}>
            <View style={styles.timerStrip}>
              <View style={styles.timerInfoCol}>
                <View style={styles.roundBadge}>
                  <Text style={styles.roundIdLabel}>
                    ROUND #{round.round_id.slice(0, 8).toUpperCase()}
                  </Text>
                </View>
                <Text style={styles.timerPrompt}>
                  Will Candle 31 close ABOVE or BELOW Candle 30?
                </Text>
              </View>
              <CountdownOverlay
                remainingSeconds={remainingSeconds}
                totalSeconds={ARCADE_ROUND_SECONDS}
                size={74}
              />
            </View>

            {/* Chart directly inside SwipeCard */}
            <View style={styles.swipeStageCenter}>
              <SwipeCard
                onSwipe={(dir) => void handleSwipeGuess(dir)}
                disabled={phase === 'SUBMITTING'}
                resetKey={cardResetKey}
                style={styles.chartSwipeCard}
              >
                <View style={styles.blindPosterHeader}>
                  <Text style={styles.blindPosterHeadline}>
                    MYSTERY SOLANA POOL
                  </Text>
                  <Text style={styles.blindTimeframePill}>
                    {round.timeframe.toUpperCase()}
                  </Text>
                </View>

                <LiveChart
                  mode="candlestick"
                  candles={round.candles}
                  timeframe={round.timeframe}
                  height={196}
                />

                <View style={styles.blindPosterFooter}>
                  {phase === 'SUBMITTING' ? (
                    <View style={styles.inlineSpinnerRow}>
                      <ActivityIndicator color={pirateTheme.colors.ink} />
                      <Text style={styles.submittingText}>
                        Resolving Candle 31 ({lastGuessDirection})...
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.blindPosterSub}>
                      ◀ SWIPE DUMP • SWIPE PUMP ▶
                    </Text>
                  )}
                </View>
              </SwipeCard>
            </View>

            {/* Thumb-Zone Arcade Triggers */}
            <View style={styles.quickActionRow}>
              <Pressable
                onPress={() => void handleSwipeGuess('DUMP')}
                disabled={phase === 'SUBMITTING'}
                style={({ pressed }) => [
                  styles.quickDumpButton,
                  phase === 'SUBMITTING' && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.quickDumpText}>◀ DUMP</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleSwipeGuess('PUMP')}
                disabled={phase === 'SUBMITTING'}
                style={({ pressed }) => [
                  styles.quickPumpButton,
                  phase === 'SUBMITTING' && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.quickPumpText}>PUMP ▶</Text>
              </Pressable>
            </View>

            {uncreditedRoundIds.length > 0 ? (
              <Pressable
                onPress={() => void handleSubmitLeaderboard()}
                disabled={isSubmittingBoard}
                style={({ pressed }) => [
                  styles.compactClaimBanner,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.compactClaimText}>
                  {isConnected
                    ? `CLAIM ${uncreditedRoundIds.length} GUEST ROUND(S) TO BOUNTY BOARD ▶`
                    : `CONNECT WALLET TO CLAIM ${uncreditedRoundIds.length} GUEST ROUND(S) ▶`}
                </Text>
              </Pressable>
            ) : null}

            <View style={styles.attributionFooter}>
              <CoinGeckoAttribution />
            </View>
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Loading State */}
            {phase === 'LOADING' ? (
              <View style={styles.loadingCard}>
                <LogPoseIcon size={42} />
                <ActivityIndicator size="large" color={pirateTheme.colors.treasureGold} />
                <Text style={styles.loadingTitle}>DEALING MYSTERY CHART...</Text>
                <Text style={styles.loadingSubtitle}>
                  Stripping token identity & timestamps
                </Text>
              </View>
            ) : null}

            {/* Error State */}
            {phase === 'ERROR' ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorTitle}>CHART SQUALL</Text>
                <Text style={styles.errorText}>
                  {errorMessage ?? 'Unable to load Blind Chart Arcade round.'}
                </Text>
                <Pressable
                  onPress={() => void loadNextRound()}
                  style={styles.goldButton}
                >
                  <Text style={styles.goldButtonText}>NEXT CHART</Text>
                </Pressable>
              </View>
            ) : null}

            {/* Timeout View */}
            {phase === 'TIMED_OUT' ? (
              <View style={styles.timeoutCard}>
                <View style={styles.inlineIconRow}>
                  <LogPoseIcon size={22} />
                  <Text style={styles.timeoutTitle}>TIME&apos;S UP — MISSED CHART!</Text>
                </View>
                <Text style={styles.timeoutBody}>
                  The 10-second Log Pose expired before you locked a call. Your
                  session streak has been reset to 0.
                </Text>
                <Pressable
                  onPress={() => void loadNextRound()}
                  style={({ pressed }) => [
                    styles.goldButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.goldButtonText}>NEXT CHART ▶</Text>
                </Pressable>
              </View>
            ) : null}

        {/* Wanted Poster Identity & % Delta Reveal View */}
        {phase === 'REVEALED' && guessResult && revealSummary ? (
          <Animated.View style={[styles.revealPosterCard, revealAnimatedStyle]}>
            <View style={styles.revealTopBanner}>
              <View style={styles.inlineIconRow}>
                {guessResult.is_correct ? (
                  <CutlassIcon size={20} color={pirateTheme.colors.ink} />
                ) : (
                  <SkullCrossIcon size={20} color={pirateTheme.colors.ivory} />
                )}
                <Text style={styles.revealVerdict}>
                  {guessResult.is_correct ? 'DIRECT HIT!' : 'RUGGED CALL!'}
                </Text>
              </View>
              <View
                style={[
                  styles.creditPill,
                  guessResult.credited
                    ? styles.creditedLivePill
                    : styles.guestPendingPill,
                ]}
              >
                <Text style={styles.creditPillText}>
                  {guessResult.credited
                    ? 'CREDITED LIVE'
                    : 'GUEST ROUND • CLAIM BELOW'}
                </Text>
              </View>
            </View>

            <View style={styles.revealedTokenBox}>
              <Text style={styles.revealedLabel}>REVEALED TOKEN IDENTITY</Text>
              <Text style={styles.revealedSymbol}>
                ${guessResult.revealed_token.symbol}
              </Text>
              <Text style={styles.revealedName}>
                {guessResult.revealed_token.name}
              </Text>
              <Text style={styles.revealedAddress}>
                {truncateAddress(guessResult.revealed_token.address)}
              </Text>
            </View>

            <View style={styles.deltaCompareGrid}>
              <View style={styles.deltaCell}>
                <Text style={styles.deltaCellLabel}>CANDLE 30</Text>
                <Text style={styles.deltaCellValue}>
                  {revealSummary.entryPriceText}
                </Text>
              </View>
              <View style={styles.deltaCell}>
                <Text style={styles.deltaCellLabel}>CANDLE 31</Text>
                <Text style={styles.deltaCellValue}>
                  {revealSummary.nextPriceText}
                </Text>
              </View>
              <View
                style={[
                  styles.deltaCell,
                  revealSummary.isPositiveMove
                    ? styles.deltaCellGreen
                    : styles.deltaCellRed,
                ]}
              >
                <Text style={styles.deltaCellLabel}>MOVE</Text>
                <Text style={styles.deltaCellValue}>
                  {revealSummary.formattedPct}
                </Text>
              </View>
            </View>

            <View style={styles.rewardSummaryRow}>
              <Text style={styles.rewardText}>
                Points: +{guessResult.points_awarded}
              </Text>
              <View style={styles.inlineIconRow}>
                <Text style={styles.rewardText}>
                  Streak: {sessionStreak}
                </Text>
                <MeraFlameIcon size={15} />
              </View>
            </View>

            <Pressable
              onPress={() => void loadNextRound()}
              style={({ pressed }) => [
                styles.goldButton,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.goldButtonText}>NEXT CHART ▶</Text>
            </Pressable>
          </Animated.View>
        ) : null}

        {/* MWA-Signed Leaderboard Reconciliation Card */}
        <View style={styles.leaderboardSubmitCard}>
          <View style={styles.submitHeaderRow}>
            <Text style={styles.submitTitle}>GRAND LINE SCORE LEDGER</Text>
            <View style={styles.statusChip}>
              <Text style={styles.statusChipText}>
                {uncreditedRoundIds.length > 0
                  ? `${uncreditedRoundIds.length} UNCREDITED`
                  : hasLiveCreditedRounds
                    ? 'ALREADY CREDITED LIVE'
                    : 'PLAY TO SCORE'}
              </Text>
            </View>
          </View>

          {uncreditedRoundIds.length > 0 ? (
            <>
              <Text style={styles.submitBody}>
                {isConnected
                  ? `You have ${uncreditedRoundIds.length} guest round(s) ready to verify with an MWA Ed25519 signature and credit to the global leaderboard.`
                  : `You played ${uncreditedRoundIds.length} round(s) as a guest! Connect your Solana wallet to sign & claim those points onto the leaderboard.`}
              </Text>
              <Pressable
                onPress={() => void handleSubmitLeaderboard()}
                disabled={isSubmittingBoard}
                style={({ pressed }) => [
                  styles.hakiButton,
                  isSubmittingBoard && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                {isSubmittingBoard ? (
                  <View style={styles.inlineSpinnerRow}>
                    <ActivityIndicator color={pirateTheme.colors.ivory} />
                    <Text style={styles.hakiButtonText}>
                      SIGNING VIA MWA...
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.hakiButtonText}>
                    {isConnected
                      ? `SIGN & SUBMIT ${uncreditedRoundIds.length} ROUND(S)`
                      : 'CONNECT WALLET TO CLAIM SCORE'}
                  </Text>
                )}
              </Pressable>
            </>
          ) : (
            <Text style={styles.submitBody}>
              {hasLiveCreditedRounds
                ? 'Already credited live — signed-in Arcade guesses credit automatically to your Grand Line bounty.'
                : 'Make your first prediction above! Guest rounds can be claimed anytime with an MWA signature.'}
            </Text>
          )}

          {boardSubmitMessage ? (
            <View style={styles.successBanner}>
              <Text style={styles.successBannerText}>{boardSubmitMessage}</Text>
              {onNavigateToLeaderboard ? (
                <Pressable onPress={onNavigateToLeaderboard}>
                  <Text style={styles.viewBoardLink}>VIEW BOUNTY BOARD →</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {boardSubmitError ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorBannerText}>{boardSubmitError}</Text>
            </View>
          ) : null}
        </View>

        <CoinGeckoAttribution />
      </ScrollView>
        )}
      </View>
    </SafeAreaView>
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

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: pirateTheme.colors.abyssalSea,
  },
  hudRoot: {
    flex: 1,
    paddingHorizontal: pirateTheme.spacing.lg,
    paddingTop: pirateTheme.spacing.sm,
    paddingBottom: pirateTheme.spacing.xs,
    gap: pirateTheme.spacing.sm,
  },
  flexRoot: {
    flex: 1,
    paddingHorizontal: pirateTheme.spacing.lg,
    paddingTop: pirateTheme.spacing.sm,
  },
  titleIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  playHudStage: {
    flex: 1,
    justifyContent: 'space-between',
    gap: pirateTheme.spacing.sm,
  },
  roundBadge: {
    alignSelf: 'flex-start',
    backgroundColor: pirateTheme.colors.strawHatRed,
    borderRadius: pirateTheme.radii.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  swipeStageCenter: {
    flex: 1,
    justifyContent: 'center',
  },
  chartSwipeCard: {
    gap: pirateTheme.spacing.xs,
  },
  blindPosterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  blindTimeframePill: {
    fontSize: 10,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
    backgroundColor: pirateTheme.colors.ink,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: pirateTheme.radii.pill,
    overflow: 'hidden',
  },
  blindPosterFooter: {
    alignItems: 'center',
    paddingTop: 2,
  },
  compactClaimBanner: {
    backgroundColor: pirateTheme.colors.seekerHakiViolet,
    borderRadius: pirateTheme.radii.md,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
    ...pirateTheme.celShadow(2, 2, pirateTheme.colors.ink),
  },
  compactClaimText: {
    fontSize: 11,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
    letterSpacing: 0.6,
  },
  attributionFooter: {
    alignItems: 'center',
  },
  scrollContent: {
    padding: pirateTheme.spacing.lg,
    gap: pirateTheme.spacing.md,
    paddingBottom: pirateTheme.spacing.xxl,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: pirateTheme.spacing.sm,
  },
  headerLeft: {
    flex: 1,
    gap: 2,
  },
  screenTitle: {
    ...pirateTheme.typography.heroTitle,
    fontSize: 22,
    color: pirateTheme.colors.treasureGold,
  },
  screenSubtitle: {
    ...pirateTheme.typography.muted,
    fontSize: 12,
  },
  streakBox: {
    backgroundColor: pirateTheme.colors.pirateHull,
    borderRadius: pirateTheme.radii.md,
    paddingHorizontal: pirateTheme.spacing.sm + 2,
    paddingVertical: 6,
    alignItems: 'flex-end',
    ...pirateTheme.celBorder(2, pirateTheme.colors.treasureGold),
  },
  streakValue: {
    fontSize: 14,
    fontWeight: '900',
    color: pirateTheme.colors.treasureGold,
    fontVariant: ['tabular-nums'],
  },
  streakLabel: {
    fontSize: 9,
    fontWeight: '800',
    color: pirateTheme.colors.slate,
    letterSpacing: 0.6,
  },
  loadingCard: {
    ...pirateTheme.surfaces.hullCard,
    padding: pirateTheme.spacing.xl,
    alignItems: 'center',
    gap: pirateTheme.spacing.sm,
  },
  loadingTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: pirateTheme.colors.treasureGold,
    letterSpacing: 1,
  },
  loadingSubtitle: {
    ...pirateTheme.typography.muted,
    textAlign: 'center',
  },
  errorCard: {
    ...pirateTheme.surfaces.hullCard,
    borderColor: pirateTheme.colors.krakenCrimson,
    padding: pirateTheme.spacing.lg,
    gap: pirateTheme.spacing.md,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: '900',
    color: pirateTheme.colors.krakenCrimson,
    letterSpacing: 1,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '700',
    color: pirateTheme.colors.ivory,
  },
  playSection: {
    gap: pirateTheme.spacing.md,
  },
  timerStrip: {
    ...pirateTheme.surfaces.hullCard,
    paddingHorizontal: pirateTheme.spacing.md,
    paddingVertical: pirateTheme.spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: pirateTheme.spacing.sm,
  },
  timerInfoCol: {
    flex: 1,
    gap: 4,
  },
  roundIdLabel: {
    fontSize: 11,
    fontWeight: '900',
    color: pirateTheme.colors.treasureGold,
    letterSpacing: 1,
  },
  timerPrompt: {
    fontSize: 13,
    fontWeight: '700',
    color: pirateTheme.colors.ivory,
    lineHeight: 18,
  },
  blindPosterBody: {
    alignItems: 'center',
    gap: 4,
    paddingVertical: pirateTheme.spacing.xs,
  },
  blindPosterHeadline: {
    fontSize: 18,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    letterSpacing: 0.8,
  },
  blindPosterSub: {
    fontSize: 12,
    fontWeight: '700',
    color: pirateTheme.colors.ink,
    opacity: 0.8,
    textAlign: 'center',
  },
  inlineSpinnerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: pirateTheme.spacing.sm,
    marginTop: 4,
  },
  submittingText: {
    fontSize: 12,
    fontWeight: '800',
    color: pirateTheme.colors.ink,
  },
  quickActionRow: {
    flexDirection: 'row',
    gap: pirateTheme.spacing.md,
  },
  quickDumpButton: {
    flex: 1,
    ...pirateTheme.surfaces.crimsonAction,
    paddingVertical: 13,
    alignItems: 'center',
  },
  quickDumpText: {
    fontSize: 14,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
    letterSpacing: 0.8,
  },
  quickPumpButton: {
    flex: 1,
    ...pirateTheme.surfaces.emeraldAction,
    paddingVertical: 13,
    alignItems: 'center',
  },
  quickPumpText: {
    fontSize: 14,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    letterSpacing: 0.8,
  },
  timeoutCard: {
    ...pirateTheme.surfaces.hullCard,
    borderColor: pirateTheme.colors.treasureGold,
    padding: pirateTheme.spacing.lg,
    gap: pirateTheme.spacing.md,
  },
  timeoutTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: pirateTheme.colors.treasureGold,
    letterSpacing: 0.8,
  },
  timeoutBody: {
    ...pirateTheme.typography.muted,
    lineHeight: 20,
  },
  revealPosterCard: {
    ...pirateTheme.surfaces.wantedPoster,
    padding: pirateTheme.spacing.lg,
    gap: pirateTheme.spacing.md,
  },
  revealTopBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: pirateTheme.spacing.sm,
    flexWrap: 'wrap',
  },
  revealVerdict: {
    fontSize: 20,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    letterSpacing: 0.8,
  },
  creditPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: pirateTheme.radii.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  creditedLivePill: {
    backgroundColor: pirateTheme.colors.seaDevilEmerald,
  },
  guestPendingPill: {
    backgroundColor: pirateTheme.colors.treasureGold,
  },
  creditPillText: {
    fontSize: 9,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    letterSpacing: 0.6,
  },
  revealedTokenBox: {
    backgroundColor: pirateTheme.colors.abyssalSea,
    borderRadius: pirateTheme.radii.md,
    padding: pirateTheme.spacing.md,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
    gap: 2,
  },
  revealedLabel: {
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1,
    color: pirateTheme.colors.treasureGold,
  },
  revealedSymbol: {
    fontSize: 26,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
  },
  revealedName: {
    fontSize: 14,
    fontWeight: '700',
    color: pirateTheme.colors.parchment,
  },
  revealedAddress: {
    fontSize: 11,
    fontWeight: '600',
    color: pirateTheme.colors.slate,
    fontVariant: ['tabular-nums'],
  },
  deltaCompareGrid: {
    flexDirection: 'row',
    gap: pirateTheme.spacing.xs + 2,
  },
  deltaCell: {
    flex: 1,
    backgroundColor: pirateTheme.colors.parchmentEdge,
    borderRadius: pirateTheme.radii.sm,
    padding: pirateTheme.spacing.sm,
    alignItems: 'center',
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
    gap: 2,
  },
  deltaCellGreen: {
    backgroundColor: pirateTheme.colors.seaDevilEmerald,
  },
  deltaCellRed: {
    backgroundColor: pirateTheme.colors.krakenCrimson,
  },
  deltaCellLabel: {
    fontSize: 9,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    opacity: 0.75,
  },
  deltaCellValue: {
    fontSize: 12,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    fontVariant: ['tabular-nums'],
  },
  rewardSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rewardText: {
    fontSize: 15,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
  },
  goldButton: {
    ...pirateTheme.surfaces.goldAction,
    paddingVertical: 13,
    paddingHorizontal: pirateTheme.spacing.lg,
    alignItems: 'center',
  },
  goldButtonText: {
    fontSize: 14,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    letterSpacing: 0.8,
  },
  leaderboardSubmitCard: {
    ...pirateTheme.surfaces.hullCard,
    padding: pirateTheme.spacing.md,
    gap: pirateTheme.spacing.sm,
  },
  submitHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: pirateTheme.spacing.sm,
  },
  submitTitle: {
    ...pirateTheme.typography.sectionHeading,
    fontSize: 13,
  },
  statusChip: {
    backgroundColor: pirateTheme.colors.abyssalSea,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: pirateTheme.radii.pill,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  statusChipText: {
    fontSize: 9,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
    letterSpacing: 0.5,
  },
  submitBody: {
    ...pirateTheme.typography.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  hakiButton: {
    backgroundColor: pirateTheme.colors.seekerHakiViolet,
    borderRadius: pirateTheme.radii.md,
    paddingVertical: 12,
    paddingHorizontal: pirateTheme.spacing.md,
    alignItems: 'center',
    ...pirateTheme.celBorder(3, pirateTheme.colors.ink),
    ...pirateTheme.celShadow(3, 3, pirateTheme.colors.ink),
  },
  hakiButtonText: {
    fontSize: 12,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
    letterSpacing: 0.8,
  },
  successBanner: {
    backgroundColor: 'rgba(0, 229, 160, 0.14)',
    borderRadius: pirateTheme.radii.sm,
    padding: pirateTheme.spacing.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.seaDevilEmerald),
    gap: 4,
  },
  successBannerText: {
    fontSize: 12,
    fontWeight: '800',
    color: pirateTheme.colors.seaDevilEmerald,
  },
  viewBoardLink: {
    fontSize: 11,
    fontWeight: '900',
    color: pirateTheme.colors.treasureGold,
    textDecorationLine: 'underline',
  },
  errorBanner: {
    backgroundColor: 'rgba(255, 51, 88, 0.16)',
    borderRadius: pirateTheme.radii.sm,
    padding: pirateTheme.spacing.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.krakenCrimson),
  },
  errorBannerText: {
    fontSize: 12,
    fontWeight: '700',
    color: pirateTheme.colors.krakenCrimson,
  },
  inlineIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  pressed: {
    transform: [{ translateX: 2 }, { translateY: 2 }],
  },
  disabled: {
    opacity: 0.55,
  },
});
