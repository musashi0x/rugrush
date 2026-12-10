import { describe, expect, it, vi } from 'vitest';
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
  evaluateBlitzCountdownTick,
  formatSignedPct,
  formatUsdCompact,
  settlePracticeBlitzRound,
} from '../src/screens/BlitzScreen';
import { truncateLeaderboardWallet } from '../src/screens/LeaderboardScreen';
import { pirateTheme } from '../src/theme/pirateTheme';
import { SPRITES } from '../src/components/art/sprites';
import type { ArcadeCandle } from '../src/types/api';

const linkingMock = vi.hoisted(() => ({
  openURL: vi.fn(async () => true),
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
  Switch: 'Switch',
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
    createAnimatedComponent: (c: unknown) => c,
  },
  Extrapolation: { CLAMP: 'clamp' },
  interpolate: (v: number) => v,
  runOnJS: (fn: unknown) => fn,
  useAnimatedStyle: () => ({}),
  useSharedValue: (init: unknown) => ({ value: init }),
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
  });
});
