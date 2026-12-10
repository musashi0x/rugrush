import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import pinArt from '../../assets/art/pin.png';
import { Burst } from '../components/art/Burst';
import { ScrollCard } from '../components/art/ScrollCard';
import { Sprite } from '../components/art/Sprite';
import { PriceVoyage } from '../components/charts/PriceVoyage';
import { CoinGeckoAttribution } from '../components/CoinGeckoAttribution';
import { FuseTimer } from '../components/FuseTimer';
import {
  formatChartPrice,
  getSparklineTrendColor,
  type PriceSample,
} from '../components/charts/chartData';
import { SwipeCard } from '../components/SwipeCard';
import { ChunkyButton, DuelBar, GhostButton } from '../components/ui/Buttons';
import { HudStat, LedgerRow, ScreenHeader } from '../components/ui/Hud';
import {
  PendingWagerError,
  describeBetError,
  useBlitzBet,
  type PlacedBlitzBet,
} from '../hooks/useBlitzBet';
import {
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { useShakeToSkip } from '../hooks/useShakeToSkip';
import { SOLANA_CONSTANTS } from '../config/env';
import { ApiError, apiClient } from '../services/apiClient';
import {
  clearStoredRound,
  loadStoredRound,
  saveStoredRound,
} from '../services/blitzSession';
import { describeError } from '../services/errors';
import { msUntilServerTime, serverNow } from '../services/serverClock';
import { pirateTheme } from '../theme/pirateTheme';
import {
  formatMovePct,
  formatSol,
  pctChange,
  truncateMiddle,
} from '../utils/format';
import type {
  BlitzSettleResponse,
  BlitzToken,
  Direction,
} from '../types/api';

const BLITZ_DURATION_SECONDS = 60;

/** When a round opened, on the server clock (rounds run a fixed length up to `expires_at`). */
function roundStartAt(expiresAt: number): number {
  return expiresAt - BLITZ_DURATION_SECONDS * 1000;
}
const BLITZ_POLL_INTERVAL_MS = 3000;
/** ~18s of patience for the server to settle before offering a manual retry. */
const SETTLE_MAX_ATTEMPTS = 12;
const PAYOUT_POLL_INTERVAL_MS = 2500;
const PAYOUT_POLL_MAX_TRIES = 24;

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
    solBalanceLamports,
    refreshBalance,
    openFaucet,
    refreshProfile,
    rememberMwaAuthorization,
  } = auth;

  const {
    isPlacingBet,
    phase: betPhase,
    pendingWager,
    placeBet,
    resumePendingWager,
    discardPendingWager,
    clearError: clearBetError,
  } = useBlitzBet();

  const [tokens, setTokens] = useState<BlitzToken[]>([]);
  const [deckIndex, setDeckIndex] = useState(0);
  const [isLoadingFeed, setIsLoadingFeed] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [showFaucetCta, setShowFaucetCta] = useState(false);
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
  // The flare / splash that marks the round going live
  const [burst, setBurst] = useState<{ direction: Direction; seq: number } | null>(null);

  const settleStartedRef = useRef(false);
  const lastHeartbeatSecondRef = useRef<number | null>(null);
  const restoredWalletRef = useRef<string | null>(null);

  const currentToken = useMemo(() => {
    if (tokens.length === 0) return null;
    return tokens[deckIndex % tokens.length] ?? null;
  }, [deckIndex, tokens]);

  const fetchFeed = useCallback(async (isActive: () => boolean = () => true) => {
    try {
      const res = await apiClient.getBlitzFeed();
      if (!isActive()) return;
      setTokens(res.tokens ?? []);
      setDeckIndex(0);
      setCardResetKey((prev) => prev + 1);
      setFeedError(null);
    } catch (err) {
      if (!isActive()) return;
      setFeedError(
        describeError(err, 'Could not load the trending Solana pools.'),
      );
    } finally {
      if (isActive()) setIsLoadingFeed(false);
    }
  }, []);

  const reloadFeed = useCallback(() => {
    setIsLoadingFeed(true);
    setFeedError(null);
    void fetchFeed();
  }, [fetchFeed]);

  useEffect(() => {
    let active = true;
    void (async () => {
      await fetchFeed(() => active);
    })();
    return () => {
      active = false;
    };
  }, [fetchFeed]);

  /** Puts a registered bet on screen and remembers it across restarts and tab switches. */
  const startRound = useCallback((placed: PlacedBlitzBet, wallet: string) => {
    const round: ActiveBlitzRound = {
      betId: placed.bet.bet_id,
      entryPrice: placed.bet.entry_price,
      expiresAt: placed.bet.expires_at,
      seekerMultiplier: placed.bet.seeker_multiplier,
      direction: placed.direction,
      token: placed.token,
    };
    setSettlementResult(null);
    setSettleError(null);
    setActionBanner(null);
    setRemainingSeconds(
      Math.min(
        BLITZ_DURATION_SECONDS,
        Math.ceil(msUntilServerTime(round.expiresAt) / 1000),
      ),
    );
    // The voyage starts at the entry price when the round opened (server time)
    setPriceSamples([{ timestamp: roundStartAt(round.expiresAt), price: round.entryPrice }]);
    setActiveRound(round);
    setBurst((prev) => ({ direction: round.direction, seq: (prev?.seq ?? 0) + 1 }));
    void saveStoredRound({ ...round, walletAddress: wallet });
  }, []);

  // On open (and when the wallet changes): pick up a round that was running when the app was
  // closed or the tab was switched, or a wager whose registration never completed.
  useEffect(() => {
    if (!walletAddress || restoredWalletRef.current === walletAddress) return;
    restoredWalletRef.current = walletAddress;
    let cancelled = false;

    void (async () => {
      const stored = await loadStoredRound(walletAddress);
      if (cancelled) return;
      if (stored) {
        setPriceSamples([
          { timestamp: roundStartAt(stored.expiresAt), price: stored.entryPrice },
        ]);
        setActiveRound({
          betId: stored.betId,
          entryPrice: stored.entryPrice,
          expiresAt: stored.expiresAt,
          seekerMultiplier: stored.seekerMultiplier,
          direction: stored.direction,
          token: stored.token,
        });
        return;
      }
      try {
        const placed = await resumePendingWager(walletAddress, {
          debugSgt: debugSgtEnabled,
        });
        if (!cancelled && placed) startRound(placed, walletAddress);
      } catch {
        // Still unregistered: the recovery banner offers a manual retry
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [debugSgtEnabled, resumePendingWager, startRound, walletAddress]);

  const skipToNextCard = useCallback(() => {
    if (
      tokens.length === 0 ||
      activeRound ||
      isPlacingBet ||
      isSettling ||
      pendingWager
    ) {
      return;
    }
    setActionBanner(null);
    setShowFaucetCta(false);
    setXRayNotice(null);
    setDeckIndex((prev) => (prev + 1) % tokens.length);
    setCardResetKey((prev) => prev + 1);
    void Haptics.selectionAsync().catch(() => {});
  }, [activeRound, isPlacingBet, isSettling, pendingWager, tokens.length]);

  useShakeToSkip({
    enabled:
      Boolean(currentToken) &&
      tokens.length > 1 &&
      !activeRound &&
      !isPlacingBet &&
      !isSettling &&
      !pendingWager &&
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
      for (let attempt = 0; attempt < SETTLE_MAX_ATTEMPTS; attempt += 1) {
        try {
          const settled = await apiClient.settleBlitzBet(round.betId, {
            debug_sgt: debugSgtEnabled || undefined,
          });
          await clearStoredRound();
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
            // Totals come from the server, so showing a result twice can never double-count
            await refreshProfile({
              ...user,
              total_points: settled.total_points,
              current_streak: settled.current_streak,
              best_streak: Math.max(user.best_streak, settled.best_streak),
            });
          }
          void refreshBalance();
          return;
        } catch (err) {
          lastErr = err;
          const status = err instanceof ApiError ? err.status : -1;

          if (status === 404 || status === 403) {
            // The server does not know this bet (for this wallet): nothing left to wait for
            await clearStoredRound();
            settleStartedRef.current = false;
            setIsSettling(false);
            setActiveRound(null);
            setCardResetKey((prev) => prev + 1);
            setActionBanner(
              'That round is no longer on the server, so it could not be settled.',
            );
            return;
          }

          const retryable =
            status === -1 ||
            status === 0 ||
            status === 409 ||
            status === 429 ||
            status >= 500;
          if (!retryable || attempt === SETTLE_MAX_ATTEMPTS - 1) {
            break;
          }

          // "Round has not expired" carries the real expiry: wait for exactly that long
          let waitMs = 1500;
          if (err instanceof ApiError && status === 409) {
            const expiresAt = Number(
              (err.details as { expires_at?: unknown } | null)?.expires_at,
            );
            if (Number.isFinite(expiresAt) && expiresAt > 0) {
              waitMs = Math.min(
                5000,
                Math.max(500, msUntilServerTime(expiresAt) + 300),
              );
            }
          }
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }
      }

      settleStartedRef.current = false;
      setIsSettling(false);
      setSettleError(
        describeError(
          lastErr,
          'Settlement is taking longer than usual. Your result is safe on the server — tap retry.',
        ),
      );
    },
    [debugSgtEnabled, refreshBalance, refreshProfile, user],
  );

  const executeSettleRef = useRef(executeSettle);
  useEffect(() => {
    executeSettleRef.current = executeSettle;
  }, [executeSettle]);

  // Active 60s countdown + final-5s heartbeat haptics + auto-settle at t >= expires_at.
  // `expiresAt` is a server timestamp, so it is compared against the server clock.
  useEffect(() => {
    if (!activeRound) return;

    settleStartedRef.current = false;
    lastHeartbeatSecondRef.current = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let autoSettleTriggered = false;

    const updateTick = () => {
      const tick = evaluateBlitzCountdownTick({
        expiresAtMs: activeRound.expiresAt,
        nowMs: serverNow(),
        lastHeartbeatSecond: lastHeartbeatSecondRef.current,
        autoSettleTriggered,
        settleInFlight: settleStartedRef.current,
      });

      setRemainingSeconds(
        Math.min(BLITZ_DURATION_SECONDS, tick.remainingSeconds),
      );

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

    timer = setInterval(updateTick, 500);
    const firstTick = setTimeout(updateTick, 0);

    return () => {
      clearTimeout(firstTick);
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
          // When we saw the price, on the server clock: CoinGecko's own updated_at can lag or
          // repeat, which would stack ticks on one spot of the voyage
          { timestamp: serverNow(), price: res.price_usd },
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

  // A win or tie is shown the moment the outcome is known; the payout confirms a few seconds
  // later. Keep asking until it does, so the card can say "confirmed" instead of leaving doubt.
  const payoutBetId = settlementResult?.bet_id ?? null;
  const payoutState = settlementResult?.payout_state ?? null;
  useEffect(() => {
    if (!payoutBetId || payoutState !== 'SENT') return;
    let cancelled = false;
    let tries = 0;

    const timer = setInterval(() => {
      tries += 1;
      if (tries > PAYOUT_POLL_MAX_TRIES) {
        clearInterval(timer);
        return;
      }
      apiClient
        .settleBlitzBet(payoutBetId)
        .then((latest) => {
          if (cancelled) return;
          setSettlementResult((prev) =>
            prev &&
            prev.bet_id === latest.bet_id &&
            (prev.payout_state !== latest.payout_state ||
              prev.payout_tx_sig !== latest.payout_tx_sig)
              ? latest
              : prev,
          );
          if (latest.payout_state === 'CONFIRMED') {
            void refreshBalance();
          }
        })
        .catch(() => {
          // Try again on the next tick
        });
    }, PAYOUT_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [payoutBetId, payoutState, refreshBalance]);

  const handleRetryPendingWager = useCallback(async () => {
    if (!walletAddress || isPlacingBet) return;
    setActionBanner(null);
    try {
      const placed = await resumePendingWager(walletAddress, {
        debugSgt: debugSgtEnabled,
      });
      if (placed) {
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => {});
        startRound(placed, walletAddress);
        void refreshBalance();
      }
    } catch (err) {
      if (!(err instanceof PendingWagerError)) {
        setActionBanner(describeBetError(err));
        setCardResetKey((prev) => prev + 1);
      }
    }
  }, [
    debugSgtEnabled,
    isPlacingBet,
    refreshBalance,
    resumePendingWager,
    startRound,
    walletAddress,
  ]);

  const handleDiscardPendingWager = useCallback(() => {
    Alert.alert(
      'Give up this wager?',
      'The 0.05 SOL already sent stays in the vault and no round will be played for it.',
      [
        { text: 'Keep trying', style: 'cancel' },
        {
          text: 'Give up',
          style: 'destructive',
          onPress: () => {
            void discardPendingWager();
            setCardResetKey((prev) => prev + 1);
          },
        },
      ],
    );
  }, [discardPendingWager]);

  const handleSwipeDecision = useCallback(
    async (direction: Direction) => {
      if (!currentToken || activeRound || isPlacingBet) return;

      clearBetError();
      setActionBanner(null);
      setShowFaucetCta(false);

      if (!isConnected || !walletAddress) {
        setActionBanner(
          'Connect your Solana wallet before placing a 0.05 SOL Blitz wager.',
        );
        setCardResetKey((prev) => prev + 1);
        return;
      }

      if (pendingWager) {
        // An earlier wager is still unregistered: finish that one instead of paying twice
        setCardResetKey((prev) => prev + 1);
        await handleRetryPendingWager();
        return;
      }

      if (
        solBalanceLamports !== null &&
        solBalanceLamports < SOLANA_CONSTANTS.BLITZ_MIN_BALANCE_LAMPORTS
      ) {
        setActionBanner(
          `You have ${formatSol(solBalanceLamports)} SOL — a wager needs 0.05 SOL plus a small fee. Devnet SOL is free at the Solana faucet.`,
        );
        setShowFaucetCta(true);
        setCardResetKey((prev) => prev + 1);
        void refreshBalance();
        return;
      }

      try {
        const placed = await placeBet({
          token: currentToken,
          direction,
          walletAddress,
          mwaAuthToken,
          debugSgt: debugSgtEnabled,
          onAuthorized: (authorization) => void rememberMwaAuthorization(authorization),
        });

        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => {});

        startRound(placed, walletAddress);
        void refreshBalance();
      } catch (err) {
        // Wallet cancellation or tx error: snap the card back. A wager that DID leave the
        // wallet is handled by the recovery banner instead of an error message.
        if (!(err instanceof PendingWagerError)) {
          const message = describeBetError(err);
          setActionBanner(message);
          setShowFaucetCta(message.includes('faucet'));
        }
        setCardResetKey((prev) => prev + 1);
      }
    },
    [
      activeRound,
      clearBetError,
      currentToken,
      debugSgtEnabled,
      handleRetryPendingWager,
      isConnected,
      isPlacingBet,
      mwaAuthToken,
      pendingWager,
      placeBet,
      refreshBalance,
      rememberMwaAuthorization,
      solBalanceLamports,
      startRound,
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

  const betButtonSuffix =
    betPhase === 'signing'
      ? 'SIGN IN WALLET...'
      : betPhase === 'confirming'
        ? 'CONFIRMING...'
        : betPhase === 'registering'
          ? 'LOCKING PRICE...'
          : null;
  const deckLocked = isPlacingBet || Boolean(pendingWager);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const scrollWidth = Math.min(windowWidth - 24, 430);
  // Short phones drop the poster's portrait so the facts and the reward always fit
  const roomy = windowHeight >= 740;

  const latestPrice =
    priceSamples.length > 0
      ? priceSamples[priceSamples.length - 1].price
      : activeRound?.entryPrice;
  const liveColor = activeRound
    ? getSparklineTrendColor(latestPrice, activeRound.entryPrice, activeRound.direction)
    : pirateTheme.colors.ivory;
  const balanceLow =
    solBalanceLamports !== null &&
    solBalanceLamports < SOLANA_CONSTANTS.BLITZ_MIN_BALANCE_LAMPORTS;
  const xRayActive =
    hasSeekerSgt && currentToken && xRayUsedTokenAddress === currentToken.token_address;

  return (
    <View style={styles.root}>
      <ScreenHeader title="Blitz">
        {hasSeekerSgt ? <Text style={styles.multiplier}>2× PTS</Text> : null}
        {isConnected ? (
          <HudStat
            sprite="coinSpin"
            value={solBalanceLamports === null ? '—' : formatSol(solBalanceLamports)}
            unit="SOL"
            color={balanceLow ? pirateTheme.colors.krakenCrimson : pirateTheme.colors.ivory}
            accessibilityLabel="Wallet Devnet SOL balance"
          />
        ) : null}
      </ScreenHeader>

      {activeRound ? (
        <View style={styles.stage}>
          <FuseTimer
            deadlineAt={activeRound.expiresAt}
            totalMs={BLITZ_DURATION_SECONDS * 1000}
            secondsLeft={remainingSeconds}
          />

          <View style={styles.callRow}>
            <View style={styles.callToken}>
              <Text style={styles.callSymbol} numberOfLines={1} adjustsFontSizeToFit>
                ${activeRound.token.symbol}
              </Text>
              <Text style={styles.callName} numberOfLines={1}>
                {activeRound.token.name}
              </Text>
            </View>
            <View
              style={[
                styles.callStamp,
                activeRound.direction === 'PUMP' ? styles.callStampPump : styles.callStampDump,
              ]}
            >
              <Text
                style={[
                  styles.callStampText,
                  {
                    color:
                      activeRound.direction === 'PUMP'
                        ? pirateTheme.colors.seaDevilEmerald
                        : pirateTheme.colors.krakenCrimson,
                  },
                ]}
              >
                {activeRound.direction}
              </Text>
            </View>
          </View>

          <PriceVoyage
            samples={priceSamples}
            entryPrice={activeRound.entryPrice}
            direction={activeRound.direction}
            startAt={roundStartAt(activeRound.expiresAt)}
            windowMs={BLITZ_DURATION_SECONDS * 1000}
          />

          <View style={styles.quoteRow}>
            <View>
              <Text style={styles.quoteLabel}>Now</Text>
              <Text style={[styles.quoteFigure, { color: liveColor }]}>
                {formatChartPrice(latestPrice ?? activeRound.entryPrice)}
              </Text>
            </View>
            <View style={styles.quoteRight}>
              <Text style={styles.quoteLabel}>Since entry</Text>
              <Text style={[styles.quoteFigure, { color: liveColor }]}>
                {formatMovePct(
                  pctChange(activeRound.entryPrice, latestPrice ?? activeRound.entryPrice),
                )}
              </Text>
            </View>
          </View>
          <Text style={styles.stakeLine}>
            Entry {formatChartPrice(activeRound.entryPrice)} · win pays 0.095 SOL
            {activeRound.seekerMultiplier === 2 ? ' · 2× bounty' : ''}
          </Text>

          <Burst shot={burst} />

          {settleError ? (
            <View style={styles.notice}>
              <Text style={styles.noticeText}>{settleError}</Text>
              <ChunkyButton
                label="Retry settlement"
                compact
                onPress={() => void executeSettle(activeRound)}
              />
            </View>
          ) : isSettling ? (
            <View style={styles.settlingRow}>
              <Sprite name="helmSpin" width={30} />
              <Text style={styles.settlingText}>Reading the final price…</Text>
            </View>
          ) : null}
        </View>
      ) : currentToken ? (
        <View style={styles.stage}>
          <View style={styles.deck}>
            {/* The rest of the stack, peeking out from behind the top poster */}
            <View style={[styles.posterGhost, styles.posterGhostBack]} />
            <View style={[styles.posterGhost, styles.posterGhostMid]} />

            <SwipeCard
              onSwipe={(dir) => void handleSwipeDecision(dir)}
              disabled={deckLocked}
              resetKey={cardResetKey}
              style={styles.posterSlot}
            >
              <View style={styles.poster}>
                <Image source={pinArt} fadeDuration={0} style={styles.pin} />
                <Text style={styles.posterKicker}>
                  WANTED · {(deckIndex % tokens.length) + 1} OF {tokens.length}
                </Text>

                {/* The mugshot takes whatever height the poster has to spare */}
                <View style={styles.mugshotArea}>
                  {roomy ? <TokenPortrait token={currentToken} /> : null}
                </View>
                <Text style={styles.tokenSymbol} numberOfLines={1} adjustsFontSizeToFit>
                  ${currentToken.symbol}
                </Text>
                <Text style={styles.tokenName} numberOfLines={1}>
                  {currentToken.name} · {truncateAddress(currentToken.token_address)}
                </Text>

                <View style={styles.priceRow}>
                  <Text style={styles.price}>{formatChartPrice(currentToken.price_usd)}</Text>
                  <Text
                    style={[
                      styles.delta,
                      {
                        color:
                          currentToken.price_change_5m >= 0
                            ? EMERALD_INK
                            : pirateTheme.colors.strawHatRed,
                      },
                    ]}
                  >
                    {formatSignedPct(currentToken.price_change_5m)} · 5m
                  </Text>
                </View>

                <View style={styles.posterRule} />

                <View style={styles.ledger}>
                  <LedgerRow
                    label="Liquidity"
                    value={formatUsdCompact(currentToken.liquidity_usd)}
                  />
                  <LedgerRow
                    label="Buys / sells · 5m"
                    value={`${currentToken.buys_5m} / ${currentToken.sells_5m}`}
                  />
                  <LedgerRow
                    label="Top 10 hold"
                    value={`${currentToken.top_10_holders_pct.toFixed(1)}%`}
                  />
                </View>

                <View style={styles.authorityRow}>
                  <AuthorityMark label="Mint" revoked={currentToken.mint_authority_revoked} />
                  <AuthorityMark label="Freeze" revoked={currentToken.freeze_authority_revoked} />
                </View>

                <View style={styles.reward}>
                  <Text style={styles.rewardLabel}>Reward for the right call</Text>
                  <Text style={styles.rewardValue}>0.095 SOL</Text>
                </View>
              </View>
            </SwipeCard>

            {/* Messages sit over the foot of the deck so the controls below never move */}
            {pendingWager && !isPlacingBet ? (
              <View style={[styles.notice, styles.noticeFloating]}>
                <Text style={styles.noticeTitle}>Wager sent, round not started</Text>
                <Text style={styles.noticeText}>
                  Your 0.05 SOL {pendingWager.direction} call on ${pendingWager.token.symbol} left
                  your wallet (tx {truncateMiddle(pendingWager.txSignature, 6, 6)}).{' '}
                  {pendingWager.lastError ?? 'Tap retry to start it.'}
                </Text>
                <View style={styles.noticeActions}>
                  <ChunkyButton
                    label="Retry now"
                    compact
                    onPress={() => void handleRetryPendingWager()}
                    style={styles.noticeGrow}
                  />
                  <Pressable
                    onPress={handleDiscardPendingWager}
                    hitSlop={10}
                    accessibilityRole="button"
                  >
                    <Text style={styles.noticeLink}>Give up</Text>
                  </Pressable>
                </View>
              </View>
            ) : actionBanner ? (
              <View style={[styles.notice, styles.noticeFloating]}>
                <Text style={styles.noticeText}>{actionBanner}</Text>
                {showFaucetCta ? (
                  <ChunkyButton
                    label="Open Solana faucet ↗"
                    compact
                    tone="emerald"
                    onPress={() => void openFaucet()}
                  />
                ) : null}
                {!isConnected && onNavigateToConnect ? (
                  <ChunkyButton label="Connect wallet" compact onPress={onNavigateToConnect} />
                ) : null}
              </View>
            ) : xRayNotice ? (
              <View style={[styles.notice, styles.noticeFloating]}>
                <Text style={styles.noticeText}>{xRayNotice}</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.utilityRow}>
            <GhostButton
              onPress={skipToNextCard}
              disabled={deckLocked}
              label="Skip"
              accessibilityLabel="Skip to the next token. You can also shake the phone."
            >
              <Text style={styles.utilityGlyph}>↻</Text>
            </GhostButton>
            <GhostButton
              onPress={handleOpenSpyglassXRay}
              label={xRayActive ? 'X-ray open' : 'X-ray'}
              accessibilityLabel="Open the Spyglass X-ray security scan"
            >
              <Sprite name="spyglassScan" width={24} playing={Boolean(hasSeekerSgt)} />
            </GhostButton>
          </View>

          <View style={styles.actionDock}>
            <DuelBar
              onPump={() => void handleSwipeDecision('PUMP')}
              onDump={() => void handleSwipeDecision('DUMP')}
              disabled={deckLocked}
              busyLabel={betButtonSuffix}
              note="0.05 SOL"
            />
          </View>
        </View>
      ) : (
        <View style={styles.emptyStage}>
          {isLoadingFeed ? (
            <>
              <Sprite name="helmSpin" width={72} />
              <Text style={styles.emptyTitle}>Scanning the pools</Text>
            </>
          ) : (
            <>
              <Text style={styles.emptyTitle}>
                {feedError ? 'Lost the signal' : 'No pools in range'}
              </Text>
              {feedError ? <Text style={styles.emptyText}>{feedError}</Text> : null}
              <ChunkyButton label="Try again" onPress={reloadFeed} />
            </>
          )}
        </View>
      )}

      <CoinGeckoAttribution />

      {/* Spyglass X-Ray: a bottom sheet over the deck */}
      <Modal
        visible={xRayOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setXRayOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setXRayOpen(false)}
            accessibilityLabel="Close X-ray"
          />
          <View style={styles.sheet}>
            <View style={styles.sheetGrip} />
            <View style={styles.sheetHeader}>
              <Sprite name="spyglassScan" width={30} />
              <Text style={styles.sheetTitle}>Spyglass X-ray</Text>
            </View>

            {!hasSeekerSgt ? (
              <>
                <Text style={styles.sheetLead}>A Seeker perk</Text>
                <Text style={styles.sheetBody}>
                  Seeker Genesis Token holders get one free security scan per session and 2×
                  bounty points. On Devnet you can switch the perk on from the Crew tab.
                </Text>
                {onNavigateToConnect ? (
                  <ChunkyButton
                    label="Open Crew"
                    onPress={() => {
                      setXRayOpen(false);
                      onNavigateToConnect();
                    }}
                  />
                ) : null}
              </>
            ) : currentToken ? (
              <>
                <Text style={styles.sheetLead} numberOfLines={1}>
                  ${currentToken.symbol} · {currentToken.name}
                </Text>
                <View style={styles.sheetLedger}>
                  <LedgerRow
                    onDark
                    label="Top 10 hold"
                    value={`${currentToken.top_10_holders_pct.toFixed(1)}%`}
                    valueStyle={{
                      color:
                        currentToken.top_10_holders_pct > 50
                          ? pirateTheme.colors.krakenCrimson
                          : pirateTheme.colors.seaDevilEmerald,
                    }}
                  />
                  <LedgerRow
                    onDark
                    label="Order flow · 5m"
                    value={`${currentToken.buys_5m} buys / ${currentToken.sells_5m} sells`}
                  />
                  <LedgerRow
                    onDark
                    label="Mint authority"
                    value={currentToken.mint_authority_revoked ? 'Revoked' : 'Active'}
                    valueStyle={{
                      color: currentToken.mint_authority_revoked
                        ? pirateTheme.colors.seaDevilEmerald
                        : pirateTheme.colors.krakenCrimson,
                    }}
                  />
                  <LedgerRow
                    onDark
                    label="Freeze authority"
                    value={currentToken.freeze_authority_revoked ? 'Revoked' : 'Active'}
                    valueStyle={{
                      color: currentToken.freeze_authority_revoked
                        ? pirateTheme.colors.seaDevilEmerald
                        : pirateTheme.colors.krakenCrimson,
                    }}
                  />
                </View>
                <Text style={styles.sheetVerdict}>
                  {currentToken.top_10_holders_pct > 50
                    ? 'Ten wallets hold more than half the supply. Whale risk is high.'
                    : 'Supply is spread across holders.'}
                </Text>
                <Text style={styles.sheetMonoLabel}>Mint</Text>
                <Text style={styles.sheetMono} selectable>
                  {currentToken.token_address}
                </Text>
                <Text style={styles.sheetMonoLabel}>Pool</Text>
                <Text style={styles.sheetMono} selectable>
                  {currentToken.pool_address}
                </Text>
              </>
            ) : null}

            <CoinGeckoAttribution variant="card" />
          </View>
        </View>
      </Modal>

      {/* Settlement: the result scroll unrolls over the stage */}
      <Modal
        visible={settlementResult !== null}
        transparent
        animationType="fade"
        onRequestClose={handleCloseSettlement}
      >
        <View style={styles.resultBackdrop}>
          {settlementResult ? (
            <ScrollCard
              key={settlementResult.bet_id}
              width={scrollWidth}
              contentStyle={styles.result}
            >
              <Sprite
                name={
                  settlementResult.status === 'WON'
                    ? 'sceneWin'
                    : settlementResult.status === 'TIE'
                      ? 'sceneTie'
                      : 'sceneLoss'
                }
                width={Math.round(scrollWidth * 0.8)}
                loopFps={6}
              />

              <Text
                style={[
                  styles.resultHeadline,
                  {
                    color:
                      settlementResult.status === 'WON'
                        ? EMERALD_INK
                        : settlementResult.status === 'TIE'
                          ? GOLD_INK
                          : pirateTheme.colors.strawHatRed,
                  },
                ]}
              >
                {settlementResult.status === 'WON'
                  ? 'Treasure claimed'
                  : settlementResult.status === 'TIE'
                    ? 'Dead calm'
                    : 'Walk the plank'}
              </Text>
              <Text style={styles.resultPayout}>
                {settlementResult.status === 'WON'
                  ? '+0.095 SOL'
                  : settlementResult.status === 'TIE'
                    ? '0.05 SOL refunded'
                    : '−0.05 SOL'}
              </Text>

              <View style={styles.resultLedger}>
                <LedgerRow label="Entry" value={formatChartPrice(settlementResult.entry_price)} />
                <LedgerRow label="Exit" value={formatChartPrice(settlementResult.exit_price)} />
                <LedgerRow
                  label="Move"
                  value={formatMovePct(
                    pctChange(settlementResult.entry_price, settlementResult.exit_price),
                  )}
                />
                <LedgerRow label="Bounty" value={`+${settlementResult.points_awarded} pts`} />
                <LedgerRow label="Streak" value={`${settlementResult.current_streak}`} />
              </View>

              {settlementResult.status !== 'LOST' ? (
                <View style={styles.payoutRow}>
                  {settlementResult.payout_state === 'CONFIRMED' ? (
                    <Text style={styles.payoutText}>✓ Payout confirmed on Devnet</Text>
                  ) : (
                    <>
                      <Sprite name="coinSpin" width={20} />
                      <Text style={styles.payoutText}>Payout on its way to your wallet…</Text>
                    </>
                  )}
                </View>
              ) : null}
              {settlementResult.payout_tx_sig ? (
                <Text style={styles.payoutSig} selectable>
                  Vault tx {truncateMiddle(settlementResult.payout_tx_sig, 10, 10)}
                </Text>
              ) : null}

              <ChunkyButton
                label="Next token"
                onPress={handleCloseSettlement}
                style={styles.resultCta}
              />
            </ScrollCard>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

/** The poster's mugshot: the token's logo in an inked frame, or its initial when there is none. */
function TokenPortrait({ token }: { token: BlitzToken }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(token.image_url) && failedUrl !== token.image_url;
  return (
    <View style={styles.portrait}>
      {showImage && token.image_url ? (
        <Image
          source={{ uri: token.image_url }}
          style={styles.portraitImage}
          onError={() => setFailedUrl(token.image_url)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Text style={styles.portraitInitial}>
          {(token.symbol.trim()[0] ?? '?').toUpperCase()}
        </Text>
      )}
    </View>
  );
}

function AuthorityMark({ label, revoked }: { label: string; revoked: boolean }) {
  return (
    <View
      style={styles.authority}
      accessible
      accessibilityLabel={`${label} authority ${revoked ? 'revoked' : 'still active'}`}
    >
      <View
        style={[
          styles.authorityDot,
          { backgroundColor: revoked ? EMERALD_INK : pirateTheme.colors.strawHatRed },
        ]}
      >
        <Text style={styles.authorityGlyph}>{revoked ? '✓' : '!'}</Text>
      </View>
      <Text style={styles.authorityText}>
        {label} {revoked ? 'revoked' : 'active'}
      </Text>
    </View>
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

const { colors, type, fonts } = pirateTheme;
const EMERALD_INK = colors.emeraldInk;
const GOLD_INK = colors.goldInk;

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  stage: {
    flex: 1,
  },
  multiplier: {
    ...type.label,
    color: colors.seekerHakiViolet,
    fontFamily: fonts.hudBold,
    fontSize: 15,
  },

  // ---- deck
  deck: {
    flex: 1,
    marginHorizontal: 22,
    marginTop: 10,
    marginBottom: 8,
  },
  posterGhost: {
    ...StyleSheet.absoluteFill,
    borderRadius: 6,
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: colors.parchmentEdge,
  },
  posterGhostBack: {
    transform: [{ rotate: '-3.5deg' }, { translateY: 4 }],
    backgroundColor: '#C9AE74',
  },
  posterGhostMid: {
    transform: [{ rotate: '2deg' }, { translateY: 2 }],
  },
  posterSlot: {
    flex: 1,
  },
  poster: {
    flex: 1,
    borderRadius: 6,
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: colors.parchment,
    paddingHorizontal: 18,
    paddingTop: 22,
    paddingBottom: 14,
    overflow: 'hidden',
  },
  pin: {
    position: 'absolute',
    top: -2,
    alignSelf: 'center',
    width: 24,
    height: 24,
  },
  posterKicker: {
    ...type.label,
    textAlign: 'center',
    color: colors.ink,
    opacity: 0.62,
    marginBottom: 10,
  },
  mugshotArea: {
    flex: 1,
    minHeight: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 10,
  },
  portrait: {
    height: '100%',
    maxHeight: 200,
    aspectRatio: 1,
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: colors.parchmentEdge,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    transform: [{ rotate: '-2deg' }],
  },
  portraitImage: {
    width: '100%',
    height: '100%',
  },
  portraitInitial: {
    fontFamily: fonts.display,
    fontSize: 72,
    lineHeight: 84,
    color: colors.ink,
  },
  tokenSymbol: {
    ...type.poster,
    fontSize: 34,
    lineHeight: 40,
    color: colors.ink,
    textAlign: 'center',
  },
  tokenName: {
    ...type.body,
    color: colors.ink,
    opacity: 0.72,
    textAlign: 'center',
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 14,
  },
  price: {
    ...type.figure,
    fontSize: 34,
    lineHeight: 38,
    color: colors.ink,
  },
  delta: {
    ...type.value,
  },
  posterRule: {
    height: 3,
    backgroundColor: colors.ink,
    marginTop: 10,
    marginBottom: 12,
  },
  ledger: {
    gap: 7,
  },
  authorityRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 18,
    rowGap: 6,
    marginTop: 12,
    marginBottom: 14,
  },
  authority: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  authorityDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorityGlyph: {
    fontFamily: fonts.hudBold,
    fontSize: 13,
    lineHeight: 16,
    color: colors.parchment,
  },
  authorityText: {
    ...type.label,
    color: colors.ink,
  },
  reward: {
    alignItems: 'center',
    borderTopWidth: 3,
    borderBottomWidth: 3,
    borderColor: colors.ink,
    paddingVertical: 6,
  },
  rewardLabel: {
    ...type.label,
    color: colors.ink,
    opacity: 0.62,
  },
  rewardValue: {
    fontFamily: fonts.display,
    fontSize: 28,
    lineHeight: 34,
    color: colors.strawHatRed,
  },

  // ---- controls
  utilityRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginBottom: 8,
  },
  utilityGlyph: {
    fontFamily: fonts.hudBold,
    fontSize: 20,
    lineHeight: 22,
    color: colors.ivory,
  },
  actionDock: {
    paddingHorizontal: 16,
  },

  // ---- messages
  notice: {
    gap: 10,
    padding: 14,
    marginHorizontal: 20,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: colors.hullHighlight,
  },
  noticeFloating: {
    position: 'absolute',
    left: -6,
    right: -6,
    bottom: 0,
    marginHorizontal: 0,
  },
  noticeTitle: {
    ...type.label,
    fontFamily: fonts.hudBold,
    color: colors.treasureGold,
  },
  noticeText: {
    ...type.body,
    color: colors.ivory,
  },
  noticeActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
  },
  noticeGrow: {
    flex: 1,
  },
  noticeLink: {
    ...type.label,
    color: colors.slate,
    textDecorationLine: 'underline',
  },

  // ---- live round
  callRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginTop: 6,
    gap: 12,
  },
  callToken: {
    flex: 1,
  },
  callSymbol: {
    ...type.hero,
    fontSize: 32,
    lineHeight: 38,
    color: colors.ivory,
  },
  callName: {
    ...type.body,
    color: colors.slate,
  },
  callStamp: {
    paddingHorizontal: 12,
    paddingVertical: 2,
    borderWidth: 3,
    borderRadius: 6,
  },
  callStampPump: {
    borderColor: colors.seaDevilEmerald,
    transform: [{ rotate: '-6deg' }],
  },
  callStampDump: {
    borderColor: colors.krakenCrimson,
    transform: [{ rotate: '6deg' }],
  },
  callStampText: {
    fontFamily: fonts.display,
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: 1,
  },
  quoteRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginTop: 6,
  },
  quoteRight: {
    alignItems: 'flex-end',
  },
  quoteLabel: {
    ...type.label,
    color: colors.slate,
  },
  quoteFigure: {
    ...type.figure,
    fontSize: 34,
    lineHeight: 38,
  },
  stakeLine: {
    ...type.caption,
    color: colors.slate,
    paddingHorizontal: 20,
    marginTop: 2,
    marginBottom: 10,
  },
  settlingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 10,
  },
  settlingText: {
    ...type.label,
    color: colors.treasureGold,
  },

  // ---- loading / error
  emptyStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    paddingHorizontal: 32,
  },
  emptyTitle: {
    ...type.title,
    color: colors.ivory,
    textAlign: 'center',
  },
  emptyText: {
    ...type.body,
    color: colors.slate,
    textAlign: 'center',
  },

  // ---- x-ray sheet
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(5, 10, 22, 0.72)',
  },
  sheet: {
    backgroundColor: colors.pirateHull,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 3,
    borderBottomWidth: 0,
    borderColor: colors.ink,
    paddingHorizontal: 22,
    paddingTop: 10,
    paddingBottom: 18,
    gap: 10,
  },
  sheetGrip: {
    alignSelf: 'center',
    width: 44,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.slate,
    opacity: 0.5,
    marginBottom: 4,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sheetTitle: {
    ...type.title,
    color: colors.ivory,
  },
  sheetLead: {
    ...type.bodyBold,
    fontSize: 17,
    color: colors.treasureGold,
  },
  sheetBody: {
    ...type.body,
    color: colors.ivory,
  },
  sheetLedger: {
    gap: 8,
  },
  sheetVerdict: {
    ...type.body,
    color: colors.slate,
  },
  sheetMonoLabel: {
    ...type.label,
    color: colors.slate,
    marginTop: 2,
  },
  sheetMono: {
    ...type.mono,
    fontSize: 13,
    color: colors.ivory,
  },

  // ---- result scroll
  resultBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(5, 10, 22, 0.86)',
  },
  result: {
    alignItems: 'center',
    gap: 4,
  },
  resultHeadline: {
    ...type.title,
    fontSize: 26,
    lineHeight: 32,
    textAlign: 'center',
    marginTop: 4,
  },
  resultPayout: {
    ...type.figure,
    color: colors.ink,
    textAlign: 'center',
  },
  resultLedger: {
    alignSelf: 'stretch',
    gap: 5,
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: 2,
    borderTopColor: colors.ink,
  },
  payoutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  payoutText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    color: colors.ink,
  },
  payoutSig: {
    ...type.mono,
    fontSize: 12,
    color: colors.ink,
    opacity: 0.6,
  },
  resultCta: {
    alignSelf: 'stretch',
    marginTop: 12,
  },
});
