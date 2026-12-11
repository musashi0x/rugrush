import { describe, expect, it, vi } from 'vitest';
import { openChartProof } from '../src/components/ChartProof';
import {
  COINGECKO_ATTRIBUTION_TEXT,
  COINGECKO_URL,
  openCoinGeckoAttributionLink,
} from '../src/components/CoinGeckoAttribution';
import {
  buildCandlestickChartData,
  buildSparklineChartData,
  computeSafeCandleDomain,
  computeSafeYRange,
  getSparklineTrendColor,
} from '../src/components/charts/chartData';
import {
  SWIPE_THRESHOLD,
  resolveSwipeDirection,
} from '../src/components/SwipeCard';
import {
  DEFAULT_SHAKE_DEBOUNCE_MS,
  isShakeDetected,
} from '../src/hooks/useShakeToSkip';
import {
  appendUncreditedRound,
  computeArcadeRevealSummary,
} from '../src/screens/ArcadeScreen';
import {
  assessTokenRugRisk,
  computeBuySellRatio,
  evaluateBlitzCountdownTick,
  formatBetBusyLabel,
  formatSignedPct,
  formatUsdCompact,
  getLiveRoundStanding,
  getXRayAccessState,
  playBlitzSettlementSfx,
  settlePracticeBlitzRound,
} from '../src/screens/BlitzScreen';
import {
  formatWinRate,
  truncateLeaderboardWallet,
} from '../src/screens/LeaderboardScreen';
import {
  clearSeenBlitzTokens,
  markBlitzTokenSeen,
  orderBlitzFeedTokens,
  prepareBlitzDeck,
} from '../src/services/blitzSession';
import {
  formatBlitzWinShareText,
  formatCaptainShareText,
} from '../src/services/posterShare';
import { pirateTheme } from '../src/theme/pirateTheme';
import { SPRITES } from '../src/components/art/sprites';
import { computeExpectedPoints, getArcadeOverdrive } from '../src/utils/arcadeOverdrive';
import { formatPoints } from '../src/utils/format';
import {
  derivePirateAlias,
  getPirateRank,
  resolveCaptainIdentity,
} from '../src/utils/pirateIdentity';
import type { ArcadeCandle, BlitzToken } from '../src/types/api';

const linkingMock = vi.hoisted(() => ({
  openURL: vi.fn(async () => true),
}));

// Seeker Connect is a native module; these tests never reach a wallet.
vi.mock('@solana-mobile/seeker-connect-react-native', () => ({
  SeekerConnect: {},
  SeekerConnectError: class SeekerConnectError extends Error {},
}));

vi.mock('react-native', () => ({
  Dimensions: { get: () => ({ width: 390, height: 844 }) },
  Linking: linkingMock,
  StyleSheet: {
    create: <T,>(styles: T): T => styles,
    absoluteFill: {},
    absoluteFillObject: {},
  },
  Platform: { OS: 'android' },
  View: 'View',
  Text: 'Text',
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  FlatList: 'FlatList',
  Modal: 'Modal',
  ActivityIndicator: 'ActivityIndicator',
  RefreshControl: 'RefreshControl',
  Share: { share: vi.fn(), dismissedAction: 'dismissedAction' },
  Switch: 'Switch',
  TextInput: 'TextInput',
}));

vi.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Svg: 'Svg',
  Circle: 'Circle',
  Path: 'Path',
  G: 'G',
  Line: 'Line',
  Polygon: 'Polygon',
  Text: 'SvgText',
}));

vi.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: {
    View: 'AnimatedView',
    Text: 'AnimatedText',
    Image: 'AnimatedImage',
    createAnimatedComponent: (c: unknown) => c,
  },
  Easing: {
    linear: (v: number) => v,
    out: (fn: unknown) => fn,
    in: (fn: unknown) => fn,
    inOut: (fn: unknown) => fn,
    quad: (v: number) => v,
    cubic: (v: number) => v,
  },
  Extrapolation: { CLAMP: 'clamp' },
  cancelAnimation: () => {},
  interpolate: (v: number) => v,
  runOnJS: (fn: unknown) => fn,
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => false,
  useSharedValue: (init: unknown) => ({ value: init, get: () => init, set: () => {} }),
  withSequence: (...vals: unknown[]) => vals[vals.length - 1],
  withSpring: (v: unknown) => v,
  withTiming: (v: unknown) => v,
}));

