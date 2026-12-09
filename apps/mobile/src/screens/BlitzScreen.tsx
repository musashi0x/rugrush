import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CoinGeckoAttribution } from '../components/CoinGeckoAttribution';
import { CountdownOverlay } from '../components/CountdownOverlay';
import {
  LiveChart,
  formatChartPrice,
  type PriceSample,
} from '../components/LiveChart';
import {
  HakiBoltIcon,
  JollyRogerIcon,
  LogPoseIcon,
  MeraFlameIcon,
  SkullCrossIcon,
} from '../components/OnePieceIcons';
import { SwipeCard } from '../components/SwipeCard';
import { useBlitzBet } from '../hooks/useBlitzBet';
import {
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { useShakeToSkip } from '../hooks/useShakeToSkip';
import { ApiError, apiClient } from '../services/apiClient';
import { pirateTheme } from '../theme/pirateTheme';
import type {
  BlitzSettleResponse,
  BlitzToken,
  Direction,
} from '../types/api';

const BLITZ_DURATION_SECONDS = 60;
const BLITZ_POLL_INTERVAL_MS = 3000;

export interface ActiveBlitzRound {
  betId: string;
  entryPrice: number;
  expiresAt: number;
  seekerMultiplier: 1 | 2;
  direction: Direction;
  token: BlitzToken;
}

export interface BlitzScreenProps {
  auth?: UseMwaAuthReturn;
  onNavigateToConnect?: () => void;
}

export function formatUsdCompact(value: number): string {
  if (!Number.isFinite(value)) return '$0';
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

export function formatSignedPct(pct: number): string {
  if (!Number.isFinite(pct)) return '0.00%';
  const prefix = pct > 0 ? '+' : '';
  return `${prefix}${pct.toFixed(2)}%`;
}

export interface BlitzCountdownTickResult {
  remainingSeconds: number;
  shouldTriggerHeartbeat: boolean;
  shouldStopTimer: boolean;
  shouldAutoSettle: boolean;
}

export function evaluateBlitzCountdownTick(params: {
  expiresAtMs: number;
  nowMs: number;
  lastHeartbeatSecond: number | null;
  autoSettleTriggered: boolean;
  settleInFlight: boolean;
}): BlitzCountdownTickResult {
  const msLeft = params.expiresAtMs - params.nowMs;
  const remainingSeconds = Math.max(0, Math.ceil(msLeft / 1000));
  const shouldTriggerHeartbeat =
    remainingSeconds > 0 &&
    remainingSeconds <= 5 &&
    params.lastHeartbeatSecond !== remainingSeconds;
  const shouldStopTimer = msLeft <= 0;
  const shouldAutoSettle =
    msLeft <= 0 && !params.autoSettleTriggered && !params.settleInFlight;

  return {
    remainingSeconds,
    shouldTriggerHeartbeat,
    shouldStopTimer,
    shouldAutoSettle,
  };
}

function truncateAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function BlitzScreenContent({
  auth,
  onNavigateToConnect,
}: {
  auth: UseMwaAuthReturn;
  onNavigateToConnect?: () => void;
}) {
  const {
    user,
    walletAddress,
    mwaAuthToken,
    isConnected,
    hasSeekerSgt,
    debugSgtEnabled,
    refreshProfile,
  } = auth;

  const { isPlacingBet, placeBet, clearError: clearBetError } = useBlitzBet();

  const [tokens, setTokens] = useState<BlitzToken[]>([]);
  const [deckIndex, setDeckIndex] = useState(0);
  const [isLoadingFeed, setIsLoadingFeed] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [cardResetKey, setCardResetKey] = useState(0);

  // Active 60s wager state
  const [activeRound, setActiveRound] = useState<ActiveBlitzRound | null>(null);
  const [priceSamples, setPriceSamples] = useState<PriceSample[]>([]);
  const [remainingSeconds, setRemainingSeconds] = useState(BLITZ_DURATION_SECONDS);
  const [isSettling, setIsSettling] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);
  const [settlementResult, setSettlementResult] =
    useState<BlitzSettleResponse | null>(null);

  // SGT Spyglass X-Ray state (unlocked once per session)
  const [xRayOpen, setXRayOpen] = useState(false);
  const [xRayUsedTokenAddress, setXRayUsedTokenAddress] = useState<string | null>(
    null,
  );
  const [xRayNotice, setXRayNotice] = useState<string | null>(null);

  const settleStartedRef = useRef(false);
  const lastHeartbeatSecondRef = useRef<number | null>(null);

  const currentToken = useMemo(() => {
    if (tokens.length === 0) return null;
    return tokens[deckIndex % tokens.length] ?? null;
  }, [deckIndex, tokens]);

  const loadFeed = useCallback(async () => {
    setIsLoadingFeed(true);
    setFeedError(null);
    try {
      const res = await apiClient.getBlitzFeed();
      setTokens(res.tokens ?? []);
      setDeckIndex(0);
      setCardResetKey((prev) => prev + 1);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to fetch trending Solana pools.';
      setFeedError(msg);
    } finally {
      setIsLoadingFeed(false);
    }
  }, []);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  const skipToNextCard = useCallback(() => {
    if (tokens.length === 0 || activeRound || isPlacingBet || isSettling) {
      return;
    }
    setActionBanner(null);
    setXRayNotice(null);
    setDeckIndex((prev) => (prev + 1) % tokens.length);
    setCardResetKey((prev) => prev + 1);
    void Haptics.selectionAsync().catch(() => {});
  }, [activeRound, isPlacingBet, isSettling, tokens.length]);

  useShakeToSkip({
    enabled:
      Boolean(currentToken) &&
      tokens.length > 1 &&
      !activeRound &&
      !isPlacingBet &&
      !isSettling &&
      !settlementResult &&
      !xRayOpen,
    onShake: skipToNextCard,
  });

  const handleOpenSpyglassXRay = useCallback(() => {
    if (!currentToken) return;
    setXRayNotice(null);

    if (!hasSeekerSgt) {
      setXRayOpen(true);
      return;
    }

    if (
      xRayUsedTokenAddress !== null &&
      xRayUsedTokenAddress !== currentToken.token_address
    ) {
      setXRayNotice(
        'Complimentary session Spyglass X-Ray was already used on another token.',
      );
      return;
    }

    setXRayUsedTokenAddress(currentToken.token_address);
    setXRayOpen(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [currentToken, hasSeekerSgt, xRayUsedTokenAddress]);

  const executeSettle = useCallback(
    async (round: ActiveBlitzRound) => {
      if (settleStartedRef.current) return;
      settleStartedRef.current = true;
      setIsSettling(true);
      setSettleError(null);

      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          const settled = await apiClient.settleBlitzBet(round.betId, {
            debug_sgt: debugSgtEnabled || undefined,
          });
          setSettlementResult(settled);
          setActiveRound(null);
          setIsSettling(false);

          if (settled.status === 'WON') {
            void Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success,
            ).catch(() => {});
          } else if (settled.status === 'TIE') {
            void Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Warning,
            ).catch(() => {});
          } else {
            void Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Error,
            ).catch(() => {});
          }

          if (user) {
            await refreshProfile({
              ...user,
              total_points: user.total_points + settled.points_awarded,
              current_streak: settled.current_streak,
              best_streak: Math.max(user.best_streak, settled.current_streak),
            });
          }
          return;
        } catch (err) {
          lastErr = err;
          const retryable =
            err instanceof ApiError
              ? err.status === 409 || err.status >= 500 || err.status === 0
              : true;
          if (!retryable || attempt === 4) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }

      settleStartedRef.current = false;
      setIsSettling(false);
      const msg =
        lastErr instanceof ApiError
          ? lastErr.message
          : lastErr instanceof Error
            ? lastErr.message
            : 'Settlement delayed. Tap retry to settle your Blitz bet.';
      setSettleError(msg);
    },
    [debugSgtEnabled, refreshProfile, user],
  );

  const executeSettleRef = useRef(executeSettle);
  executeSettleRef.current = executeSettle;

  // Active 60s countdown + final-5s heartbeat haptics + auto-settle at t >= expires_at
  useEffect(() => {
    if (!activeRound) return;

    settleStartedRef.current = false;
    lastHeartbeatSecondRef.current = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let autoSettleTriggered = false;

    const updateTick = () => {
      const tick = evaluateBlitzCountdownTick({
        expiresAtMs: activeRound.expiresAt,
        nowMs: Date.now(),
        lastHeartbeatSecond: lastHeartbeatSecondRef.current,
        autoSettleTriggered,
        settleInFlight: settleStartedRef.current,
      });

      setRemainingSeconds(tick.remainingSeconds);

      if (tick.shouldTriggerHeartbeat) {
        lastHeartbeatSecondRef.current = tick.remainingSeconds;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(
          () => {},
        );
      }

      if (tick.shouldStopTimer && timer !== null) {
        clearInterval(timer);
        timer = null;
      }

      if (tick.shouldAutoSettle) {
        autoSettleTriggered = true;
        void executeSettleRef.current(activeRound);
      }
    };

    updateTick();
    if (!autoSettleTriggered) {
      timer = setInterval(updateTick, 500);
    }

    return () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, [activeRound]);

  // 3-second CoinGecko proxy price polling during active Blitz round
  useEffect(() => {
    if (!activeRound) return;
    let cancelled = false;

    const pollPrice = async () => {
      try {
        const res = await apiClient.getBlitzPrice(
          activeRound.token.token_address,
        );
        if (cancelled) return;
        setPriceSamples((prev) => [
          ...prev.slice(-39),
          {
            timestamp: res.updated_at || Date.now(),
            price: res.price_usd,
          },
        ]);
      } catch {
        // Transient 3s poll errors are tolerated; next tick will recover
      }
    };

    const interval = setInterval(() => {
      void pollPrice();
    }, BLITZ_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [activeRound]);

  const handleSwipeDecision = useCallback(
    async (direction: Direction) => {
      if (!currentToken || activeRound || isPlacingBet) return;

      clearBetError();
      setActionBanner(null);

      if (!isConnected || !walletAddress) {
        setActionBanner(
          'Connect your Solana wallet via MWA before placing a 0.05 SOL Blitz wager.',
        );
        setCardResetKey((prev) => prev + 1);
        return;
      }

      try {
        const betRes = await placeBet({
          tokenAddress: currentToken.token_address,
          tokenSymbol: currentToken.symbol,
          direction,
          walletAddress,
          mwaAuthToken,
          debugSgt: debugSgtEnabled,
        });

        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => {});

        setSettlementResult(null);
        setSettleError(null);
        setRemainingSeconds(BLITZ_DURATION_SECONDS);
        setPriceSamples([{ timestamp: Date.now(), price: betRes.entry_price }]);
        setActiveRound({
          betId: betRes.bet_id,
          entryPrice: betRes.entry_price,
          expiresAt: betRes.expires_at,
          seekerMultiplier: betRes.seeker_multiplier,
          direction,
          token: currentToken,
        });
      } catch (err) {
        // MWA cancellation or tx error: snap card back cleanly without placing bet
        const msg =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Wager cancelled or failed. Card returned to deck.';
        setActionBanner(msg);
        setCardResetKey((prev) => prev + 1);
      }
    },
    [
      activeRound,
      clearBetError,
      currentToken,
      debugSgtEnabled,
      isConnected,
      isPlacingBet,
      mwaAuthToken,
      placeBet,
      walletAddress,
    ],
  );

  const handleCloseSettlement = useCallback(() => {
    setSettlementResult(null);
    setSettleError(null);
    setPriceSamples([]);
    if (tokens.length > 0) {
      setDeckIndex((prev) => (prev + 1) % tokens.length);
    }
    setCardResetKey((prev) => prev + 1);
  }, [tokens.length]);

  const isFullScreenHud = Boolean(activeRound || (!isLoadingFeed && !feedError && currentToken));

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={isFullScreenHud ? styles.hudRoot : styles.flexRoot}>
        {/* Top Blitz HUD Header */}
        <View style={styles.headerRow}>
          <View style={styles.headerLeft}>
            <View style={styles.titleIconRow}>
              <HakiBoltIcon size={20} />
              <Text style={styles.screenTitle}>LIVE 60S BLITZ</Text>
            </View>
            <Text style={styles.screenSubtitle}>
              0.05 SOL Wager • 0.095 SOL Payout
            </Text>
          </View>
          <View
            style={[
              styles.multiplierPill,
              hasSeekerSgt ? styles.hakiActivePill : styles.standardPill,
            ]}
          >
            <Text style={styles.multiplierText}>
              {hasSeekerSgt ? 'SGT 2X PTS' : '1X PTS'}
            </Text>
          </View>
        </View>

        {isFullScreenHud ? (
          <View style={styles.blitzHudStage}>

        {/* Active 60s Blitz Round View */}
        {activeRound ? (
          <View style={styles.activeHullCard}>
            <View style={styles.activeTopRow}>
              <View style={styles.activeTokenCol}>
                <View style={styles.directionRow}>
                  <View
                    style={[
                      styles.directionBadge,
                      activeRound.direction === 'PUMP'
                        ? styles.pumpBadge
                        : styles.dumpBadge,
                    ]}
                  >
                    <Text style={styles.directionBadgeText}>
                      CALL: {activeRound.direction}
                    </Text>
                  </View>
                  <Text style={styles.multiplierTag}>
                    {activeRound.seekerMultiplier}X BOUNTY
                  </Text>
                </View>
                <Text style={styles.activeSymbol}>
                  ${activeRound.token.symbol}
                </Text>
                <Text style={styles.activeName} numberOfLines={1}>
                  {activeRound.token.name}
                </Text>
              </View>

              <CountdownOverlay
                remainingSeconds={remainingSeconds}
                totalSeconds={BLITZ_DURATION_SECONDS}
                title={isSettling ? 'SETTLING' : 'EXPIRES'}
                size={98}
              />
            </View>

            <LiveChart
              mode="sparkline"
              samples={priceSamples}
              entryPrice={activeRound.entryPrice}
              direction={activeRound.direction}
              height={176}
            />

            {isSettling ? (
              <View style={styles.settlingBanner}>
                <ActivityIndicator color={pirateTheme.colors.treasureGold} />
                <Text style={styles.settlingText}>
                  Settling on Solana Devnet Vault...
                </Text>
              </View>
            ) : null}

            {settleError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{settleError}</Text>
                <Pressable
                  onPress={() => void executeSettle(activeRound)}
                  style={styles.retryButton}
                >
                  <Text style={styles.retryButtonText}>RETRY SETTLEMENT</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : currentToken ? (
          <View style={styles.deckSection}>
            {/* Deck Controls Row */}
            <View style={styles.deckMetaRow}>
              <Text style={styles.deckCounter}>
                POOL {(deckIndex % tokens.length) + 1} / {tokens.length}
              </Text>
              <View style={styles.deckActions}>
                <Pressable
                  onPress={skipToNextCard}
                  disabled={isPlacingBet}
                  style={({ pressed }) => [
                    styles.skipButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.skipButtonText}>SHAKE / SKIP ↻</Text>
                </Pressable>
              </View>
            </View>

            {/* Swipeable Cel-Shaded Wanted Poster Card */}
            <SwipeCard
              onSwipe={(dir) => void handleSwipeDecision(dir)}
              disabled={isPlacingBet}
              resetKey={cardResetKey}
            >
              <View style={styles.tokenHeaderRow}>
                <View style={styles.tokenIdentity}>
                  <Text style={styles.tokenSymbol}>${currentToken.symbol}</Text>
                  <Text style={styles.tokenName} numberOfLines={1}>
                    {currentToken.name}
                  </Text>
                  <Text style={styles.tokenAddress}>
                    {truncateAddress(currentToken.token_address)}
                  </Text>
                </View>

                <View style={styles.priceBox}>
                  <Text style={styles.bountyPrice}>
                    {formatChartPrice(currentToken.price_usd)}
                  </Text>
                  <View
                    style={[
                      styles.deltaBadge,
                      currentToken.price_change_5m >= 0
                        ? styles.deltaPositive
                        : styles.deltaNegative,
                    ]}
                  >
                    <Text style={styles.deltaText}>
                      5m {formatSignedPct(currentToken.price_change_5m)}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Market Telemetry Grid */}
              <View style={styles.metricsGrid}>
                <View style={styles.metricCell}>
                  <Text style={styles.metricLabel}>LIQUIDITY</Text>
                  <Text style={styles.metricValue}>
                    {formatUsdCompact(currentToken.liquidity_usd)}
                  </Text>
                </View>
                <View style={styles.metricCell}>
                  <Text style={styles.metricLabel}>5M BUYS / SELLS</Text>
                  <Text style={styles.metricValue}>
                    {currentToken.buys_5m} / {currentToken.sells_5m}
                  </Text>
                </View>
                <View style={styles.metricCell}>
                  <Text style={styles.metricLabel}>TOP 10 HOLD</Text>
                  <Text style={styles.metricValue}>
                    {currentToken.top_10_holders_pct.toFixed(1)}%
                  </Text>
                </View>
              </View>

              {/* Mint & Freeze Authority Revoked Badges */}
              <View style={styles.authorityRow}>
                <View
                  style={[
                    styles.authorityBadge,
                    currentToken.mint_authority_revoked
                      ? styles.authSafe
                      : styles.authRisk,
                  ]}
                >
                  <Text style={styles.authorityText}>
                    {currentToken.mint_authority_revoked ? '✓' : '!'}{' '}
                    MINT REVOKED
                  </Text>
                </View>
                <View
                  style={[
                    styles.authorityBadge,
                    currentToken.freeze_authority_revoked
                      ? styles.authSafe
                      : styles.authRisk,
                  ]}
                >
                  <Text style={styles.authorityText}>
                    {currentToken.freeze_authority_revoked ? '✓' : '!'}{' '}
                    FREEZE REVOKED
                  </Text>
                </View>
              </View>

              {/* SGT Complimentary Spyglass X-Ray Trigger */}
              <Pressable
                onPress={handleOpenSpyglassXRay}
                style={({ pressed }) => [
                  styles.xrayButton,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.xrayButtonText}>
                  {hasSeekerSgt
                    ? xRayUsedTokenAddress === currentToken.token_address
                      ? '🔭 OPEN SPYGLASS X-RAY (ACTIVE)'
                      : xRayUsedTokenAddress
                        ? 'SPYGLASS X-RAY USED THIS SESSION'
                        : 'SPYGLASS X-RAY (SGT FREE)'
                    : 'SPYGLASS X-RAY (SEEKER SGT PERK)'}
                </Text>
              </Pressable>
            </SwipeCard>

            {/* Quick Tap Buttons for Accessibility & Emulator Testing */}
            <View style={styles.quickActionRow}>
              <Pressable
                onPress={() => void handleSwipeDecision('DUMP')}
                disabled={isPlacingBet}
                style={({ pressed }) => [
                  styles.quickDumpButton,
                  isPlacingBet && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.quickDumpText}>
                  {isPlacingBet ? 'SIGNING...' : 'DUMP 0.05 SOL'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void handleSwipeDecision('PUMP')}
                disabled={isPlacingBet}
                style={({ pressed }) => [
                  styles.quickPumpButton,
                  isPlacingBet && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.quickPumpText}>
                  {isPlacingBet ? 'SIGNING...' : 'PUMP 0.05 SOL'}
                </Text>
              </Pressable>
            </View>

            {xRayNotice ? (
              <View style={styles.noticeBanner}>
                <Text style={styles.noticeText}>{xRayNotice}</Text>
              </View>
            ) : null}

            {actionBanner ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{actionBanner}</Text>
                {!isConnected && onNavigateToConnect ? (
                  <Pressable
                    onPress={onNavigateToConnect}
                    style={styles.connectCtaButton}
                  >
                    <Text style={styles.connectCtaText}>
                      CONNECT SOLANA WALLET
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}
        <CoinGeckoAttribution style={styles.attributionFooter} />
      </View>
        ) : (
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {isLoadingFeed ? (
              <View style={styles.loadingCard}>
                <HakiBoltIcon size={36} />
                <ActivityIndicator size="large" color={pirateTheme.colors.treasureGold} />
                <Text style={styles.loadingTitle}>SCANNING SOLANA POOLS...</Text>
                <Text style={styles.loadingSubtitle}>
                  Fetching trending bounties & rug-safety telemetry
                </Text>
              </View>
            ) : feedError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorTitle}>RADAR DISRUPTION</Text>
                <Text style={styles.errorText}>{feedError}</Text>
                <Pressable onPress={() => void loadFeed()} style={styles.retryButton}>
                  <Text style={styles.retryButtonText}>RELOAD BOUNTY FEED</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.loadingCard}>
                <Text style={styles.loadingTitle}>NO POOLS IN RANGE</Text>
                <Pressable onPress={() => void loadFeed()} style={styles.retryButton}>
                  <Text style={styles.retryButtonText}>REFRESH FEED</Text>
                </Pressable>
              </View>
            )}
            <CoinGeckoAttribution style={styles.attributionFooter} />
          </ScrollView>
        )}
      </View>

      {/* Spyglass X-Ray Security Drawer Modal */}
      <Modal
        visible={xRayOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setXRayOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.drawerSheet}>
            <View style={styles.drawerHeader}>
              <Text style={styles.drawerTitle}>SPYGLASS X-RAY AUDIT</Text>
              <Pressable
                onPress={() => setXRayOpen(false)}
                style={styles.closePill}
              >
                <Text style={styles.closePillText}>CLOSE ✕</Text>
              </Pressable>
            </View>

            {!hasSeekerSgt ? (
              <View style={styles.drawerLockedBody}>
                <Text style={styles.drawerLockedHeadline}>
                  Seeker Genesis Token Required
                </Text>
                <Text style={styles.drawerBodyText}>
                  Hold a Solana Seeker SGT/SKR token — or toggle the Devnet SGT
                  debug override on the Connect tab — to unlock 1 complimentary
                  Spyglass X-Ray scan per session and 2x bounty points.
                </Text>
                {onNavigateToConnect ? (
                  <Pressable
                    onPress={() => {
                      setXRayOpen(false);
                      onNavigateToConnect();
                    }}
                    style={styles.connectCtaButton}
                  >
                    <Text style={styles.connectCtaText}>
                      OPEN SEEKER PERKS ON CONNECT
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : currentToken ? (
              <View style={styles.drawerContent}>
                <View style={styles.hakiUnlockedBanner}>
                  <Text style={styles.hakiUnlockedText}>
                    SEEKER HAKI VERIFIED • COMPLIMENTARY SESSION SCAN
                  </Text>
                </View>

                <Text style={styles.drawerTokenTitle}>
                  ${currentToken.symbol} — {currentToken.name}
                </Text>

                <View style={styles.xrayRow}>
                  <Text style={styles.xrayKey}>Token Mint</Text>
                  <Text style={styles.xrayVal} numberOfLines={1}>
                    {currentToken.token_address}
                  </Text>
                </View>
                <View style={styles.xrayRow}>
                  <Text style={styles.xrayKey}>DEX Pool</Text>
                  <Text style={styles.xrayVal} numberOfLines={1}>
                    {currentToken.pool_address}
                  </Text>
                </View>
                <View style={styles.xrayRow}>
                  <Text style={styles.xrayKey}>5m Order Flow</Text>
                  <Text style={styles.xrayVal}>
                    {currentToken.buys_5m} buys vs {currentToken.sells_5m} sells
                  </Text>
                </View>
                <View style={styles.xrayRow}>
                  <Text style={styles.xrayKey}>Top 10 Concentration</Text>
                  <Text
                    style={[
                      styles.xrayVal,
                      {
                        color:
                          currentToken.top_10_holders_pct > 50
                            ? pirateTheme.colors.krakenCrimson
                            : pirateTheme.colors.seaDevilEmerald,
                      },
                    ]}
                  >
                    {currentToken.top_10_holders_pct.toFixed(1)}%{' '}
                    {currentToken.top_10_holders_pct > 50
                      ? '(HIGH WHALE RISK)'
                      : '(DISTRIBUTED)'}
                  </Text>
                </View>
                <View style={styles.xrayRow}>
                  <Text style={styles.xrayKey}>Authorities</Text>
                  <Text style={styles.xrayVal}>
                    Mint:{' '}
                    {currentToken.mint_authority_revoked ? 'REVOKED' : 'ACTIVE'} •
                    Freeze:{' '}
                    {currentToken.freeze_authority_revoked ? 'REVOKED' : 'ACTIVE'}
                  </Text>
                </View>
              </View>
            ) : null}

            <CoinGeckoAttribution variant="card" />
          </View>
        </View>
      </Modal>

      {/* Settlement Outcome Modal */}
      <Modal
        visible={settlementResult !== null}
        transparent
        animationType="fade"
        onRequestClose={handleCloseSettlement}
      >
        <View style={styles.modalBackdrop}>
          {settlementResult ? (
            <View
              style={[
                styles.settlementCard,
                settlementResult.status === 'WON'
                  ? styles.settlementWin
                  : settlementResult.status === 'TIE'
                    ? styles.settlementTie
                    : styles.settlementLoss,
              ]}
            >
              <View style={styles.settlementBannerRow}>
                {settlementResult.status === 'WON' ? (
                  <JollyRogerIcon size={24} />
                ) : settlementResult.status === 'TIE' ? (
                  <LogPoseIcon size={24} />
                ) : (
                  <SkullCrossIcon size={24} />
                )}
                <Text style={styles.settlementBanner}>
                  {settlementResult.status === 'WON'
                    ? 'TREASURE CLAIMED!'
                    : settlementResult.status === 'TIE'
                      ? 'DEAD CALM — TIE'
                      : 'WALK THE PLANK!'}
                </Text>
              </View>

              <Text style={styles.settlementPayout}>
                {settlementResult.status === 'WON'
                  ? '+0.095 SOL'
                  : settlementResult.status === 'TIE'
                    ? '0.05 SOL REFUNDED'
                    : '-0.05 SOL'}
              </Text>

              <View style={styles.settlementStats}>
                <View style={styles.settlementStatBox}>
                  <Text style={styles.settlementStatLabel}>ENTRY</Text>
                  <Text style={styles.settlementStatValue}>
                    {formatChartPrice(settlementResult.entry_price)}
                  </Text>
                </View>
                <View style={styles.settlementStatBox}>
                  <Text style={styles.settlementStatLabel}>EXIT</Text>
                  <Text style={styles.settlementStatValue}>
                    {formatChartPrice(settlementResult.exit_price)}
                  </Text>
                </View>
              </View>

              <View style={styles.settlementStats}>
                <View style={styles.settlementStatBox}>
                  <Text style={styles.settlementStatLabel}>POINTS</Text>
                  <Text style={styles.settlementStatValue}>
                    +{settlementResult.points_awarded}
                  </Text>
                </View>
                <View style={styles.settlementStatBox}>
                  <Text style={styles.settlementStatLabel}>STREAK</Text>
                  <View style={styles.inlineIconRow}>
                    <Text style={styles.settlementStatValue}>
                      {settlementResult.current_streak}
                    </Text>
                    <MeraFlameIcon size={16} />
                  </View>
                </View>
              </View>

              {settlementResult.payout_tx_sig ? (
                <Text style={styles.payoutSigText} numberOfLines={1}>
                  Vault Tx: {settlementResult.payout_tx_sig}
                </Text>
              ) : null}

              <Pressable
                onPress={handleCloseSettlement}
                style={({ pressed }) => [
                  styles.nextRoundButton,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.nextRoundButtonText}>
                  SAIL TO NEXT TOKEN
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function BlitzScreenStandalone({
  onNavigateToConnect,
}: {
  onNavigateToConnect?: () => void;
}) {
  const standaloneAuth = useMwaAuth();
  return (
    <BlitzScreenContent
      auth={standaloneAuth}
      onNavigateToConnect={onNavigateToConnect}
    />
  );
}

export function BlitzScreen(props: BlitzScreenProps) {
  const contextAuth = useOptionalMwaAuthContext();
  const resolvedAuth = props.auth ?? contextAuth;

  if (resolvedAuth) {
    return (
      <BlitzScreenContent
        auth={resolvedAuth}
        onNavigateToConnect={props.onNavigateToConnect}
      />
    );
  }

  return (
    <BlitzScreenStandalone onNavigateToConnect={props.onNavigateToConnect} />
  );
}

export default BlitzScreen;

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
  blitzHudStage: {
    flex: 1,
    justifyContent: 'space-between',
    gap: pirateTheme.spacing.sm,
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
    fontSize: 24,
    color: pirateTheme.colors.treasureGold,
  },
  screenSubtitle: {
    ...pirateTheme.typography.muted,
    fontSize: 12,
  },
  multiplierPill: {
    paddingHorizontal: pirateTheme.spacing.sm,
    paddingVertical: 5,
    borderRadius: pirateTheme.radii.pill,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  hakiActivePill: {
    backgroundColor: pirateTheme.colors.seekerHakiViolet,
  },
  standardPill: {
    backgroundColor: pirateTheme.colors.pirateHull,
  },
  multiplierText: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.8,
    color: pirateTheme.colors.ivory,
  },
  deckSection: {
    gap: pirateTheme.spacing.md,
  },
  deckMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  deckCounter: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
    color: pirateTheme.colors.slate,
  },
  deckActions: {
    flexDirection: 'row',
    gap: pirateTheme.spacing.sm,
  },
  skipButton: {
    backgroundColor: pirateTheme.colors.pirateHull,
    paddingHorizontal: pirateTheme.spacing.md,
    paddingVertical: 6,
    borderRadius: pirateTheme.radii.pill,
    ...pirateTheme.celBorder(2, pirateTheme.colors.treasureGold),
  },
  skipButtonText: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.7,
    color: pirateTheme.colors.treasureGold,
  },
  tokenHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: pirateTheme.spacing.sm,
  },
  tokenIdentity: {
    flex: 1,
    gap: 2,
  },
  tokenSymbol: {
    fontSize: 26,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    letterSpacing: 0.8,
  },
  tokenName: {
    fontSize: 14,
    fontWeight: '800',
    color: pirateTheme.colors.ink,
    opacity: 0.85,
  },
  tokenAddress: {
    fontSize: 11,
    fontWeight: '700',
    color: pirateTheme.colors.ink,
    opacity: 0.65,
    fontVariant: ['tabular-nums'],
  },
  priceBox: {
    alignItems: 'flex-end',
    gap: 4,
  },
  bountyPrice: {
    fontSize: 18,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    fontVariant: ['tabular-nums'],
  },
  deltaBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: pirateTheme.radii.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  deltaPositive: {
    backgroundColor: pirateTheme.colors.seaDevilEmerald,
  },
  deltaNegative: {
    backgroundColor: pirateTheme.colors.krakenCrimson,
  },
  deltaText: {
    fontSize: 11,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    fontVariant: ['tabular-nums'],
  },
  metricsGrid: {
    flexDirection: 'row',
    gap: pirateTheme.spacing.xs + 2,
  },
  metricCell: {
    flex: 1,
    backgroundColor: pirateTheme.colors.parchmentEdge,
    borderRadius: pirateTheme.radii.sm,
    padding: pirateTheme.spacing.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
    gap: 2,
  },
  metricLabel: {
    fontSize: 9,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    opacity: 0.72,
    letterSpacing: 0.5,
  },
  metricValue: {
    fontSize: 13,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    fontVariant: ['tabular-nums'],
  },
  authorityRow: {
    flexDirection: 'row',
    gap: pirateTheme.spacing.xs + 2,
  },
  authorityBadge: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: pirateTheme.radii.sm,
    alignItems: 'center',
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  authSafe: {
    backgroundColor: pirateTheme.colors.seaDevilEmerald,
  },
  authRisk: {
    backgroundColor: pirateTheme.colors.krakenCrimson,
  },
  authorityText: {
    fontSize: 10,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    letterSpacing: 0.5,
  },
  xrayButton: {
    backgroundColor: pirateTheme.colors.seekerHakiViolet,
    borderRadius: pirateTheme.radii.md,
    paddingVertical: 10,
    paddingHorizontal: pirateTheme.spacing.md,
    alignItems: 'center',
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
    ...pirateTheme.celShadow(2, 2, pirateTheme.colors.ink),
  },
  xrayButtonText: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.8,
    color: pirateTheme.colors.ivory,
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
    fontSize: 13,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
    letterSpacing: 0.7,
  },
  quickPumpButton: {
    flex: 1,
    ...pirateTheme.surfaces.emeraldAction,
    paddingVertical: 13,
    alignItems: 'center',
  },
  quickPumpText: {
    fontSize: 13,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    letterSpacing: 0.7,
  },
  activeHullCard: {
    ...pirateTheme.surfaces.hullCard,
    padding: pirateTheme.spacing.md,
    gap: pirateTheme.spacing.md,
  },
  activeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: pirateTheme.spacing.md,
  },
  activeTokenCol: {
    flex: 1,
    gap: 4,
  },
  directionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: pirateTheme.spacing.xs + 2,
    flexWrap: 'wrap',
  },
  directionBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: pirateTheme.radii.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  pumpBadge: {
    backgroundColor: pirateTheme.colors.seaDevilEmerald,
  },
  dumpBadge: {
    backgroundColor: pirateTheme.colors.krakenCrimson,
  },
  directionBadgeText: {
    fontSize: 11,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
  },
  multiplierTag: {
    fontSize: 10,
    fontWeight: '900',
    color: pirateTheme.colors.treasureGold,
    letterSpacing: 0.7,
  },
  activeSymbol: {
    fontSize: 28,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
  },
  activeName: {
    fontSize: 13,
    fontWeight: '600',
    color: pirateTheme.colors.slate,
  },
  settlingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: pirateTheme.spacing.sm,
    padding: pirateTheme.spacing.sm,
    backgroundColor: pirateTheme.colors.abyssalSea,
    borderRadius: pirateTheme.radii.md,
    ...pirateTheme.celBorder(2, pirateTheme.colors.treasureGold),
  },
  settlingText: {
    fontSize: 12,
    fontWeight: '800',
    color: pirateTheme.colors.treasureGold,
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
  noticeBanner: {
    backgroundColor: pirateTheme.colors.pirateHull,
    borderRadius: pirateTheme.radii.md,
    padding: pirateTheme.spacing.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.seekerHakiViolet),
  },
  noticeText: {
    fontSize: 12,
    fontWeight: '700',
    color: pirateTheme.colors.ivory,
    textAlign: 'center',
  },
  errorBox: {
    backgroundColor: 'rgba(255, 51, 88, 0.16)',
    borderRadius: pirateTheme.radii.md,
    padding: pirateTheme.spacing.md,
    gap: pirateTheme.spacing.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.krakenCrimson),
  },
  errorTitle: {
    fontSize: 12,
    fontWeight: '900',
    color: pirateTheme.colors.krakenCrimson,
    letterSpacing: 1,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '700',
    color: pirateTheme.colors.ivory,
  },
  retryButton: {
    ...pirateTheme.surfaces.goldAction,
    paddingVertical: 10,
    paddingHorizontal: pirateTheme.spacing.md,
    alignItems: 'center',
  },
  retryButtonText: {
    fontSize: 12,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
  },
  connectCtaButton: {
    ...pirateTheme.surfaces.goldAction,
    paddingVertical: 11,
    paddingHorizontal: pirateTheme.spacing.md,
    alignItems: 'center',
  },
  connectCtaText: {
    fontSize: 12,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    letterSpacing: 0.7,
  },
  attributionFooter: {
    marginTop: pirateTheme.spacing.xs,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(11, 16, 32, 0.85)',
    justifyContent: 'center',
    padding: pirateTheme.spacing.lg,
  },
  drawerSheet: {
    ...pirateTheme.surfaces.hullCard,
    padding: pirateTheme.spacing.lg,
    gap: pirateTheme.spacing.md,
  },
  drawerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  drawerTitle: {
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 1,
    color: pirateTheme.colors.treasureGold,
  },
  closePill: {
    backgroundColor: pirateTheme.colors.abyssalSea,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: pirateTheme.radii.pill,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  closePillText: {
    fontSize: 11,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
  },
  drawerLockedBody: {
    gap: pirateTheme.spacing.sm,
  },
  drawerLockedHeadline: {
    fontSize: 16,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
  },
  drawerBodyText: {
    ...pirateTheme.typography.muted,
    lineHeight: 20,
  },
  drawerContent: {
    gap: pirateTheme.spacing.sm,
  },
  hakiUnlockedBanner: {
    backgroundColor: pirateTheme.colors.seekerHakiViolet,
    borderRadius: pirateTheme.radii.sm,
    padding: pirateTheme.spacing.xs + 2,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  hakiUnlockedText: {
    fontSize: 10,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
    textAlign: 'center',
    letterSpacing: 0.8,
  },
  drawerTokenTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
  },
  xrayRow: {
    backgroundColor: pirateTheme.colors.abyssalSea,
    borderRadius: pirateTheme.radii.sm,
    padding: pirateTheme.spacing.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
    gap: 2,
  },
  xrayKey: {
    fontSize: 10,
    fontWeight: '800',
    color: pirateTheme.colors.slate,
    textTransform: 'uppercase',
  },
  xrayVal: {
    fontSize: 12,
    fontWeight: '800',
    color: pirateTheme.colors.ivory,
    fontVariant: ['tabular-nums'],
  },
  settlementCard: {
    ...pirateTheme.surfaces.wantedPoster,
    padding: pirateTheme.spacing.lg,
    gap: pirateTheme.spacing.md,
    alignItems: 'center',
  },
  settlementWin: {
    borderColor: pirateTheme.colors.seaDevilEmerald,
  },
  settlementTie: {
    borderColor: pirateTheme.colors.treasureGold,
  },
  settlementLoss: {
    borderColor: pirateTheme.colors.krakenCrimson,
  },
  settlementBanner: {
    fontSize: 22,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    textAlign: 'center',
    letterSpacing: 1,
  },
  settlementPayout: {
    fontSize: 28,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    fontVariant: ['tabular-nums'],
  },
  settlementStats: {
    flexDirection: 'row',
    gap: pirateTheme.spacing.sm,
    width: '100%',
  },
  settlementStatBox: {
    flex: 1,
    backgroundColor: pirateTheme.colors.parchmentEdge,
    borderRadius: pirateTheme.radii.sm,
    padding: pirateTheme.spacing.sm,
    alignItems: 'center',
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  settlementStatLabel: {
    fontSize: 10,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    opacity: 0.7,
  },
  settlementStatValue: {
    fontSize: 15,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    fontVariant: ['tabular-nums'],
  },
  payoutSigText: {
    fontSize: 11,
    fontWeight: '700',
    color: pirateTheme.colors.ink,
    opacity: 0.75,
    maxWidth: '100%',
  },
  nextRoundButton: {
    ...pirateTheme.surfaces.goldAction,
    width: '100%',
    paddingVertical: 13,
    alignItems: 'center',
  },
  nextRoundButtonText: {
    fontSize: 14,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    letterSpacing: 0.8,
  },
  settlementBannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  inlineIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pressed: {
    transform: [{ translateX: 2 }, { translateY: 2 }],
  },
  disabled: {
    opacity: 0.55,
  },
});
