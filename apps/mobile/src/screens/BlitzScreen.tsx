import React, { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Alert,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { ART_WANTED } from '../components/art/assets';
import { Burst } from '../components/art/Burst';
import { ScrollCard } from '../components/art/ScrollCard';
import { Sprite } from '../components/art/Sprite';
import { BlitzWantedPoster, WantedDeckFx } from '../components/art/WantedPoster';
import { TicketSheet } from '../components/blitz/TicketSheet';
import { PriceVoyage } from '../components/charts/PriceVoyage';
import { ChartProof } from '../components/ChartProof';
import { CoinGeckoAttribution } from '../components/CoinGeckoAttribution';
import { FuseTimer } from '../components/FuseTimer';
import {
  formatChartPrice,
  getSparklineTrendColor,
  type PriceSample,
} from '../components/charts/chartData';
import { SwipeCard, type SwipeCardHandle } from '../components/SwipeCard';
import { ChunkyButton, DuelBar, GhostButton } from '../components/ui/Buttons';
import { HudStat, LedgerRow, ScreenHeader } from '../components/ui/Hud';
import {
  CheckIcon,
  CloseIcon,
  FastForwardIcon,
  NextArrowIcon,
  RefreshIcon,
  ShareIcon,
  SoundOffIcon,
  SoundOnIcon,
  WalletIcon,
} from '../components/ui/PirateIcons';
import {
  NoTicketsError,
  PendingWagerError,
  RoundInProgressError,
  describeBetError,
  useBlitzBet,
  type BlitzBetPhase,
  type PlacedBlitzBet,
} from '../hooks/useBlitzBet';
import { useRoundMusic } from '../hooks/useMusic';
import { useBlitzTickets } from '../hooks/useBlitzTickets';
import {
  IS_DEV_BUILD,
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { useShakeToSkip } from '../hooks/useShakeToSkip';
import { SOLANA_CONSTANTS } from '../config/env';
import {
  BLITZ_DURATION_OPTIONS,
  DEFAULT_BLITZ_DURATION_SECONDS,
} from '../config/blitzDurations';
import { ApiError, apiClient } from '../services/apiClient';
import {
  isSfxMuted,
  loadSfxMuted,
  playArcadeSfx,
  playCoinsReturned,
  playSmallButtonTap,
  setSfxMuted,
  warmupArcadeSfx,
} from '../services/arcadeSfx';
import {
  clearStoredRound,
  loadStoredRound,
  markBlitzTokenSeen,
  prepareBlitzDeck,
  saveStoredRound,
} from '../services/blitzSession';
import { maxAffordableTickets } from '../services/blitzTickets';
import { openSolscanUrl, solscanTxUrl } from '../services/solscan';
import { blitzProofLink } from '../services/chartProof';
import { describeError } from '../services/errors';
import { playResultStinger, type ResultStinger } from '../services/music';
import {
  formatBlitzWinShareText,
  shareWantedPoster,
} from '../services/posterShare';
import { msUntilServerTime, serverNow } from '../services/serverClock';
import { pirateTheme } from '../theme/pirateTheme';
import { isTicketStake, settlementAmountLabel, stakeLabel } from '../utils/blitzStake';
import {
  formatMovePct,
  formatPoints,
  formatSol,
  formatSolAmount,
  pctChange,
  truncateAddress,
  truncateMiddle,
} from '../utils/format';
import type {
  BlitzDurationSeconds,
  BlitzSettleResponse,
  BlitzToken,
  Direction,
} from '../types/api';


/** When a round opened, on the server clock (rounds run a fixed length up to `expires_at`). */
function roundStartAt(expiresAt: number, durationSeconds: number): number {
  return expiresAt - durationSeconds * 1000;
}
const BLITZ_FAST_POLL_INTERVAL_MS = 900;
const BLITZ_POLL_INTERVAL_MS = 2000;
/** ~18s of patience for the server to settle before offering a manual retry. */
const SETTLE_MAX_ATTEMPTS = 12;
const PAYOUT_POLL_INTERVAL_MS = 2500;
const PAYOUT_POLL_MAX_TRIES = 24;

export interface ActiveBlitzRound {
  betId: string;
  entryPrice: number;
  expiresAt: number;
  durationSeconds: BlitzDurationSeconds;
  rugHunterBonus: boolean;
  seekerMultiplier: 1 | 2;
  direction: Direction;
  token: BlitzToken;
  /** What the round cost. Absent: a 0.05 SOL wager signed with an earlier version of the app. */
  stakeLamports?: number;
  /** Dev-only 0-SOL practice round: settled locally without touching the Vault or user totals. */
  isPractice?: boolean;
}

export function settlePracticeBlitzRound(params: {
  betId: string;
  entryPrice: number;
  exitPrice: number;
  direction: Direction;
  seekerMultiplier: 1 | 2;
  rugHunterBonus?: boolean;
}): BlitzSettleResponse {
  const { betId, entryPrice, exitPrice, direction, seekerMultiplier, rugHunterBonus = false } =
    params;
  const status: BlitzSettleResponse['status'] =
    exitPrice === entryPrice
      ? 'TIE'
      : direction === 'PUMP'
        ? exitPrice > entryPrice
          ? 'WON'
          : 'LOST'
        : exitPrice < entryPrice
          ? 'WON'
          : 'LOST';
  const pointsAwarded =
    status === 'WON' ? Math.round(100 * seekerMultiplier * (rugHunterBonus ? 1.5 : 1)) : 0;
  return {
    bet_id: betId,
    status,
    entry_price: entryPrice,
    exit_price: exitPrice,
    payout_tx_sig: null,
    payout_state: null,
    points_awarded: pointsAwarded,
    rug_hunter_bonus: rugHunterBonus,
    current_streak: status === 'WON' ? 1 : 0,
    best_streak: status === 'WON' ? 1 : 0,
    total_points: 0,
    server_time: serverNow(),
  };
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

export interface TokenRugRiskAssessment {
  level: 'LOW' | 'MEDIUM' | 'HIGH';
  label: string;
  summary: string;
}

/** Synthesizes on-chain authority flags, whale concentration, and liquidity into a quick scan verdict. */
export function assessTokenRugRisk(token: BlitzToken): TokenRugRiskAssessment {
  let flags = 0;
  if (!token.mint_authority_revoked) flags += 2;
  if (!token.freeze_authority_revoked) flags += 2;
  if (token.top_10_holders_pct > 50) flags += 2;
  else if (token.top_10_holders_pct > 35) flags += 1;
  if (token.liquidity_usd < 25_000) flags += 1;

  if (flags >= 3) {
    return {
      level: 'HIGH',
      label: 'HIGH RUG RISK',
      summary:
        !token.mint_authority_revoked || !token.freeze_authority_revoked
          ? 'Active token authority or heavy whale supply. Sail carefully.'
          : 'Ten wallets hold over half the supply with shallow liquidity.',
    };
  }
  if (flags >= 1) {
    return {
      level: 'MEDIUM',
      label: 'CAUTION',
      summary:
        token.top_10_holders_pct > 50
          ? 'Ten wallets hold more than half the supply. Whale risk is elevated.'
          : 'Moderate holder concentration or active authority — watch order flow.',
    };
  }
  return {
    level: 'LOW',
    label: 'CLEAN HULL',
    summary: 'Authorities revoked and supply is well distributed across holders.',
  };
}

export interface BuySellRatio {
  buyPct: number;
  sellPct: number;
  total: number;
}

export function computeBuySellRatio(buys: number, sells: number): BuySellRatio {
  const safeBuys = Number.isFinite(buys) && buys > 0 ? buys : 0;
  const safeSells = Number.isFinite(sells) && sells > 0 ? sells : 0;
  const total = safeBuys + safeSells;
  if (total === 0) {
    return { buyPct: 50, sellPct: 50, total: 0 };
  }
  const buyPct = Math.round((safeBuys / total) * 100);
  return { buyPct, sellPct: 100 - buyPct, total };
}

export interface LiveRoundStanding {
  state: 'WINNING' | 'EVEN' | 'LOSING';
  label: string;
}

export function getLiveRoundStanding(
  latestPrice: number | undefined,
  entryPrice: number,
  direction: Direction,
): LiveRoundStanding {
  if (
    typeof latestPrice !== 'number' ||
    !Number.isFinite(latestPrice) ||
    !Number.isFinite(entryPrice) ||
    latestPrice === entryPrice
  ) {
    return { state: 'EVEN', label: 'LEVEL · EVEN' };
  }
  const favorable =
    direction === 'PUMP' ? latestPrice > entryPrice : latestPrice < entryPrice;
  return favorable
    ? { state: 'WINNING', label: 'IN THE MONEY ▲' }
    : { state: 'LOSING', label: 'UNDERWATER ▼' };
}

export function playBlitzSettlementSfx(
  settled: Pick<BlitzSettleResponse, 'status' | 'current_streak' | 'rug_hunter_bonus'>,
): void {
  const stinger: ResultStinger =
    settled.status === 'WON' ? 'victory' : settled.status === 'TIE' ? 'draw' : 'defeat';
  // The result has its own tune. The short effects below stand in where it cannot play (web).
  if (playResultStinger(stinger, { streak: settled.current_streak })) return;

  if (settled.status === 'WON') {
    const pitchRatio = Math.min(1.4, 1 + Math.max(0, settled.current_streak - 1) * 0.06);
    playArcadeSfx('win', { pitchRatio });
    if (settled.rug_hunter_bonus || settled.current_streak >= 3) {
      setTimeout(() => playArcadeSfx('fever', { pitchRatio: 1.05 }), 120);
    }
  } else if (settled.status === 'TIE') {
    playArcadeSfx('slam', { pitchRatio: 0.85 });
  } else {
    playArcadeSfx('rug');
  }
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

export function formatBetBusyLabel(params: {
  isStartingPractice: boolean;
  betPhase: BlitzBetPhase;
  registerAttempt: number;
  registerMaxAttempts: number;
}): string | null {
  if (params.isStartingPractice) return 'STARTING PRACTICE...';
  if (params.betPhase === 'signing') return 'SIGN IN WALLET...';
  if (params.betPhase === 'confirming') return 'CONFIRMING ON-CHAIN...';
  if (params.betPhase === 'registering') {
    if (params.registerAttempt > 1) {
      return `RETRYING (${params.registerAttempt}/${params.registerMaxAttempts})...`;
    }
    return 'VERIFYING & LOCKING...';
  }
  return null;
}

export type XRayAccessState = 'ready' | 'connect_required';

/** Spyglass X-Ray is unlimited for every signed-in wallet; guests are prompted to connect first. */
export function getXRayAccessState(params: { isConnected: boolean }): XRayAccessState {
  return params.isConnected ? 'ready' : 'connect_required';
}

const WAGER_ESCAPE_HATCH_SECONDS = 6;
/** What a winning ticket call pays, as text. */
const TICKET_WIN_SOL = formatSolAmount(SOLANA_CONSTANTS.BLITZ_TICKET_WIN_PAYOUT_LAMPORTS);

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
    walletSession,
    rememberWalletSession,
    isConnected,
    hasSeekerSgt,
    debugSgtEnabled,
    practiceBlitzEnabled,
    solBalanceLamports,
    refreshBalance,
    openFaucet,
    refreshProfile,
    togglePracticeBlitz,
  } = auth;

  const {
    isPlacingBet,
    phase: betPhase,
    registerAttempt,
    registerMaxAttempts,
    statusReason: betStatusReason,
    phaseStartedAt: betPhaseStartedAt,
    pendingWager,
    placeBet,
    resumePendingTicketBet,
    resumePendingWager,
    pausePendingWager,
    discardPendingWager,
    clearError: clearBetError,
  } = useBlitzBet();

  // Prepaid tickets: the wallet opens once for the purchase, then every call spends a ticket
  const {
    tickets,
    pendingRefund: pendingTicketRefund,
    phase: ticketPhase,
    pendingPurchase,
    notice: ticketNotice,
    error: ticketError,
    refresh: refreshTickets,
    setTickets,
    buy: buyTickets,
    retryPending: retryPendingPurchase,
    restore: restoreTickets,
    cashOut: cashOutTickets,
    clearMessages: clearTicketMessages,
  } = useBlitzTickets(isConnected ? walletAddress : null);
  const [ticketSheetOpen, setTicketSheetOpen] = useState(false);
  /** `createdAt` of the unfinished purchase whose banner the player hid. */
  const [hiddenPurchaseAt, setHiddenPurchaseAt] = useState<number | null>(null);

  const [wagerWaitNow, setWagerWaitNow] = useState(0);
  const [sfxMuted, setSfxMutedState] = useState(() => isSfxMuted());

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
  useEffect(() => {
    if (betPhaseStartedAt === null) return;
    const timer = setInterval(() => {
      setWagerWaitNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [betPhaseStartedAt]);
  const wagerWaitSeconds =
    betPhaseStartedAt === null || wagerWaitNow < betPhaseStartedAt
      ? 0
      : Math.floor((wagerWaitNow - betPhaseStartedAt) / 1000);

  const [tokens, setTokens] = useState<BlitzToken[]>([]);
  const [deckIndex, setDeckIndex] = useState(0);
  const [isLoadingFeed, setIsLoadingFeed] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [showFaucetCta, setShowFaucetCta] = useState(false);
  const [cardResetKey, setCardResetKey] = useState(0);
  const [instantResetKey, setInstantResetKey] = useState(0);

  // One Piece poster stack & FX state
  const swipeCardRef = useRef<SwipeCardHandle>(null);
  const deckProgress = useSharedValue(0);
  const mountedRef = useRef(true);
  const isRefreshingFeedRef = useRef(false);
  const tokensRef = useRef<BlitzToken[]>([]);
  const deckIndexRef = useRef(0);
  const skippingRef = useRef(false);
  const pendingSkipAddressRef = useRef<string | null>(null);
  const skipRunIdRef = useRef(0);
  const skipSideRef = useRef<1 | -1>(-1);
  const [windFx, setWindFx] = useState<{ seq: number; side: 1 | -1 } | null>(null);
  const [slamSeq, setSlamSeq] = useState(0);
  const [skipPulse, setSkipPulse] = useState(0);
  const [speedlinesSeq, setSpeedlinesSeq] = useState(0);

  // Active Blitz wager state
  const [blitzDuration, setBlitzDuration] = useState<BlitzDurationSeconds>(
    DEFAULT_BLITZ_DURATION_SECONDS,
  );
  const [activeRound, setActiveRound] = useState<ActiveBlitzRound | null>(null);
  // The lobby tune hands over to the jig while a call is live
  useRoundMusic(activeRound !== null);
  const activeRoundRef = useRef<ActiveBlitzRound | null>(null);
  const [priceSamples, setPriceSamples] = useState<PriceSample[]>([]);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(DEFAULT_BLITZ_DURATION_SECONDS);
  const [isSettling, setIsSettling] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);
  const [settlementResult, setSettlementResult] =
    useState<BlitzSettleResponse | null>(null);
  const [settlementIsPractice, setSettlementIsPractice] = useState(false);
  const [settledMeta, setSettledMeta] = useState<{
    tokenAddress: string;
    symbol: string;
    direction: Direction;
    /** For the Verify link: the pool behind the token card and when the call ran (server ms). */
    poolAddress: string;
    startAt: number;
    endAt: number;
  } | null>(null);
  const [shareLabel, setShareLabel] = useState<string | null>(null);
  const settlementShotRef = useRef<ComponentRef<typeof View> | null>(null);
  const [isStartingPractice, setIsStartingPractice] = useState(false);
  const latestPriceRef = useRef<number | null>(null);
  const insets = useSafeAreaInsets();

  // Spyglass X-Ray bottom sheet state (unlimited for connected wallets)
  const [xRayOpen, setXRayOpen] = useState(false);
  // The flare / splash that marks the round going live
  const [burst, setBurst] = useState<{ direction: Direction; seq: number } | null>(null);

  const settleStartedRef = useRef(false);
  const lastHeartbeatSecondRef = useRef<number | null>(null);
  const restoredWalletRef = useRef<string | null>(null);

  const currentToken = useMemo(() => {
    if (tokens.length === 0) return null;
    return tokens[deckIndex % tokens.length] ?? null;
  }, [deckIndex, tokens]);

  const nextToken = useMemo(() => {
    if (tokens.length <= 1) return null;
    return tokens[(deckIndex + 1) % tokens.length] ?? null;
  }, [deckIndex, tokens]);

  const nextPosterStyle = useAnimatedStyle(() => {
    const p = deckProgress.value;
    const scale = interpolate(p, [0, 1], [0.95, 1], Extrapolation.CLAMP);
    const rotate = interpolate(p, [0, 1], [2.2, 0], Extrapolation.CLAMP);
    const translateY = interpolate(p, [0, 1], [5, 0], Extrapolation.CLAMP);
    const opacity = interpolate(p, [0, 1], [0.9, 1], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ translateY }, { rotateZ: `${rotate}deg` }, { scale }],
    };
  });

  const backPosterStyle = useAnimatedStyle(() => {
    const p = deckProgress.value;
    const scale = interpolate(p, [0, 1], [0.915, 0.95], Extrapolation.CLAMP);
    const rotate = interpolate(p, [0, 1], [-3.2, -1.6], Extrapolation.CLAMP);
    const translateY = interpolate(p, [0, 1], [8, 5], Extrapolation.CLAMP);
    const opacity = interpolate(p, [0, 1], [0.72, 0.86], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ translateY }, { rotateZ: `${rotate}deg` }, { scale }],
    };
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    tokensRef.current = tokens;
  }, [tokens]);

  useEffect(() => {
    deckIndexRef.current = deckIndex;
  }, [deckIndex]);

  useEffect(() => {
    activeRoundRef.current = activeRound;
  }, [activeRound]);

  const fetchFeed = useCallback(
    async (options?: {
      isActive?: () => boolean;
      silent?: boolean;
      quietOnError?: boolean;
    }) => {
      const isActive = options?.isActive ?? (() => mountedRef.current);
      const silent = Boolean(options?.silent);
      const quietOnError = Boolean(options?.quietOnError);
      if (isRefreshingFeedRef.current) return;
      isRefreshingFeedRef.current = true;
      try {
        const res = await apiClient.getBlitzFeed();
        if (!isActive()) return;
        const ordered = prepareBlitzDeck(res.tokens ?? []);
        tokensRef.current = ordered;
        setTokens(ordered);
        if (!activeRoundRef.current) {
          deckIndexRef.current = 0;
          setDeckIndex(0);
          skippingRef.current = false;
          pendingSkipAddressRef.current = null;
          skipRunIdRef.current += 1;
          setInstantResetKey((prev) => prev + 1);
        }
        setFeedError(null);
      } catch (err) {
        if (!isActive()) return;
        const message = describeError(err, 'Could not load the trending Solana pools.');
        if (silent && tokensRef.current.length > 0) {
          if (!quietOnError) {
            setActionBanner(message);
          }
        } else {
          setFeedError(message);
        }
      } finally {
        isRefreshingFeedRef.current = false;
        if (isActive()) {
          setIsLoadingFeed(false);
        }
      }
    },
    [],
  );

  const reloadFeed = useCallback(() => {
    setIsLoadingFeed(true);
    setFeedError(null);
    void fetchFeed();
  }, [fetchFeed]);

  useEffect(() => {
    let active = true;
    void (async () => {
      await fetchFeed({ isActive: () => active });
    })();
    return () => {
      active = false;
    };
  }, [fetchFeed]);

  /** Puts a registered bet on screen and remembers it across restarts and tab switches. */
  const startRound = useCallback((placed: PlacedBlitzBet, wallet: string) => {
    const durationSeconds: BlitzDurationSeconds = placed.bet.duration_seconds ?? 60;
    const round: ActiveBlitzRound = {
      betId: placed.bet.bet_id,
      entryPrice: placed.bet.entry_price,
      expiresAt: placed.bet.expires_at,
      durationSeconds,
      rugHunterBonus: Boolean(placed.bet.rug_hunter_bonus),
      seekerMultiplier: placed.bet.seeker_multiplier,
      direction: placed.direction,
      token: placed.token,
      // Only a ticket bet reports a ticket balance; a resumed 0.05 SOL wager does not
      stakeLamports:
        placed.bet.tickets_left !== undefined ? SOLANA_CONSTANTS.BLITZ_TICKET_LAMPORTS : undefined,
    };
    markBlitzTokenSeen(round.token.token_address);
    setSettlementResult(null);
    setShareLabel(null);
    setSettleError(null);
    setActionBanner(null);
    setRemainingSeconds(
      Math.min(
        durationSeconds,
        Math.ceil(msUntilServerTime(round.expiresAt) / 1000),
      ),
    );
    // The voyage starts at the entry price when the round opened (server time)
    setPriceSamples([
      { timestamp: roundStartAt(round.expiresAt, durationSeconds), price: round.entryPrice },
    ]);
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
        const durationSeconds: BlitzDurationSeconds = stored.durationSeconds ?? 60;
        setPriceSamples([
          { timestamp: roundStartAt(stored.expiresAt, durationSeconds), price: stored.entryPrice },
        ]);
        setActiveRound({
          betId: stored.betId,
          entryPrice: stored.entryPrice,
          expiresAt: stored.expiresAt,
          durationSeconds,
          rugHunterBonus: Boolean(stored.rugHunterBonus),
          seekerMultiplier: stored.seekerMultiplier,
          direction: stored.direction,
          token: stored.token,
          stakeLamports: stored.stakeLamports,
        });
        return;
      }
      try {
        const placed = await resumePendingWager(walletAddress, {
          debugSgt: debugSgtEnabled,
        });
        if (cancelled) return;
        if (placed) {
          startRound(placed, walletAddress);
          return;
        }
      } catch {
        // Still unregistered: the recovery banner offers a manual retry
      }
      // A ticket call whose answer never arrived: show its round if the server started one
      const ticketRound = await resumePendingTicketBet(walletAddress, {
        debugSgt: debugSgtEnabled,
      });
      if (cancelled || !ticketRound) return;
      startRound(ticketRound, walletAddress);
      if (ticketRound.bet.tickets_left !== undefined) setTickets(ticketRound.bet.tickets_left);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    debugSgtEnabled,
    resumePendingTicketBet,
    resumePendingWager,
    setTickets,
    startRound,
    walletAddress,
  ]);

  const advanceDeck = useCallback(
    (seenAddress?: string | null) => {
      if (seenAddress) {
        markBlitzTokenSeen(seenAddress);
      }
      const len = tokensRef.current.length;
      if (len === 0) return;
      const nextIdx = deckIndexRef.current + 1;
      if (nextIdx >= len) {
        deckIndexRef.current = 0;
        setDeckIndex(0);
        void fetchFeed({ silent: true, quietOnError: true });
      } else {
        deckIndexRef.current = nextIdx;
        setDeckIndex(nextIdx);
      }
    },
    [fetchFeed],
  );

  const finalizeSkip = useCallback(
    (runId: number) => {
      if (skipRunIdRef.current !== runId) return;
      skippingRef.current = false;
      const skippedAddress = pendingSkipAddressRef.current;
      pendingSkipAddressRef.current = null;
      advanceDeck(skippedAddress);
      setInstantResetKey((prev) => prev + 1);
      setSlamSeq((n) => n + 1);
      playArcadeSfx('tick', { pitchRatio: 0.9 });
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    },
    [advanceDeck],
  );

  const skipToNextCard = useCallback(() => {
    if (
      tokens.length <= 1 ||
      activeRound ||
      isPlacingBet ||
      isSettling ||
      pendingWager
    ) {
      return;
    }
    setSkipPulse((n) => n + 1);
    setActionBanner(null);
    setShowFaucetCta(false);

    // If the player taps Skip rapidly mid-gust, finish the previous card immediately so it stays snappy
    if (skippingRef.current) {
      skipRunIdRef.current += 1;
      skippingRef.current = false;
      const prevSkipped = pendingSkipAddressRef.current;
      pendingSkipAddressRef.current = null;
      swipeCardRef.current?.snapToCenter();
      advanceDeck(prevSkipped);
      setInstantResetKey((prev) => prev + 1);
    }

    const activeTokens = tokensRef.current;
    const tokenBeingSkipped =
      activeTokens.length > 0
        ? activeTokens[deckIndexRef.current % activeTokens.length]
        : null;
    pendingSkipAddressRef.current = tokenBeingSkipped?.token_address ?? null;

    const side = skipSideRef.current;
    skipSideRef.current = side === -1 ? 1 : -1;
    const runId = skipRunIdRef.current + 1;
    skipRunIdRef.current = runId;
    skippingRef.current = true;

    setWindFx((prev) => ({ seq: (prev?.seq ?? 0) + 1, side }));
    playArcadeSfx('jitter', { pitchRatio: 1.1 });
    void Haptics.selectionAsync().catch(() => {});

    if (swipeCardRef.current) {
      swipeCardRef.current.blowAway(side, () => finalizeSkip(runId));
    } else {
      finalizeSkip(runId);
    }
  }, [activeRound, advanceDeck, finalizeSkip, isPlacingBet, isSettling, pendingWager, tokens.length]);

  useShakeToSkip({
    enabled:
      Boolean(currentToken) &&
      tokens.length > 1 &&
      !activeRound &&
      !isPlacingBet &&
      !isStartingPractice &&
      !isSettling &&
      !pendingWager &&
      !settlementResult &&
      !xRayOpen,
    onShake: skipToNextCard,
  });

  const handleOpenSpyglassXRay = useCallback(() => {
    if (!currentToken) return;
    setXRayOpen(true);
    if (isConnected) {
      playArcadeSfx('tick', { pitchRatio: 1.25 });
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  }, [currentToken, isConnected]);

  const executeSettle = useCallback(
    async (round: ActiveBlitzRound) => {
      if (settleStartedRef.current) return;
      settleStartedRef.current = true;
      setIsSettling(true);
      setSettleError(null);

      if (round.isPractice) {
        let exitPrice = latestPriceRef.current ?? round.entryPrice;
        try {
          const live = await apiClient.getBlitzPrice(round.token.token_address);
          if (Number.isFinite(live.price_usd) && live.price_usd > 0) {
            exitPrice = live.price_usd;
          }
        } catch {
          // Keep the last polled live price if CoinGecko is briefly unreachable
        }
        const settled = settlePracticeBlitzRound({
          betId: round.betId,
          entryPrice: round.entryPrice,
          exitPrice,
          direction: round.direction,
          seekerMultiplier: round.seekerMultiplier,
          rugHunterBonus: round.rugHunterBonus,
        });
        setSettlementIsPractice(true);
        setSettledMeta({
          tokenAddress: round.token.token_address,
          symbol: round.token.symbol,
          direction: round.direction,
          poolAddress: round.token.pool_address,
          startAt: roundStartAt(round.expiresAt, round.durationSeconds),
          endAt: round.expiresAt,
        });
        setSettlementResult(settled);
        setActiveRound(null);
        setIsSettling(false);
        settleStartedRef.current = false;

        playBlitzSettlementSfx(settled);
        if (settled.status === 'WON') {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        } else if (settled.status === 'TIE') {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        } else {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        }
        return;
      }

      let lastErr: unknown = null;
      for (let attempt = 0; attempt < SETTLE_MAX_ATTEMPTS; attempt += 1) {
        try {
          const settled = await apiClient.settleBlitzBet(round.betId, {
            debug_sgt: debugSgtEnabled || undefined,
          });
          await clearStoredRound();
          setSettlementIsPractice(false);
          setSettledMeta({
            tokenAddress: round.token.token_address,
            symbol: round.token.symbol,
            direction: round.direction,
            poolAddress: round.token.pool_address,
            startAt: roundStartAt(round.expiresAt, round.durationSeconds),
            endAt: round.expiresAt,
          });
          setSettlementResult(settled);
          // A tie hands the ticket back, so the server's count is the one to show
          if (typeof settled.tickets === 'number') setTickets(settled.tickets);
          setActiveRound(null);
          setIsSettling(false);

          playBlitzSettlementSfx(settled);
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
          let waitMs = 600;
          if (err instanceof ApiError && status === 409) {
            const expiresAt = Number(
              (err.details as { expires_at?: unknown } | null)?.expires_at,
            );
            if (Number.isFinite(expiresAt) && expiresAt > 0) {
              waitMs = Math.min(
                2000,
                Math.max(150, msUntilServerTime(expiresAt) + 80),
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
    [debugSgtEnabled, refreshBalance, refreshProfile, setTickets, user],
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
        Math.min(activeRound.durationSeconds, tick.remainingSeconds),
      );

      if (tick.shouldTriggerHeartbeat) {
        lastHeartbeatSecondRef.current = tick.remainingSeconds;
        const urgency = Math.max(1, 6 - tick.remainingSeconds);
        playArcadeSfx('heartbeat', { pitchRatio: 0.95 + (urgency - 1) * 0.06 });
        if (tick.remainingSeconds <= 3) {
          playArcadeSfx('tick', {
            pitchRatio: 0.95 + (4 - tick.remainingSeconds) * 0.14,
          });
        }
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
        playArcadeSfx('boom');
        void executeSettleRef.current(activeRound);
      }
    };

    timer = setInterval(updateTick, 100);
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

    const pollMs =
      activeRound.durationSeconds <= 5
        ? BLITZ_FAST_POLL_INTERVAL_MS
        : BLITZ_POLL_INTERVAL_MS;
    const interval = setInterval(() => {
      void pollPrice();
    }, pollMs);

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
    // Two answers can arrive close together; the coins are heard once
    let confirmed = false;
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
          if (latest.payout_state === 'CONFIRMED' && !confirmed) {
            confirmed = true;
            // The SOL has reached the wallet (a win, or a stake handed back on a tie)
            playCoinsReturned();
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
        playArcadeSfx('tick', { pitchRatio: 1.25 });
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

  const openTicketSheet = useCallback(() => {
    clearTicketMessages();
    setTicketSheetOpen(true);
    void refreshTickets();
    void refreshBalance();
  }, [clearTicketMessages, refreshBalance, refreshTickets]);

  /** The one wallet prompt of a Blitz session: a single transfer for `quantity` tickets. */
  const handleBuyTickets = useCallback(
    async (quantity: number) => {
      if (!walletAddress) return;
      try {
        const step = await buyTickets({
          walletAddress,
          walletSession,
          tickets: quantity,
          onSessionUpdated: (session) => void rememberWalletSession(session),
        });
        if (step.kind === 'credited') {
          playArcadeSfx('tick', { pitchRatio: 1.25 });
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          // Straight back to the deck: the tickets are in the header
          setTicketSheetOpen(false);
        }
      } catch {
        // The sheet shows what went wrong; a purchase that may have been sent stays saved
      } finally {
        void refreshBalance();
      }
    },
    [buyTickets, refreshBalance, rememberWalletSession, walletAddress, walletSession],
  );

  const handleRetryPurchase = useCallback(async () => {
    try {
      const step = await retryPendingPurchase();
      if (step?.kind === 'credited') void refreshBalance();
    } catch {
      // Still unknown: the purchase stays saved and the banner stays up
    }
  }, [refreshBalance, retryPendingPurchase]);

  const handleRestoreTickets = useCallback(async () => {
    try {
      await restoreTickets();
    } catch {
      // The sheet shows the error
    }
  }, [restoreTickets]);

  const handleCashOutTickets = useCallback(async () => {
    try {
      return await cashOutTickets();
    } catch {
      return null;
    }
  }, [cashOutTickets]);

  // A cash-out lands a few seconds after it is requested: re-read the wallet when it has
  const pendingRefundId = pendingTicketRefund?.refund_id ?? null;
  useEffect(() => {
    if (pendingRefundId === null) void refreshBalance();
  }, [pendingRefundId, refreshBalance]);

  const handleSwipeDecision = useCallback(
    async (direction: Direction) => {
      if (!currentToken || activeRound || isPlacingBet || isStartingPractice) return;

      clearBetError();
      setActionBanner(null);
      setShowFaucetCta(false);

      // Dev-only 0-SOL Practice Blitz: runs the full chart, fuse, and ScrollCard settlement
      // locally with live CoinGecko prices and zero wallet signing or SOL transfers.
      if (practiceBlitzEnabled) {
        setIsStartingPractice(true);
        try {
          let entryPrice = currentToken.price_usd;
          try {
            const live = await apiClient.getBlitzPrice(currentToken.token_address);
            if (Number.isFinite(live.price_usd) && live.price_usd > 0) {
              entryPrice = live.price_usd;
            }
          } catch {
            // Fall back to the feed snapshot price if the instant price poll fails
          }

          const nowMs = serverNow();
          const rugHunterBonus =
            direction === 'DUMP' && assessTokenRugRisk(currentToken).level !== 'LOW';
          const practiceRound: ActiveBlitzRound = {
            betId: `practice-${nowMs}`,
            entryPrice,
            expiresAt: nowMs + blitzDuration * 1000,
            durationSeconds: blitzDuration,
            rugHunterBonus,
            seekerMultiplier: hasSeekerSgt ? 2 : 1,
            direction,
            token: currentToken,
            isPractice: true,
          };
          markBlitzTokenSeen(practiceRound.token.token_address);
          setSettlementResult(null);
          setShareLabel(null);
          setSettlementIsPractice(false);
          setSettleError(null);
          setRemainingSeconds(blitzDuration);
          setPriceSamples([{ timestamp: nowMs, price: entryPrice }]);
          latestPriceRef.current = entryPrice;
          setActiveRound(practiceRound);
          setBurst((prev) => ({ direction, seq: (prev?.seq ?? 0) + 1 }));
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        } finally {
          setIsStartingPractice(false);
        }
        return;
      }

      if (!isConnected || !walletAddress) {
        setActionBanner('Connect your Solana wallet to buy tickets and make a call.');
        setCardResetKey((prev) => prev + 1);
        return;
      }

      if (pendingWager) {
        // An earlier wager is still unregistered: finish that one instead of paying twice
        setCardResetKey((prev) => prev + 1);
        await handleRetryPendingWager();
        return;
      }

      if (tickets === 0) {
        // Out of tickets: nothing to call with. The counter is one tap from more.
        setCardResetKey((prev) => prev + 1);
        openTicketSheet();
        return;
      }

      try {
        // No wallet prompt here: the call spends one prepaid ticket
        const placed = await placeBet({
          token: currentToken,
          direction,
          walletAddress,
          durationSeconds: blitzDuration,
          debugSgt: debugSgtEnabled,
          onTicketsChanged: setTickets,
        });

        playArcadeSfx('tick', { pitchRatio: 1.25 });
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => {});

        startRound(placed, walletAddress);
      } catch (err) {
        // The call did not start: snap the card back. A 0.05 SOL wager that DID leave the
        // wallet earlier is handled by the recovery banner instead of an error message.
        if (err instanceof NoTicketsError) {
          setTickets(0);
          openTicketSheet();
        } else if (err instanceof RoundInProgressError) {
          if (err.ticketsLeft !== null) setTickets(err.ticketsLeft);
          const endsIn =
            err.expiresAt !== null
              ? Math.max(1, Math.ceil(msUntilServerTime(err.expiresAt) / 1000))
              : null;
          setActionBanner(
            endsIn !== null ? `${err.message} It ends in about ${endsIn}s.` : err.message,
          );
        } else if (!(err instanceof PendingWagerError)) {
          const message = describeBetError(err);
          setActionBanner(message);
          setShowFaucetCta(message.includes('faucet'));
        }
        setCardResetKey((prev) => prev + 1);
      }
    },
    [
      activeRound,
      blitzDuration,
      clearBetError,
      currentToken,
      debugSgtEnabled,
      handleRetryPendingWager,
      hasSeekerSgt,
      isConnected,
      isPlacingBet,
      isStartingPractice,
      openTicketSheet,
      pendingWager,
      placeBet,
      practiceBlitzEnabled,
      setTickets,
      startRound,
      tickets,
      walletAddress,
    ],
  );

  const handleCloseSettlement = useCallback(() => {
    const seenAddress = settledMeta?.tokenAddress ?? null;
    setSettlementResult(null);
    setSettlementIsPractice(false);
    setSettledMeta(null);
    setShareLabel(null);
    setSettleError(null);
    setPriceSamples([]);
    latestPriceRef.current = null;
    advanceDeck(seenAddress);
    setInstantResetKey((prev) => prev + 1);
    setSlamSeq((n) => n + 1);
  }, [advanceDeck, settledMeta?.tokenAddress]);

  const handleShareSettlement = useCallback(async () => {
    if (!settlementResult || !settledMeta) return;
    const moveText = formatMovePct(
      pctChange(settlementResult.entry_price, settlementResult.exit_price),
    );
    const outcome = await shareWantedPoster({
      targetRef: settlementShotRef,
      fallbackMessage: formatBlitzWinShareText({
        symbol: settledMeta.symbol,
        direction: settledMeta.direction,
        movePctText: moveText,
        pointsAwarded: settlementResult.points_awarded,
        rugHunterBonus: Boolean(settlementResult.rug_hunter_bonus),
        isPractice: settlementIsPractice,
        payoutLabel: settlementAmountLabel({
          status: 'WON',
          stakeLamports: settlementResult.stake_lamports,
          payoutLamports: settlementResult.payout_lamports,
        }),
      }),
      dialogTitle: `Share $${settledMeta.symbol} RugRush Bounty`,
    });
    if (outcome === 'copied') {
      setShareLabel('Copied!');
      setTimeout(() => setShareLabel(null), 2000);
    } else if (outcome === 'shared') {
      setShareLabel('Shared!');
      setTimeout(() => setShareLabel(null), 2000);
    }
  }, [settledMeta, settlementIsPractice, settlementResult]);

  const handleEnablePracticeMode = useCallback(async () => {
    await togglePracticeBlitz(true);
    setActionBanner(null);
    setShowFaucetCta(false);
  }, [togglePracticeBlitz]);

  const handleCardLaunch = useCallback((direction: Direction) => {
    const side: 1 | -1 = direction === 'PUMP' ? 1 : -1;
    setSpeedlinesSeq((n) => n + 1);
    setWindFx((prev) => ({ seq: (prev?.seq ?? 0) + 1, side }));
    playArcadeSfx('slam', { pitchRatio: direction === 'PUMP' ? 1.08 : 0.92 });
  }, []);

  const handleButtonDecision = useCallback(
    (direction: Direction) => {
      if (
        !currentToken ||
        activeRound ||
        isPlacingBet ||
        isStartingPractice ||
        pendingWager ||
        skippingRef.current
      ) {
        return;
      }
      if (swipeCardRef.current) {
        swipeCardRef.current.commitDirection(direction);
      } else {
        void handleSwipeDecision(direction);
      }
    },
    [activeRound, currentToken, handleSwipeDecision, isPlacingBet, isStartingPractice, pendingWager],
  );

  const betButtonSuffix = formatBetBusyLabel({
    isStartingPractice,
    betPhase,
    registerAttempt,
    registerMaxAttempts,
  });
  const isWaitingForBet = betPhase === 'confirming' || betPhase === 'registering';
  const showWagerProgressNotice =
    isWaitingForBet &&
    (Boolean(betStatusReason) ||
      registerAttempt > 1 ||
      wagerWaitSeconds >= WAGER_ESCAPE_HATCH_SECONDS);
  const canPauseWagerWait =
    isWaitingForBet &&
    (wagerWaitSeconds >= WAGER_ESCAPE_HATCH_SECONDS || registerAttempt > 1);
  const deckLocked = isPlacingBet || isStartingPractice || Boolean(pendingWager);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const scrollWidth = Math.min(windowWidth - 24, 430);
  // Phones use full poster width; tablets & desktop web keep vertical One Piece proportions
  const availableDeckHeight = Math.max(360, windowHeight - 280);
  const deckWidth =
    windowWidth <= 460
      ? Math.max(280, windowWidth - 36)
      : Math.max(300, Math.min(windowWidth - 40, Math.round(availableDeckHeight * 0.72), 420));
  // Short phones tighten poster spacing while keeping the One Piece mugshot visible
  const roomy = windowHeight >= 740;
  // Narrow phones tighten the SKIP / duration / X-RAY utility bar so both buttons stay balanced
  const narrowUtility = windowWidth < 390;
  const utilityIconSize = narrowUtility ? 22 : 26;

  const latestPrice =
    priceSamples.length > 0
      ? priceSamples[priceSamples.length - 1].price
      : activeRound?.entryPrice;
  useEffect(() => {
    latestPriceRef.current = latestPrice ?? null;
  }, [latestPrice]);
  const liveColor = activeRound
    ? getSparklineTrendColor(latestPrice, activeRound.entryPrice, activeRound.direction)
    : pirateTheme.colors.ivory;
  const liveStanding = activeRound
    ? getLiveRoundStanding(latestPrice, activeRound.entryPrice, activeRound.direction)
    : null;
  const xRayRisk = currentToken ? assessTokenRugRisk(currentToken) : null;
  const currentRugHunterEligible = Boolean(xRayRisk && xRayRisk.level !== 'LOW');
  const nextRugHunterEligible = Boolean(nextToken && assessTokenRugRisk(nextToken).level !== 'LOW');
  const xRayFlow = currentToken
    ? computeBuySellRatio(currentToken.buys_5m, currentToken.sells_5m)
    : null;
  // Only a problem when there is nothing to play with: no tickets and no SOL for one
  const balanceLow =
    solBalanceLamports !== null &&
    maxAffordableTickets(solBalanceLamports) < 1 &&
    (tickets ?? 0) === 0;
  const showPurchaseBanner =
    pendingPurchase !== null && pendingPurchase.createdAt !== hiddenPurchaseAt && !ticketSheetOpen;
  const xRayUnlocked = getXRayAccessState({ isConnected }) === 'ready';
  const xRayStatusColor = !xRayUnlocked
    ? pirateTheme.colors.slate
    : xRayOpen
      ? pirateTheme.colors.treasureGold
      : pirateTheme.colors.seaDevilEmerald;
  const seekerMultiplier: 1 | 2 = hasSeekerSgt ? 2 : 1;
  const settlementProof = settledMeta
    ? blitzProofLink({
        poolAddress: settledMeta.poolAddress,
        startAtMs: settledMeta.startAt,
        endAtMs: settledMeta.endAt,
      })
    : null;
  const settlementMovePct = settlementResult
    ? pctChange(settlementResult.entry_price, settlementResult.exit_price)
    : 0;
  const resultSpriteWidth = Math.min(
    Math.round(scrollWidth * 0.76),
    Math.max(180, Math.round(windowHeight * 0.22 * (600 / 280))),
  );

  return (
    <View style={styles.root}>
      <ScreenHeader title="Blitz">
        <GhostButton
          onPress={handleToggleSfx}
          accessibilityLabel={sfxMuted ? 'Unmute sound effects' : 'Mute sound effects'}
          active={!sfxMuted}
          style={styles.soundBtn}
        >
          {sfxMuted ? <SoundOffIcon size={18} /> : <SoundOnIcon size={18} />}
        </GhostButton>
        {practiceBlitzEnabled ? (
          <Pressable
            onPressIn={playSmallButtonTap}
            onPress={onNavigateToConnect}
            disabled={!onNavigateToConnect}
            hitSlop={6}
            style={({ pressed }) => [styles.practiceBadge, pressed && styles.badgePressed]}
            accessibilityRole={onNavigateToConnect ? 'button' : 'text'}
            accessibilityLabel="Demo practice mode active. Open Crew to switch modes."
          >
            <View style={styles.practiceDot} />
            <Text style={styles.practiceBadgeText}>DEMO</Text>
          </Pressable>
        ) : null}
        {hasSeekerSgt ? (
          <View style={styles.multiplierPill}>
            <Text style={styles.multiplier}>2× PTS</Text>
          </View>
        ) : null}
        {isConnected && !practiceBlitzEnabled ? (
          <HudStat
            compact
            // Capped so a very large stack cannot push the header off a narrow screen
            value={`🎟 ${tickets === null ? '—' : tickets > 999 ? '999+' : tickets}`}
            color={
              tickets === 0 ? pirateTheme.colors.treasureGold : pirateTheme.colors.ivory
            }
            onPress={openTicketSheet}
            accessibilityLabel={`${tickets ?? 0} tickets. Tap to buy tickets or cash out.`}
          />
        ) : null}
        {isConnected ? (
          <HudStat
            compact
            sprite="coinSpin"
            value={solBalanceLamports === null ? '—' : formatSol(solBalanceLamports)}
            unit="SOL"
            color={
              balanceLow && !practiceBlitzEnabled
                ? pirateTheme.colors.krakenCrimson
                : pirateTheme.colors.ivory
            }
            onPress={onNavigateToConnect}
            accessibilityLabel="Wallet Devnet SOL balance. Tap to open Crew and wallet settings."
          />
        ) : !practiceBlitzEnabled && onNavigateToConnect ? (
          <GhostButton
            onPress={onNavigateToConnect}
            active
            accessibilityLabel="Connect wallet to buy tickets"
          >
            <WalletIcon size={22} />
          </GhostButton>
        ) : null}
      </ScreenHeader>

      {activeRound ? (
        <View style={styles.liveStage}>
          <FuseTimer
            deadlineAt={activeRound.expiresAt}
            totalMs={activeRound.durationSeconds * 1000}
            secondsLeft={remainingSeconds}
            urgentThreshold={activeRound.durationSeconds <= 5 ? 2 : 5}
          />

          <View style={styles.callRow}>
            <View style={styles.callToken}>
              <Text style={styles.callSymbol} numberOfLines={1} adjustsFontSizeToFit>
                ${activeRound.token.symbol}
              </Text>
              <Text style={styles.callName} numberOfLines={1}>
                {activeRound.token.name} · {activeRound.durationSeconds}s Blitz
              </Text>
            </View>
            <View style={styles.callRight}>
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
              {liveStanding ? (
                <View style={[styles.standingPill, { borderColor: liveColor }]}>
                  <Text style={[styles.standingText, { color: liveColor }]}>
                    {liveStanding.label}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>

          {activeRound.rugHunterBonus ? (
            <View style={styles.liveRugBanner}>
              <Text style={styles.liveRugBannerText}>
                ★ RUG HUNTER ACTIVE · +50% BOUNTY PTS ON WIN
              </Text>
            </View>
          ) : null}

          <View style={styles.voyageWrap}>
            <PriceVoyage
              samples={priceSamples}
              entryPrice={activeRound.entryPrice}
              direction={activeRound.direction}
              startAt={roundStartAt(activeRound.expiresAt, activeRound.durationSeconds)}
              windowMs={activeRound.durationSeconds * 1000}
              deadlineAt={activeRound.expiresAt}
            />
          </View>

          <View style={styles.liveConsole}>
            <View style={styles.quoteRow}>
              <View style={styles.quoteCol}>
                <Text style={styles.quoteLabel}>Live Price</Text>
                <Text
                  style={[styles.quoteFigure, { color: liveColor }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {formatChartPrice(latestPrice ?? activeRound.entryPrice)}
                </Text>
              </View>
              <View style={styles.quoteDivider} />
              <View style={[styles.quoteCol, styles.quoteRight]}>
                <Text style={styles.quoteLabel}>Since Entry</Text>
                <Text
                  style={[styles.quoteFigure, { color: liveColor }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {formatMovePct(
                    pctChange(activeRound.entryPrice, latestPrice ?? activeRound.entryPrice),
                  )}
                </Text>
              </View>
            </View>
            <View style={styles.consoleFoot}>
              <Text style={styles.stakeLine} numberOfLines={1}>
                {activeRound.isPractice
                  ? `Practice · Entry ${formatChartPrice(activeRound.entryPrice)} · 0 SOL wager`
                  : `Entry ${formatChartPrice(activeRound.entryPrice)} · Win pays ${
                      isTicketStake(activeRound.stakeLamports) ? TICKET_WIN_SOL : '0.095'
                    } SOL${
                      activeRound.seekerMultiplier === 2 ? ' · 2× bounty' : ''
                    }`}
              </Text>
            </View>
          </View>

          {activeRound.isPractice && !isSettling ? (
            <View style={styles.practiceControls}>
              <GhostButton
                onPress={() => void executeSettle(activeRound)}
                active
                style={styles.practiceSettleBtn}
                accessibilityLabel="Finish practice round immediately and view settlement"
              >
                <FastForwardIcon size={26} />
              </GhostButton>
            </View>
          ) : null}

          <Burst shot={burst} />

          {settleError ? (
            <View style={[styles.notice, styles.noticeError]}>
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
          <View style={[styles.deck, { width: deckWidth }]}>
            {/* Deep stack sheet peeking from the back with matching torn parchment silhouette */}
            <Animated.View
              pointerEvents="none"
              style={[styles.posterUnderlay, backPosterStyle]}
            >
              <Image
                source={ART_WANTED.posterSheet}
                fadeDuration={0}
                resizeMode="stretch"
                style={styles.posterBackSheet}
              />
            </Animated.View>

            {/* Real next token poster underneath: rises, straightens, and promotes smoothly */}
            {nextToken ? (
              <Animated.View
                pointerEvents="none"
                style={[styles.posterUnderlay, nextPosterStyle]}
              >
                <BlitzWantedPoster
                  token={nextToken}
                  index={(deckIndex + 1) % tokens.length}
                  total={tokens.length}
                  formatUsd={formatUsdCompact}
                  formatPct={formatSignedPct}
                  truncateAddr={truncateAddress}
                  showPin={false}
                  dimmed
                  practiceMode={practiceBlitzEnabled}
                  seekerMultiplier={seekerMultiplier}
                  rugHunterEligible={nextRugHunterEligible}
                  durationSeconds={blitzDuration}
                  compact={!roomy}
                />
              </Animated.View>
            ) : null}

            <SwipeCard
              ref={swipeCardRef}
              onSwipe={(dir) => void handleSwipeDecision(dir)}
              onLaunch={handleCardLaunch}
              dragProgress={deckProgress}
              disabled={deckLocked}
              resetKey={cardResetKey}
              instantResetKey={instantResetKey}
              style={styles.posterSlot}
            >
              <BlitzWantedPoster
                token={currentToken}
                index={deckIndex % tokens.length}
                total={tokens.length}
                formatUsd={formatUsdCompact}
                formatPct={formatSignedPct}
                truncateAddr={truncateAddress}
                practiceMode={practiceBlitzEnabled}
                seekerMultiplier={seekerMultiplier}
                rugHunterEligible={currentRugHunterEligible}
                durationSeconds={blitzDuration}
                compact={!roomy}
              />
            </SwipeCard>

            <WantedDeckFx
              width={deckWidth}
              wind={windFx}
              slamSeq={slamSeq}
              speedlinesSeq={speedlinesSeq}
            />

            {/* Messages sit over the foot of the deck so the controls below never move */}
            {showWagerProgressNotice ? (
              <View style={[styles.notice, styles.noticeFloating]}>
                <View style={styles.noticeHeaderRow}>
                  <Text style={[styles.noticeTitle, styles.noticeGrow]}>
                    {betPhase === 'confirming'
                      ? 'Confirming on Solana Devnet'
                      : registerAttempt > 1
                        ? `Retrying registration (${registerAttempt}/${registerMaxAttempts})`
                        : 'Verifying & locking price'}
                  </Text>
                  {wagerWaitSeconds > 0 ? (
                    <Text style={styles.noticeElapsed}>{wagerWaitSeconds}s</Text>
                  ) : null}
                </View>
                <Text style={styles.noticeText}>
                  {betStatusReason ??
                    (betPhase === 'confirming'
                      ? 'Waiting for Devnet confirmation. Handing off to the server shortly…'
                      : 'Checking your transfer on-chain and locking the live CoinGecko price…')}
                </Text>
                {canPauseWagerWait ? (
                  <View style={styles.noticeActions}>
                    <ChunkyButton
                      label="Hide & retry later"
                      tone="hull"
                      compact
                      onPress={pausePendingWager}
                      style={styles.noticeGrow}
                    />
                  </View>
                ) : null}
              </View>
            ) : pendingWager && !isPlacingBet ? (
              <View style={[styles.notice, styles.noticeFloating, styles.noticeWarn]}>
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
                  {solscanTxUrl(pendingWager.txSignature) ? (
                    <Pressable
                      onPressIn={playSmallButtonTap}
                      onPress={() => void openSolscanUrl(solscanTxUrl(pendingWager.txSignature))}
                      hitSlop={10}
                      accessibilityRole="link"
                      accessibilityLabel="View pending wager transaction on Solscan"
                    >
                      <Text style={styles.noticeLink}>Solscan ↗</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPressIn={playSmallButtonTap}
                    onPress={handleDiscardPendingWager}
                    hitSlop={10}
                    accessibilityRole="button"
                  >
                    <Text style={styles.noticeLink}>Give up</Text>
                  </Pressable>
                </View>
              </View>
            ) : showPurchaseBanner && pendingPurchase ? (
              <View style={[styles.notice, styles.noticeFloating, styles.noticeWarn]}>
                <Text style={styles.noticeTitle}>Ticket purchase not in your stack yet</Text>
                <Text style={styles.noticeText}>
                  {pendingPurchase.tickets} ticket{pendingPurchase.tickets === 1 ? '' : 's'}
                  {pendingPurchase.txSignature
                    ? ` (tx ${truncateMiddle(pendingPurchase.txSignature, 6, 6)})`
                    : ''}
                  . {pendingPurchase.lastError ?? 'Still being checked on Solana.'}
                </Text>
                <View style={styles.noticeActions}>
                  <ChunkyButton
                    label="Retry now"
                    compact
                    busy={ticketPhase !== 'idle'}
                    onPress={() => void handleRetryPurchase()}
                    style={styles.noticeGrow}
                  />
                  {solscanTxUrl(pendingPurchase.txSignature) ? (
                    <Pressable
                      onPressIn={playSmallButtonTap}
                      onPress={() => void openSolscanUrl(solscanTxUrl(pendingPurchase.txSignature))}
                      hitSlop={10}
                      accessibilityRole="link"
                      accessibilityLabel="View ticket purchase transaction on Solscan"
                    >
                      <Text style={styles.noticeLink}>Solscan ↗</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPressIn={playSmallButtonTap}
                    onPress={() => setHiddenPurchaseAt(pendingPurchase.createdAt)}
                    hitSlop={10}
                    accessibilityRole="button"
                  >
                    <Text style={styles.noticeLink}>Hide</Text>
                  </Pressable>
                </View>
              </View>
            ) : actionBanner ? (
              <View style={[styles.notice, styles.noticeFloating, styles.noticeWarn]}>
                <View style={styles.noticeHeaderRow}>
                  <Text style={[styles.noticeText, styles.noticeGrow]}>{actionBanner}</Text>
                  <Pressable
                    onPressIn={playSmallButtonTap}
                    onPress={() => {
                      setActionBanner(null);
                      setShowFaucetCta(false);
                    }}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel="Dismiss message"
                  >
                    <Text style={styles.noticeDismiss}>✕</Text>
                  </Pressable>
                </View>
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
                {IS_DEV_BUILD && !practiceBlitzEnabled ? (
                  <ChunkyButton
                    label="Try Practice mode (0 SOL)"
                    compact
                    onPress={() => void handleEnablePracticeMode()}
                  />
                ) : null}
              </View>
            ) : null}
          </View>

          <View style={[styles.utilityRow, narrowUtility && styles.utilityRowNarrow]}>
            <ChunkyButton
              tone="hull"
              compact
              onPress={skipToNextCard}
              disabled={deckLocked}
              label="SKIP"
              style={styles.utilitySlot}
              faceStyle={[styles.utilityBtnFace, narrowUtility && styles.utilityBtnFaceNarrow]}
              labelStyle={[styles.utilityBtnLabel, narrowUtility && styles.utilityBtnLabelNarrow]}
              accessibilityLabel="Skip to the next token. You can also shake the phone."
              // The chevrons dart forward each time a card is skipped
              icon={<Sprite name="iconSkip" width={utilityIconSize} playKey={skipPulse} />}
            />
            <View style={styles.durationPicker} accessibilityRole="radiogroup">
              {BLITZ_DURATION_OPTIONS.map((secs) => {
                const selected = blitzDuration === secs;
                return (
                  <Pressable
                    key={secs}
                    disabled={deckLocked}
                    onPress={() => {
                      if (selected) return;
                      playArcadeSfx('tick', {
                        pitchRatio: secs === 5 ? 1.2 : secs === 15 ? 1.05 : 0.92,
                      });
                      void Haptics.selectionAsync().catch(() => {});
                      setBlitzDuration(secs);
                    }}
                    style={[
                      styles.durationChip,
                      narrowUtility && styles.durationChipNarrow,
                      selected && styles.durationChipActive,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${secs} second Blitz round`}
                  >
                    <Text
                      style={[
                        styles.durationChipText,
                        narrowUtility && styles.durationChipTextNarrow,
                        selected && styles.durationChipTextActive,
                      ]}
                    >
                      {secs}s
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.utilitySlot}>
              <ChunkyButton
                tone={xRayUnlocked && xRayOpen ? 'gold' : 'hull'}
                compact
                onPress={handleOpenSpyglassXRay}
                label="X-RAY"
                faceStyle={[styles.utilityBtnFace, narrowUtility && styles.utilityBtnFaceNarrow]}
                labelStyle={[styles.utilityBtnLabel, narrowUtility && styles.utilityBtnLabelNarrow]}
                accessibilityLabel={
                  xRayUnlocked
                    ? 'Open Spyglass X-ray security scan'
                    : 'Spyglass X-ray security scan (connect wallet)'
                }
                // The lens keeps scanning while X-Ray is ready
                icon={
                  <Sprite
                    name="iconXray"
                    width={utilityIconSize}
                    playing={xRayUnlocked}
                  />
                }
              />
              <View
                pointerEvents="none"
                style={[styles.xRayStatusDot, { backgroundColor: xRayStatusColor }]}
              />
            </View>
          </View>

          <View style={styles.actionDock}>
            <DuelBar
              compact
              onPump={() => handleButtonDecision('PUMP')}
              onDump={() => handleButtonDecision('DUMP')}
              disabled={deckLocked}
              busyLabel={betButtonSuffix}
              note={
                practiceBlitzEnabled
                  ? `+${100 * seekerMultiplier} pts`
                  : stakeLabel(true)
              }
              dumpNote={
                currentRugHunterEligible
                  ? practiceBlitzEnabled
                    ? `+${Math.round(100 * seekerMultiplier * 1.5)} pts`
                    : `${stakeLabel(true)} · +50%`
                  : undefined
              }
            />
          </View>
        </View>
      ) : (
        <View style={styles.emptyStage}>
          {isLoadingFeed ? (
            <>
              <Sprite name="helmSpin" width={72} />
              <Text style={styles.emptyTitle}>Scanning the pools</Text>
              <Text style={styles.emptyText}>Pulling live Solana trending pools…</Text>
            </>
          ) : (
            <>
              <Sprite name="sceneTie" width={210} loopFps={6} />
              <Text style={styles.emptyTitle}>
                {feedError ? 'Lost the signal' : 'No pools in range'}
              </Text>
              {feedError ? <Text style={styles.emptyText}>{feedError}</Text> : null}
              <ChunkyButton
                icon={<RefreshIcon size={30} />}
                accessibilityLabel="Try loading pools again"
                onPress={reloadFeed}
                style={styles.centeredIconCta}
              />
            </>
          )}
        </View>
      )}

      <CoinGeckoAttribution style={styles.attributionCompact} />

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
          <View
            style={[
              styles.sheet,
              {
                maxHeight: Math.round(windowHeight * 0.85),
                paddingBottom: Math.max(insets.bottom + 14, 22),
              },
            ]}
          >
            <View style={styles.sheetGrip} />
            <View style={styles.sheetHeader}>
              <Sprite name="spyglassScan" width={30} />
              <Text style={styles.sheetTitle}>Spyglass X-ray</Text>
              <View style={styles.noticeGrow} />
              <Pressable
                onPressIn={playSmallButtonTap}
                onPress={() => setXRayOpen(false)}
                hitSlop={12}
                style={styles.sheetCloseBtn}
                accessibilityRole="button"
                accessibilityLabel="Close Spyglass X-ray"
              >
                <CloseIcon size={16} />
              </Pressable>
            </View>
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.sheetBodyScroll}
            >

            {!xRayUnlocked ? (
              <>
                <Text style={styles.sheetLead}>Connect your wallet</Text>
                <Text style={styles.sheetBody}>
                  Sign in with your Solana wallet to unlock unlimited Spyglass X-ray scans —
                  inspect 5-minute buy/sell flow, top-holder concentration, pool liquidity, and
                  mint/freeze authority before you call PUMP or DUMP.
                </Text>
                {onNavigateToConnect ? (
                  <ChunkyButton
                    label="Connect wallet"
                    onPress={() => {
                      setXRayOpen(false);
                      onNavigateToConnect();
                    }}
                  />
                ) : null}
              </>
            ) : currentToken && xRayRisk && xRayFlow ? (
              <>
                <View style={styles.sheetTokenRow}>
                  <Text style={styles.sheetLead} numberOfLines={1}>
                    ${currentToken.symbol} · {currentToken.name}
                  </Text>
                  <View
                    style={[
                      styles.riskBadge,
                      xRayRisk.level === 'HIGH'
                        ? styles.riskBadgeHigh
                        : xRayRisk.level === 'MEDIUM'
                          ? styles.riskBadgeMed
                          : styles.riskBadgeLow,
                    ]}
                  >
                    <Text
                      style={[
                        styles.riskBadgeText,
                        {
                          color:
                            xRayRisk.level === 'HIGH'
                              ? pirateTheme.colors.krakenCrimson
                              : xRayRisk.level === 'MEDIUM'
                                ? pirateTheme.colors.treasureGold
                                : pirateTheme.colors.seaDevilEmerald,
                        },
                      ]}
                    >
                      {xRayRisk.label}
                    </Text>
                  </View>
                </View>

                {/* Visual 5m Buy vs Sell order-flow pressure meter */}
                <View style={styles.flowWrap}>
                  <View style={styles.flowLabels}>
                    <Text style={styles.flowBuyLabel}>
                      BUYS {currentToken.buys_5m} ({xRayFlow.buyPct}%)
                    </Text>
                    <Text style={styles.flowSellLabel}>
                      ({xRayFlow.sellPct}%) {currentToken.sells_5m} SELLS
                    </Text>
                  </View>
                  <View style={styles.flowTrack}>
                    <View style={[styles.flowBuyFill, { flex: Math.max(1, xRayFlow.buyPct) }]} />
                    <View style={[styles.flowSellFill, { flex: Math.max(1, xRayFlow.sellPct) }]} />
                  </View>
                </View>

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
                    label="Pool liquidity"
                    value={formatUsdCompact(currentToken.liquidity_usd)}
                  />
                  <LedgerRow
                    onDark
                    label="Mint authority"
                    value={currentToken.mint_authority_revoked ? 'Revoked ✓' : 'Active !'}
                    valueStyle={{
                      color: currentToken.mint_authority_revoked
                        ? pirateTheme.colors.seaDevilEmerald
                        : pirateTheme.colors.krakenCrimson,
                    }}
                  />
                  <LedgerRow
                    onDark
                    label="Freeze authority"
                    value={currentToken.freeze_authority_revoked ? 'Revoked ✓' : 'Active !'}
                    valueStyle={{
                      color: currentToken.freeze_authority_revoked
                        ? pirateTheme.colors.seaDevilEmerald
                        : pirateTheme.colors.krakenCrimson,
                    }}
                  />
                </View>
                <Text style={styles.sheetVerdict}>{xRayRisk.summary}</Text>
                <View style={styles.sheetMonoHead}>
                  <Text style={styles.sheetMonoLabel}>Mint</Text>
                  <Text style={styles.sheetCopyHint}>HOLD TO COPY</Text>
                </View>
                <Text style={styles.sheetMono} selectable numberOfLines={1} ellipsizeMode="middle">
                  {currentToken.token_address}
                </Text>
                <View style={styles.sheetMonoHead}>
                  <Text style={styles.sheetMonoLabel}>Pool</Text>
                </View>
                <Text style={styles.sheetMono} selectable numberOfLines={1} ellipsizeMode="middle">
                  {currentToken.pool_address}
                </Text>
              </>
            ) : null}

            <CoinGeckoAttribution variant="card" />
            </ScrollView>
          </View>
        </View>
      </Modal>

      <TicketSheet
        visible={ticketSheetOpen}
        onClose={() => setTicketSheetOpen(false)}
        tickets={tickets}
        solBalanceLamports={solBalanceLamports}
        phase={ticketPhase}
        notice={ticketNotice}
        error={ticketError}
        pendingPurchase={pendingPurchase}
        pendingRefund={pendingTicketRefund}
        onBuy={(quantity) => void handleBuyTickets(quantity)}
        onRetryPending={() => void handleRetryPurchase()}
        onRestore={() => void handleRestoreTickets()}
        onCashOut={handleCashOutTickets}
        onOpenFaucet={() => void openFaucet()}
        maxHeight={Math.round(windowHeight * 0.85)}
        bottomInset={insets.bottom}
      />

      {/* Settlement: the result scroll unrolls over the stage */}
      <Modal
        visible={settlementResult !== null}
        transparent
        animationType="fade"
        onRequestClose={handleCloseSettlement}
      >
        <View style={styles.resultBackdrop}>
          <ScrollView
            contentContainerStyle={styles.resultScrollWrap}
            showsVerticalScrollIndicator={false}
          >
            {settlementResult ? (
              <View ref={settlementShotRef} collapsable={false}>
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
                    width={resultSpriteWidth}
                    loopFps={6}
                  />

                  {settledMeta ? (
                    <View style={styles.resultMetaPill}>
                      <Text style={styles.resultMetaText}>
                        ${settledMeta.symbol} · CALLED {settledMeta.direction}
                      </Text>
                    </View>
                  ) : null}

                  {settlementResult.status === 'WON' && settlementResult.rug_hunter_bonus ? (
                    <View style={styles.rugHunterWinPill}>
                      <Text style={styles.rugHunterWinText}>★ RUG HUNTER BONUS (+50% PTS)</Text>
                    </View>
                  ) : null}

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
                    {settlementIsPractice
                      ? settlementResult.status === 'WON'
                        ? 'Practice win · 0 SOL'
                        : settlementResult.status === 'TIE'
                          ? 'Practice tie · 0 SOL'
                          : 'Practice loss · 0 SOL'
                      : settlementAmountLabel({
                          status: settlementResult.status,
                          stakeLamports: settlementResult.stake_lamports,
                          payoutLamports: settlementResult.payout_lamports,
                        })}
                  </Text>

                  <View style={styles.resultLedger}>
                    <LedgerRow label="Entry" value={formatChartPrice(settlementResult.entry_price)} />
                    <LedgerRow label="Exit" value={formatChartPrice(settlementResult.exit_price)} />
                    <LedgerRow
                      label="Move"
                      value={formatMovePct(settlementMovePct)}
                      valueStyle={{
                        color:
                          settlementMovePct > 0
                            ? EMERALD_INK
                            : settlementMovePct < 0
                              ? pirateTheme.colors.strawHatRed
                              : GOLD_INK,
                      }}
                    />
                    {!settlementIsPractice ? (
                      <>
                        {settlementResult.points_awarded > 0 ? (
                          <LedgerRow
                            label="Bounty"
                            value={`+${formatPoints(settlementResult.points_awarded)} pts`}
                            valueStyle={{ color: EMERALD_INK }}
                          />
                        ) : null}
                        <LedgerRow label="Streak" value={`${settlementResult.current_streak}`} />
                        {typeof settlementResult.tickets === 'number' ? (
                          <LedgerRow label="Tickets left" value={`${settlementResult.tickets}`} />
                        ) : null}
                      </>
                    ) : settlementResult.status === 'WON' ? (
                      <LedgerRow
                        label="Practice bounty"
                        value={`+${formatPoints(settlementResult.points_awarded)} pts (demo)`}
                        valueStyle={{ color: EMERALD_INK }}
                      />
                    ) : null}
                    {settlementProof && settledMeta ? (
                      <>
                        <LedgerRow label="Window" value={settlementProof.candleLabel} />
                        <ChartProof
                          variant="button"
                          withData
                          symbol={settledMeta.symbol}
                          link={settlementProof}
                          onPressIn={playSmallButtonTap}
                          style={styles.resultProof}
                        />
                      </>
                    ) : null}
                  </View>

                  {/* The headline already says what happened to the stake; this row is only for
                      SOL that is actually travelling to the wallet */}
                  {settlementIsPractice ||
                  (settlementResult.status === 'TIE' &&
                    isTicketStake(settlementResult.stake_lamports)) ? null : settlementResult.status !==
                    'LOST' ? (
                    <View style={styles.payoutRow}>
                      {settlementResult.payout_state === 'CONFIRMED' ? (
                        <Text style={[styles.payoutText, { color: EMERALD_INK }]}>
                          ✓ Payout confirmed on Devnet
                        </Text>
                      ) : (
                        <>
                          <Sprite name="coinSpin" width={20} />
                          <Text style={styles.payoutText}>Payout on its way to your wallet…</Text>
                        </>
                      )}
                    </View>
                  ) : null}
                  {settlementResult.payout_tx_sig ? (
                    solscanTxUrl(settlementResult.payout_tx_sig) ? (
                      <Pressable
                        onPressIn={playSmallButtonTap}
                        onPress={() =>
                          void openSolscanUrl(solscanTxUrl(settlementResult.payout_tx_sig))
                        }
                        hitSlop={8}
                        style={({ pressed }) => [
                          styles.payoutSigBtn,
                          pressed && styles.payoutSigPressed,
                        ]}
                        accessibilityRole="link"
                        accessibilityLabel="View vault payout transaction on Solscan"
                      >
                        <Text style={styles.payoutSigLink}>
                          Vault tx {truncateMiddle(settlementResult.payout_tx_sig, 8, 8)} · Solscan ↗
                        </Text>
                      </Pressable>
                    ) : (
                      <Text style={styles.payoutSig} selectable>
                        Vault tx {truncateMiddle(settlementResult.payout_tx_sig, 10, 10)}
                      </Text>
                    )
                  ) : null}

                  <View style={styles.resultActions}>
                    <ChunkyButton
                      tone="hull"
                      icon={shareLabel ? <CheckIcon size={32} /> : <ShareIcon size={34} />}
                      accessibilityLabel={shareLabel ?? 'Share Wanted Poster'}
                      onPress={() => void handleShareSettlement()}
                      style={styles.resultActionBtn}
                    />
                    <ChunkyButton
                      tone={settlementResult.status === 'WON' ? 'emerald' : 'gold'}
                      icon={<NextArrowIcon size={38} />}
                      accessibilityLabel="Next token"
                      onPress={handleCloseSettlement}
                      style={styles.resultActionBtn}
                    />
                  </View>
                </ScrollCard>
              </View>
            ) : null}
          </ScrollView>
        </View>
      </Modal>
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
  soundBtn: {
    minWidth: 38,
    minHeight: 36,
    paddingHorizontal: 9,
  },
  stage: {
    flex: 1,
  },
  liveStage: {
    flex: 1,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  multiplierPill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.seekerHakiViolet,
  },
  multiplier: {
    ...type.label,
    color: colors.ivory,
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.7,
  },
  practiceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.seaDevilEmerald,
    backgroundColor: 'rgba(0, 229, 160, 0.14)',
  },
  practiceDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.seaDevilEmerald,
  },
  practiceBadgeText: {
    ...type.label,
    color: colors.seaDevilEmerald,
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.8,
  },
  badgePressed: {
    opacity: 0.72,
    transform: [{ scale: 0.96 }],
  },
  practiceControls: {
    alignItems: 'center',
    marginTop: 8,
  },
  practiceSettleBtn: {
    width: 64,
    height: 44,
    paddingHorizontal: 0,
  },
  xRayStatusDot: {
    position: 'absolute',
    top: -3,
    right: -2,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: colors.ink,
  },
  attributionCompact: {
    paddingVertical: 2,
  },
  centeredIconCta: {
    minWidth: 140,
    alignSelf: 'center',
  },

  // ---- deck
  deck: {
    flex: 1,
    alignSelf: 'center',
    marginTop: 6,
    marginBottom: 6,
  },
  posterBackSheet: {
    width: '100%',
    height: '100%',
  },
  posterUnderlay: {
    ...StyleSheet.absoluteFill,
  },
  posterSlot: {
    flex: 1,
  },

  // ---- controls
  utilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    paddingHorizontal: 16,
    marginBottom: 6,
  },
  utilityRowNarrow: {
    gap: 6,
  },
  utilitySlot: {
    flex: 1,
    minWidth: 0,
  },
  utilityBtnFace: {
    minHeight: 40,
    paddingHorizontal: 10,
    gap: 6,
    borderWidth: 2.5,
    borderRadius: 13,
  },
  utilityBtnFaceNarrow: {
    minHeight: 38,
    paddingHorizontal: 7,
    gap: 4,
  },
  utilityBtnLabel: {
    fontSize: 15,
    lineHeight: 18,
    letterSpacing: 1,
  },
  utilityBtnLabelNarrow: {
    fontSize: 13.5,
    lineHeight: 16,
    letterSpacing: 0.7,
  },
  durationPicker: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    borderRadius: 999,
    backgroundColor: colors.pirateHull,
    borderWidth: 2,
    borderColor: colors.ink,
    gap: 2,
    ...pirateTheme.celShadow(0, 2, colors.ink),
  },
  durationChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  durationChipNarrow: {
    paddingHorizontal: 6,
    paddingVertical: 3.5,
  },
  durationChipActive: {
    backgroundColor: colors.treasureGold,
    borderColor: colors.ink,
  },
  durationChipText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 11.5,
    lineHeight: 13.5,
    letterSpacing: 0.5,
    color: colors.slate,
  },
  durationChipTextNarrow: {
    fontSize: 11,
    lineHeight: 13,
    letterSpacing: 0.3,
  },
  durationChipTextActive: {
    color: colors.ink,
  },
  liveRugBanner: {
    marginHorizontal: 16,
    marginBottom: 6,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.treasureGold,
    backgroundColor: 'rgba(255, 184, 0, 0.14)',
    alignItems: 'center',
  },
  liveRugBannerText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    color: colors.treasureGold,
  },
  actionDock: {
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    paddingHorizontal: 16,
  },

  // ---- messages
  notice: {
    gap: 10,
    padding: 14,
    marginHorizontal: 16,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.ink,
    borderLeftWidth: 5,
    borderLeftColor: colors.logPoseCyan,
    backgroundColor: 'rgba(19, 39, 74, 0.96)',
  },
  noticeWarn: {
    borderLeftColor: colors.treasureGold,
  },
  noticeError: {
    borderLeftColor: colors.krakenCrimson,
  },
  noticeFloating: {
    position: 'absolute',
    left: -6,
    right: -6,
    bottom: 0,
    marginHorizontal: 0,
  },
  noticeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  noticeDismiss: {
    fontFamily: fonts.hudBold,
    fontSize: 16,
    lineHeight: 20,
    color: colors.slate,
    paddingHorizontal: 2,
  },
  noticeTitle: {
    ...type.label,
    fontFamily: fonts.hudBold,
    color: colors.treasureGold,
  },
  noticeElapsed: {
    ...type.label,
    fontFamily: fonts.hudBold,
    color: colors.slate,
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
    paddingHorizontal: 18,
    marginTop: 6,
    marginBottom: 8,
    gap: 12,
  },
  callToken: {
    flex: 1,
  },
  callSymbol: {
    ...type.hero,
    fontSize: 30,
    lineHeight: 36,
    color: colors.ivory,
  },
  callName: {
    ...type.body,
    color: colors.slate,
  },
  callRight: {
    alignItems: 'flex-end',
    gap: 5,
  },
  callStamp: {
    paddingHorizontal: 12,
    paddingVertical: 2,
    borderWidth: 3,
    borderRadius: 8,
  },
  callStampPump: {
    borderColor: colors.seaDevilEmerald,
    backgroundColor: 'rgba(0, 229, 160, 0.12)',
    transform: [{ rotate: '-4deg' }],
  },
  callStampDump: {
    borderColor: colors.krakenCrimson,
    backgroundColor: 'rgba(255, 51, 88, 0.12)',
    transform: [{ rotate: '4deg' }],
  },
  callStampText: {
    fontFamily: fonts.display,
    fontSize: 20,
    lineHeight: 25,
    letterSpacing: 1,
  },
  standingPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1.5,
    backgroundColor: 'rgba(11, 26, 51, 0.88)',
  },
  standingText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 10.5,
    lineHeight: 13,
    letterSpacing: 0.8,
  },
  voyageWrap: {
    flex: 1,
    paddingHorizontal: 16,
  },
  liveConsole: {
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 6,
    borderRadius: 14,
    borderWidth: 2.5,
    borderColor: colors.ink,
    backgroundColor: 'rgba(19, 39, 74, 0.92)',
    overflow: 'hidden',
  },
  quoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
  },
  quoteCol: {
    flex: 1,
  },
  quoteDivider: {
    width: 1.5,
    height: 36,
    backgroundColor: 'rgba(163, 184, 217, 0.22)',
  },
  quoteRight: {
    alignItems: 'flex-end',
  },
  quoteLabel: {
    ...type.label,
    fontSize: 11.5,
    color: colors.slate,
  },
  quoteFigure: {
    ...type.figure,
    fontSize: 28,
    lineHeight: 32,
  },
  consoleFoot: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(163, 184, 217, 0.22)',
    backgroundColor: 'rgba(11, 26, 51, 0.55)',
  },
  stakeLine: {
    ...type.caption,
    color: colors.slate,
    textAlign: 'center',
  },
  settlingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginVertical: 8,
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
    gap: 14,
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
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    backgroundColor: colors.pirateHull,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 3,
    borderBottomWidth: 0,
    borderColor: colors.ink,
    paddingHorizontal: 22,
    paddingTop: 10,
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
  sheetBodyScroll: {
    gap: 10,
  },
  sheetCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(11, 26, 51, 0.7)',
    borderWidth: 1.5,
    borderColor: 'rgba(163, 184, 217, 0.25)',
  },
  sheetCloseGlyph: {
    fontFamily: fonts.hudBold,
    fontSize: 16,
    color: colors.ivory,
  },
  sheetTitle: {
    ...type.title,
    color: colors.ivory,
  },
  sheetTokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sheetLead: {
    ...type.bodyBold,
    fontSize: 17,
    color: colors.treasureGold,
    flex: 1,
  },
  riskBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1.5,
  },
  riskBadgeLow: {
    borderColor: colors.seaDevilEmerald,
    backgroundColor: 'rgba(0, 229, 160, 0.14)',
  },
  riskBadgeMed: {
    borderColor: colors.treasureGold,
    backgroundColor: 'rgba(255, 184, 0, 0.14)',
  },
  riskBadgeHigh: {
    borderColor: colors.krakenCrimson,
    backgroundColor: 'rgba(255, 51, 88, 0.16)',
  },
  riskBadgeText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
  },
  flowWrap: {
    gap: 5,
    padding: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(11, 26, 51, 0.6)',
    borderWidth: 1,
    borderColor: 'rgba(163, 184, 217, 0.18)',
  },
  flowLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  flowBuyLabel: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 11,
    color: colors.seaDevilEmerald,
  },
  flowSellLabel: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 11,
    color: colors.krakenCrimson,
  },
  flowTrack: {
    height: 8,
    borderRadius: 999,
    overflow: 'hidden',
    flexDirection: 'row',
    borderWidth: 1.5,
    borderColor: colors.ink,
  },
  flowBuyFill: {
    backgroundColor: colors.seaDevilEmerald,
  },
  flowSellFill: {
    backgroundColor: colors.krakenCrimson,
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
    fontSize: 14,
    color: colors.slate,
  },
  sheetMonoHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  sheetMonoLabel: {
    ...type.label,
    color: colors.slate,
  },
  sheetCopyHint: {
    ...type.label,
    fontSize: 10,
    color: colors.treasureGold,
    opacity: 0.85,
  },
  sheetMono: {
    ...type.mono,
    fontSize: 13,
    color: colors.ivory,
  },

  // ---- result scroll
  resultBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 10, 22, 0.86)',
  },
  resultScrollWrap: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
  },
  result: {
    alignItems: 'center',
    gap: 4,
  },
  resultMetaPill: {
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: 'rgba(36, 23, 14, 0.4)',
    backgroundColor: 'rgba(36, 23, 14, 0.08)',
    marginTop: 2,
  },
  resultMetaText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    color: colors.sepiaInk,
  },
  rugHunterWinPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.strawHatRed,
    backgroundColor: 'rgba(217, 43, 43, 0.12)',
    marginTop: 2,
  },
  rugHunterWinText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    color: colors.strawHatRed,
  },
  resultActions: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginTop: 14,
  },
  resultActionBtn: {
    flex: 1,
  },
  resultHeadline: {
    ...type.title,
    fontSize: 26,
    lineHeight: 32,
    textAlign: 'center',
    marginTop: 2,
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
  resultProof: {
    marginTop: 3,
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
    textAlign: 'center',
  },
  payoutSig: {
    ...type.mono,
    fontSize: 12,
    color: colors.ink,
    opacity: 0.6,
  },
  payoutSigBtn: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: 'rgba(20, 17, 15, 0.28)',
    backgroundColor: 'rgba(20, 17, 15, 0.06)',
  },
  payoutSigPressed: {
    opacity: 0.65,
  },
  payoutSigLink: {
    ...type.mono,
    fontSize: 12,
    color: colors.ink,
    textDecorationLine: 'underline',
  },
});