vi.mock('react-native-gesture-handler', () => ({
  Gesture: {
    Pan: () => ({
      enabled: () => ({
        activeOffsetX: () => ({
          failOffsetY: () => ({
            onUpdate: () => ({
              onEnd: () => ({}),
            }),
          }),
        }),
      }),
    }),
  },
  GestureDetector: 'GestureDetector',
  GestureHandlerRootView: 'GestureHandlerRootView',
}));

vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'SafeAreaView',
  SafeAreaProvider: 'SafeAreaProvider',
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

vi.mock('expo-sensors', () => ({
  Accelerometer: {
    isAvailableAsync: vi.fn(async () => false),
    setUpdateInterval: vi.fn(),
    addListener: vi.fn(() => ({ remove: vi.fn() })),
  },
}));

vi.mock('expo-audio', () => ({
  createAudioPlayer: vi.fn(() => {
    let rate = 1;
    const player = {
      play: vi.fn(),
      pause: vi.fn(),
      seekTo: vi.fn(async () => undefined),
      setPlaybackRate: vi.fn((nextRate: number) => {
        rate = nextRate;
      }),
      remove: vi.fn(),
      volume: 1,
      shouldCorrectPitch: false,
    };
    Object.defineProperty(player, 'playbackRate', {
      get: () => rate,
      enumerable: true,
    });
    return player;
  }),
  setAudioModeAsync: vi.fn(async () => undefined),
}));

vi.mock('expo-haptics', () => ({
  impactAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  selectionAsync: vi.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: {
    Success: 'success',
    Warning: 'warning',
    Error: 'error',
  },
}));

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}));

vi.mock('expo-notifications', () => ({
  getPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  requestPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  getExpoPushTokenAsync: vi.fn(async () => ({ data: '' })),
}));

vi.mock('@solana-mobile/mobile-wallet-adapter-protocol-web3js', () => ({
  transact: vi.fn(),
}));

describe('pirateTheme design tokens', () => {
  it('defines canonical anime pirate color palette', () => {
    expect(pirateTheme.colors.abyssalSea).toBe('#0B1A33');
    expect(pirateTheme.colors.pirateHull).toBe('#13274A');
    expect(pirateTheme.colors.parchment).toBe('#F4E2B8');
    expect(pirateTheme.colors.ink).toBe('#14110F');
    expect(pirateTheme.colors.strawHatRed).toBe('#D92B2B');
    expect(pirateTheme.colors.treasureGold).toBe('#FFB800');
    expect(pirateTheme.colors.seaDevilEmerald).toBe('#00E5A0');
    expect(pirateTheme.colors.krakenCrimson).toBe('#FF3358');
    expect(pirateTheme.colors.seekerHakiViolet).toBe('#9945FF');
    expect(pirateTheme.colors.ivory).toBe('#FFF9EC');
    expect(pirateTheme.colors.slate).toBe('#A3B8D9');
    expect(pirateTheme.colors.sepiaInk).toBe('#24170E');
    expect(pirateTheme.colors.sepiaMuted).toBe('#5C4329');
  });

  it('registers One Piece wanted-poster transition sprites with valid sheet geometry', () => {
    for (const key of ['fxWindGust', 'fxPosterSlam', 'fxSpeedlinesBurst'] as const) {
      const sheet = SPRITES[key];
      expect(sheet.frames).toBeGreaterThanOrEqual(8);
      expect(sheet.fps).toBeGreaterThanOrEqual(18);
      expect(sheet.loop).toBe(false);
      expect(sheet.columns * sheet.frameWidth).toBeLessThanOrEqual(2048);
      expect(sheet.rows * sheet.frameHeight).toBeLessThanOrEqual(2048);
    }
  });
});

describe('CoinGeckoAttribution', () => {
  it('exposes mandatory attribution text, URL, and outbound opener', async () => {
    expect(COINGECKO_ATTRIBUTION_TEXT).toBe('Market data powered by CoinGecko');
    expect(COINGECKO_URL).toBe('https://www.coingecko.com');

    await openCoinGeckoAttributionLink();
    expect(linkingMock.openURL).toHaveBeenCalledWith('https://www.coingecko.com');
  });
});

describe('ChartProof', () => {
  it('hands the pool page to the browser and survives having none', async () => {
    const url = 'https://www.geckoterminal.com/solana/pools/HVNwzt7Pxfu76KHCMQPTLuTCLTm6WnQ1esLv4eizseSv';
    await openChartProof(url);
    expect(linkingMock.openURL).toHaveBeenCalledWith(url);

    await expect(
      openChartProof(url, () => Promise.reject(new Error('no browser'))),
    ).resolves.toBeUndefined();
  });
});

describe('LiveChart data guards & formatting', () => {
  it('guards empty and single-point sparkline datasets safely', () => {
    expect(buildSparklineChartData([])).toEqual([]);

    const entryOnly = buildSparklineChartData([], 0.0012);
    expect(entryOnly).toHaveLength(2);
    expect(entryOnly[0].value).toBe(0.0012);
    expect(entryOnly[1].value).toBe(0.0012);

    const single = buildSparklineChartData([{ timestamp: 1000, price: 2.5 }]);
    expect(single).toHaveLength(2);
    expect(single[1].timestamp).toBe(2000);

    const yRange = computeSafeYRange(single, 2.5);
    expect(yRange.max).toBeGreaterThan(yRange.min);
  });

  it('colors sparkline emerald or crimson relative to entry price and direction', () => {
    expect(getSparklineTrendColor(1.2, 1.0, 'PUMP')).toBe(
      pirateTheme.colors.seaDevilEmerald,
    );
    expect(getSparklineTrendColor(0.8, 1.0, 'PUMP')).toBe(
      pirateTheme.colors.krakenCrimson,
    );
    expect(getSparklineTrendColor(0.8, 1.0, 'DUMP')).toBe(
      pirateTheme.colors.seaDevilEmerald,
    );
    expect(getSparklineTrendColor(1.0, 1.0, 'PUMP')).toBe(
      pirateTheme.colors.treasureGold,
    );
  });

  it('maps 30 anonymized Arcade candles and computes safe domain', () => {
    const raw: ArcadeCandle[] = Array.from({ length: 30 }, (_, idx) => [
      idx * 60,
      1.0 + idx * 0.01,
      1.05 + idx * 0.01,
      0.95 + idx * 0.01,
      1.02 + idx * 0.01,
      5000,
    ]);

    const mapped = buildCandlestickChartData(raw);
    expect(mapped).toHaveLength(30);
    expect(mapped[0]).toEqual({
      timestamp: 0,
      open: 1,
      high: 1.05,
      low: 0.95,
      close: 1.02,
      volume: 5000,
    });

    const domain = computeSafeCandleDomain(mapped);
    expect(domain).toBeDefined();
    expect(domain![1]).toBeGreaterThan(domain![0]);
  });
});

describe('SwipeCard helpers', () => {
  it('resolves swipe PUMP / DUMP decisions cleanly across threshold', () => {
    expect(resolveSwipeDirection(SWIPE_THRESHOLD + 5, 0)).toBe('PUMP');
    expect(resolveSwipeDirection(-SWIPE_THRESHOLD - 5, 0)).toBe('DUMP');
    expect(resolveSwipeDirection(20, 0)).toBeNull();
  });
});

describe('useShakeToSkip threshold & debounce logic', () => {
  it('triggers on abrupt X/Y acceleration above threshold and enforces debounce cooldown', () => {
    const rest = { x: 0.05, y: 0.02 };
    const shake = { x: 1.5, y: 1.1 };

    // First shake succeeds
    expect(isShakeDetected(shake, rest, 0, 5000)).toBe(true);

    // Repeated sample within 1000ms debounce window is suppressed
    expect(
      isShakeDetected(
        shake,
        rest,
        5000,
        5000 + DEFAULT_SHAKE_DEBOUNCE_MS - 100,
      ),
    ).toBe(false);

    // Sample after cooldown passes triggers again
    expect(
      isShakeDetected(
        shake,
        rest,
        5000,
        5000 + DEFAULT_SHAKE_DEBOUNCE_MS + 50,
      ),
    ).toBe(true);

    // Gentle motion below both magnitude and delta thresholds does not trigger
    expect(isShakeDetected({ x: 0.25, y: 0.2 }, rest, 0, 8000)).toBe(false);
  });
});

describe('Arcade uncredited rounds, reveal delta, Blitz & Leaderboard helpers', () => {
  it('tracks only uncredited guest rounds without duplicates', () => {
    let ids: string[] = [];
    ids = appendUncreditedRound(ids, 'round-1', false);
    ids = appendUncreditedRound(ids, 'round-1', false);
    ids = appendUncreditedRound(ids, 'round-2', true);
    ids = appendUncreditedRound(ids, 'round-3', false);
    expect(ids).toEqual(['round-1', 'round-3']);
  });

  it('computes Arcade reveal % delta summary accurately', () => {
    const pumpSummary = computeArcadeRevealSummary(1.0, 1.125, 12.5);
    expect(pumpSummary.formattedPct).toBe('+12.50%');
    expect(pumpSummary.isPositiveMove).toBe(true);

    const dumpSummary = computeArcadeRevealSummary(2.0, 1.85);
    expect(dumpSummary.pctChange).toBe(-7.5);
    expect(dumpSummary.formattedPct).toBe('-7.50%');
    expect(dumpSummary.isPositiveMove).toBe(false);
  });

  it('formats Blitz metrics and truncates Leaderboard wallet addresses', () => {
    expect(formatUsdCompact(2_450_000)).toBe('$2.45M');
    expect(formatUsdCompact(84_200)).toBe('$84.2K');
    expect(formatSignedPct(18.4)).toBe('+18.40%');
    expect(
      truncateLeaderboardWallet('So11111111111111111111111111111111111111112'),
    ).toBe('So111...1112');
  });

  it('stops Blitz countdown timer at expiration and prevents background auto-settle loops after retry exhaustion', () => {
    // Final 5s heartbeat tick (once per second)
    const heartbeatTick = evaluateBlitzCountdownTick({
      expiresAtMs: 100_000,
      nowMs: 95_500,
      lastHeartbeatSecond: null,
      autoSettleTriggered: false,
      settleInFlight: false,
    });
    expect(heartbeatTick.remainingSeconds).toBe(5);
    expect(heartbeatTick.shouldTriggerHeartbeat).toBe(true);
    expect(heartbeatTick.shouldStopTimer).toBe(false);
    expect(heartbeatTick.shouldAutoSettle).toBe(false);

    // Same second suppresses duplicate heartbeat
    const sameSecondTick = evaluateBlitzCountdownTick({
      expiresAtMs: 100_000,
      nowMs: 95_200,
      lastHeartbeatSecond: 5,
      autoSettleTriggered: false,
      settleInFlight: false,
    });
    expect(sameSecondTick.shouldTriggerHeartbeat).toBe(false);

    // First tick at/after expiration stops timer and triggers auto-settle once
    const expiryTick = evaluateBlitzCountdownTick({
      expiresAtMs: 100_000,
      nowMs: 100_000,
      lastHeartbeatSecond: 1,
      autoSettleTriggered: false,
      settleInFlight: false,
    });
    expect(expiryTick.remainingSeconds).toBe(0);
    expect(expiryTick.shouldStopTimer).toBe(true);
    expect(expiryTick.shouldAutoSettle).toBe(true);

    // Even if settleInFlight resets to false on retry exhaustion, auto-settle must NOT loop
    const postExhaustionTick = evaluateBlitzCountdownTick({
      expiresAtMs: 100_000,
      nowMs: 108_000,
      lastHeartbeatSecond: 1,
      autoSettleTriggered: true,
      settleInFlight: false,
    });
    expect(postExhaustionTick.shouldStopTimer).toBe(true);
    expect(postExhaustionTick.shouldAutoSettle).toBe(false);
  });

  it('settles 0-SOL practice Blitz rounds cleanly for WON, LOST, and TIE without payout tx', () => {
    const win = settlePracticeBlitzRound({
      betId: 'practice-1',
      entryPrice: 1.0,
      exitPrice: 1.05,
      direction: 'PUMP',
      seekerMultiplier: 2,
    });
    expect(win.status).toBe('WON');
    expect(win.points_awarded).toBe(200);
    expect(win.payout_tx_sig).toBeNull();
    expect(win.payout_state).toBeNull();

    const loss = settlePracticeBlitzRound({
      betId: 'practice-2',
      entryPrice: 1.0,
      exitPrice: 1.05,
      direction: 'DUMP',
      seekerMultiplier: 1,
    });
    expect(loss.status).toBe('LOST');
    expect(loss.points_awarded).toBe(0);

    const tie = settlePracticeBlitzRound({
      betId: 'practice-3',
      entryPrice: 1.0,
      exitPrice: 1.0,
      direction: 'PUMP',
      seekerMultiplier: 1,
    });
    expect(tie.status).toBe('TIE');
    expect(tie.points_awarded).toBe(0);

    const rugHunterWin = settlePracticeBlitzRound({
      betId: 'practice-4',
      entryPrice: 1.0,
      exitPrice: 0.85,
      direction: 'DUMP',
      seekerMultiplier: 2,
      rugHunterBonus: true,
    });
    expect(rugHunterWin.status).toBe('WON');
    expect(rugHunterWin.rug_hunter_bonus).toBe(true);
    expect(rugHunterWin.points_awarded).toBe(300);
  });

  it('derives deterministic pirate identity, bounty ranks, and share card copy', () => {
    expect(getPirateRank(0).title).toBe('Cabin Boy');
    expect(getPirateRank(150).title).toBe('Rookie');
    expect(getPirateRank(600).title).toBe('Supernova');
    expect(getPirateRank(2000).title).toBe('Warlord');
    expect(getPirateRank(5000).title).toBe('Yonko');
    expect(getPirateRank(5000).nextTitle).toBeNull();

    const wallet = 'So11111111111111111111111111111111111111112';
    const aliasA = derivePirateAlias(wallet);
    const aliasB = derivePirateAlias(wallet);
    expect(aliasA).toBe(aliasB);
    expect(aliasA.split(' ')).toHaveLength(2);

    expect(resolveCaptainIdentity(wallet, null)).toEqual({
      displayName: aliasA,
      isCustom: false,
      isDomain: false,
    });
    expect(resolveCaptainIdentity(wallet, 'luffy.sol')).toEqual({
      displayName: 'luffy.sol',
      isCustom: true,
      isDomain: true,
    });

    // Without a captain name, the wallet's own .skr name (resolved by the server) comes before
    // the made-up alias; a name the player chose still comes first
    expect(resolveCaptainIdentity(wallet, null, 'nami.skr')).toEqual({
      displayName: 'nami.skr',
      isCustom: false,
      isDomain: true,
    });
    expect(resolveCaptainIdentity(wallet, '  ', '')).toEqual({
      displayName: aliasA,
      isCustom: false,
      isDomain: false,
    });
    expect(resolveCaptainIdentity(wallet, 'Luffy', 'nami.skr').displayName).toBe('Luffy');

    expect(
      formatCaptainShareText({
        displayName: 'luffy.sol',
        rankTitle: 'Yonko',
        totalPoints: 4200,
        bestStreak: 9,
        hasSeekerSgt: true,
      }),
    ).toContain('WANTED: luffy.sol (Yonko · Seeker 2x)');

    expect(
      formatBlitzWinShareText({
        symbol: 'BONK',
        direction: 'DUMP',
        movePctText: '-12.40%',
        pointsAwarded: 300,
        rugHunterBonus: true,
        isPractice: false,
      }),
    ).toContain('[RUG HUNTER +50% BONUS]');

    const win = {
      symbol: 'BONK',
      direction: 'PUMP' as const,
      movePctText: '+1.20%',
      pointsAwarded: 100,
      rugHunterBonus: false,
      isPractice: false,
    };
    // A ticket win unless the card says otherwise
    expect(formatBlitzWinShareText(win)).toContain('-> +0.00475 SOL ·');
    expect(formatBlitzWinShareText({ ...win, payoutLabel: '+0.095 SOL' })).toContain(
      '-> +0.095 SOL ·',
    );
    expect(formatBlitzWinShareText({ ...win, isPractice: true })).toContain('-> Practice Blitz ·');
  });

  it('assesses token rug risk, order flow ratio, live standing, win rate, and formatted points', () => {
    const baseToken: BlitzToken = {
      token_address: 'So11111111111111111111111111111111111111112',
      pool_address: 'Pool111111111111111111111111111111111111111',
      symbol: 'BONK',
      name: 'Bonk',
      image_url: null,
      price_usd: 0.000025,
      price_change_5m: 4.2,
      liquidity_usd: 150_000,
      buys_5m: 30,
      sells_5m: 10,
      top_10_holders_pct: 24,
      mint_authority_revoked: true,
      freeze_authority_revoked: true,
    };

    expect(assessTokenRugRisk(baseToken).level).toBe('LOW');
    expect(assessTokenRugRisk({ ...baseToken, top_10_holders_pct: 55 }).level).toBe('MEDIUM');
    expect(
      assessTokenRugRisk({
        ...baseToken,
        mint_authority_revoked: false,
        top_10_holders_pct: 62,
      }).level,
    ).toBe('HIGH');

    expect(computeBuySellRatio(30, 10)).toEqual({ buyPct: 75, sellPct: 25, total: 40 });
    expect(computeBuySellRatio(0, 0)).toEqual({ buyPct: 50, sellPct: 50, total: 0 });

    expect(getLiveRoundStanding(1.05, 1.0, 'PUMP').state).toBe('WINNING');
    expect(getLiveRoundStanding(0.95, 1.0, 'PUMP').state).toBe('LOSING');
    expect(getLiveRoundStanding(0.95, 1.0, 'DUMP').state).toBe('WINNING');
    expect(getLiveRoundStanding(1.0, 1.0, 'PUMP').state).toBe('EVEN');

    expect(formatWinRate(7, 3)).toBe('70% WR');
    expect(formatWinRate(0, 0)).toBeNull();

    expect(formatPoints(12450)).toBe('12,450');
    expect(formatPoints(0)).toBe('0');
  });

  it('unlocks Spyglass X-Ray for connected wallets and prompts guests to connect', () => {
    expect(getXRayAccessState({ isConnected: true })).toBe('ready');
    expect(getXRayAccessState({ isConnected: false })).toBe('connect_required');
  });

  it('computes Arcade Overdrive tiers, compressed timers, and Snap Call points', () => {
    expect(getArcadeOverdrive(0)).toMatchObject({ tier: 'NORMAL', multiplier: 1, guessSeconds: 10, isFever: false });
    expect(getArcadeOverdrive(1)).toMatchObject({ tier: 'WARM', multiplier: 1.25, guessSeconds: 9, isFever: false });
    expect(getArcadeOverdrive(2)).toMatchObject({ tier: 'HEATING_UP', multiplier: 1.5, guessSeconds: 8, isFever: false });
    expect(getArcadeOverdrive(3)).toMatchObject({ tier: 'FEVER', multiplier: 2, guessSeconds: 7, isFever: true });
    expect(getArcadeOverdrive(5)).toMatchObject({ tier: 'OVERDRIVE', multiplier: 3, guessSeconds: 6, isFever: true, isOverdrive: true });
    expect(getArcadeOverdrive(8)).toMatchObject({ tier: 'RUG_GOD', multiplier: 5, guessSeconds: 5, isFever: true, isOverdrive: true });

    expect(computeExpectedPoints({ streak: 0, hasSeekerSgt: false, snapActive: false })).toBe(50);
    expect(computeExpectedPoints({ streak: 0, hasSeekerSgt: false, snapActive: true })).toBe(63);
    expect(computeExpectedPoints({ streak: 3, hasSeekerSgt: true, snapActive: true })).toBe(250);
    expect(computeExpectedPoints({ streak: 8, hasSeekerSgt: false, snapActive: true })).toBe(313);
  });

  it('dedupes Blitz feed by highest liquidity and prioritizes unseen tokens across tab switches', () => {
    clearSeenBlitzTokens();
    const makeTok = (addr: string, symbol: string, pool: string, liq: number): BlitzToken => ({
      token_address: addr,
      pool_address: pool,
      symbol,
      name: symbol,
      image_url: null,
      price_usd: 1.0,
      price_change_5m: 5.0,
      liquidity_usd: liq,
      buys_5m: 20,
      sells_5m: 10,
      top_10_holders_pct: 20,
      mint_authority_revoked: true,
      freeze_authority_revoked: true,
    });

    const raw = [
      makeTok('MintA', 'AAA', 'PoolA1', 50_000),
      makeTok('MintB', 'BBB', 'PoolB1', 80_000),
      makeTok('MintA', 'AAA', 'PoolA2', 200_000), // duplicate with deeper liquidity
      makeTok('MintC', 'CCC', 'PoolC1', 60_000),
    ];

    // First load: deduped to 3 unique tokens, MintA stays at rank 0 with PoolA2
    const initial = prepareBlitzDeck(raw);
    expect(initial.map((t) => `${t.token_address}:${t.pool_address}`)).toEqual([
      'MintA:PoolA2',
      'MintB:PoolB1',
      'MintC:PoolC1',
    ]);

    // Player skips/plays MintA and MintB, then switches tabs and returns -> MintC + new MintD come first
    markBlitzTokenSeen('MintA');
    markBlitzTokenSeen('MintB');
    const refreshed = prepareBlitzDeck([
      ...raw,
      makeTok('MintD', 'DDD', 'PoolD1', 90_000),
    ]);
    expect(refreshed.map((t) => t.token_address)).toEqual([
      'MintC',
      'MintD',
      'MintA',
      'MintB',
    ]);

    // Once every token in the feed is seen, the session rolls over cleanly in trending order
    markBlitzTokenSeen('MintC');
    markBlitzTokenSeen('MintD');
    const rolled = orderBlitzFeedTokens([
      makeTok('MintA', 'AAA', 'PoolA2', 200_000),
      makeTok('MintB', 'BBB', 'PoolB1', 80_000),
    ]);
    expect(rolled.allSeen).toBe(true);
    expect(rolled.tokens.map((t) => t.token_address)).toEqual(['MintA', 'MintB']);

    const afterReset = prepareBlitzDeck([
      makeTok('MintA', 'AAA', 'PoolA2', 200_000),
      makeTok('MintB', 'BBB', 'PoolB1', 80_000),
    ]);
    expect(afterReset.map((t) => t.token_address)).toEqual(['MintA', 'MintB']);
    clearSeenBlitzTokens();
  });

  it('formats distinct busy labels for signing, confirming, verifying, and retrying', () => {
    expect(
      formatBetBusyLabel({
        isStartingPractice: true,
        betPhase: 'idle',
        registerAttempt: 0,
        registerMaxAttempts: 3,
      }),
    ).toBe('STARTING PRACTICE...');
    expect(
      formatBetBusyLabel({
        isStartingPractice: false,
        betPhase: 'signing',
        registerAttempt: 0,
        registerMaxAttempts: 3,
      }),
    ).toBe('SIGN IN WALLET...');
    expect(
      formatBetBusyLabel({
        isStartingPractice: false,
        betPhase: 'confirming',
        registerAttempt: 0,
        registerMaxAttempts: 3,
      }),
    ).toBe('CONFIRMING ON-CHAIN...');
    expect(
      formatBetBusyLabel({
        isStartingPractice: false,
        betPhase: 'registering',
        registerAttempt: 1,
        registerMaxAttempts: 3,
      }),
    ).toBe('VERIFYING & LOCKING...');
    expect(
      formatBetBusyLabel({
        isStartingPractice: false,
        betPhase: 'registering',
        registerAttempt: 2,
        registerMaxAttempts: 3,
      }),
    ).toBe('RETRYING (2/3)...');
    expect(
      formatBetBusyLabel({
        isStartingPractice: false,
        betPhase: 'idle',
        registerAttempt: 0,
        registerMaxAttempts: 3,
      }),
    ).toBeNull();
  });

  it('triggers distinct Blitz settlement SFX for win, rug-hunter bonus, tie, and loss', async () => {
    const sfxModule = await import('../src/services/arcadeSfx');
    const spy = vi.spyOn(sfxModule, 'playArcadeSfx');
    vi.useFakeTimers();

    try {
      playBlitzSettlementSfx({ status: 'WON', current_streak: 1, rug_hunter_bonus: false });
      expect(spy).toHaveBeenCalledWith('win', { pitchRatio: 1 });
      vi.advanceTimersByTime(150);
      expect(spy).not.toHaveBeenCalledWith('fever', expect.anything());

      spy.mockClear();
      playBlitzSettlementSfx({ status: 'WON', current_streak: 3, rug_hunter_bonus: true });
      expect(spy).toHaveBeenCalledWith('win', { pitchRatio: 1.12 });
      vi.advanceTimersByTime(120);
      expect(spy).toHaveBeenCalledWith('fever', { pitchRatio: 1.05 });

      spy.mockClear();
      playBlitzSettlementSfx({ status: 'TIE', current_streak: 0, rug_hunter_bonus: false });
      expect(spy).toHaveBeenCalledWith('slam', { pitchRatio: 0.85 });

      spy.mockClear();
      playBlitzSettlementSfx({ status: 'LOST', current_streak: 0, rug_hunter_bonus: false });
      expect(spy).toHaveBeenCalledWith('rug');
    } finally {
      vi.useRealTimers();
      spy.mockRestore();
    }
  });

  it('plays a Blitz result as its own tune, and keeps the short effects only as the fallback', async () => {
    const musicModule = await import('../src/services/music');
    const sfxModule = await import('../src/services/arcadeSfx');
    const stinger = vi.spyOn(musicModule, 'playResultStinger').mockReturnValue(true);
    const sfx = vi.spyOn(sfxModule, 'playArcadeSfx');

    try {
      playBlitzSettlementSfx({ status: 'WON', current_streak: 3, rug_hunter_bonus: true });
      expect(stinger).toHaveBeenLastCalledWith('victory', { streak: 3 });
      playBlitzSettlementSfx({ status: 'TIE', current_streak: 0, rug_hunter_bonus: false });
      expect(stinger).toHaveBeenLastCalledWith('draw', { streak: 0 });
      playBlitzSettlementSfx({ status: 'LOST', current_streak: 0, rug_hunter_bonus: false });
      expect(stinger).toHaveBeenLastCalledWith('defeat', { streak: 0 });
      expect(sfx).not.toHaveBeenCalled();

      // Sound it cannot play (web, or the mute choice not read yet): the short effect instead
      stinger.mockReturnValue(false);
      playBlitzSettlementSfx({ status: 'LOST', current_streak: 0, rug_hunter_bonus: false });
      expect(sfx).toHaveBeenCalledWith('rug');
    } finally {
      stinger.mockRestore();
      sfx.mockRestore();
    }
  });
});
