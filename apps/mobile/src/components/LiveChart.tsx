import React, { useMemo, useState } from 'react';
import {
  LayoutChangeEvent,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  CandlestickChart,
  LineChart,
  type TCandle,
  type TLineChartPoint,
} from 'react-native-wagmi-charts';
import { pirateTheme } from '../theme/pirateTheme';
import type { ArcadeCandle, Direction } from '../types/api';

export interface PriceSample {
  timestamp: number;
  price: number;
}

export interface LiveChartProps {
  mode: 'sparkline' | 'candlestick';
  samples?: PriceSample[];
  entryPrice?: number;
  direction?: Direction;
  candles?: ArcadeCandle[];
  timeframe?: '1m' | '15m';
  height?: number;
  style?: StyleProp<ViewStyle>;
}

export function buildSparklineChartData(
  samples: PriceSample[],
  entryPrice?: number,
): TLineChartPoint[] {
  const valid = samples
    .filter((s) => Number.isFinite(s.timestamp) && Number.isFinite(s.price))
    .map((s) => ({ timestamp: s.timestamp, value: s.price }));

  if (valid.length === 0) {
    if (typeof entryPrice === 'number' && Number.isFinite(entryPrice)) {
      const now = Date.now();
      return [
        { timestamp: now - 1000, value: entryPrice },
        { timestamp: now, value: entryPrice },
      ];
    }
    return [];
  }

  if (valid.length === 1) {
    const first = valid[0];
    return [first, { timestamp: first.timestamp + 1000, value: first.value }];
  }

  return valid;
}

export function computeSafeYRange(
  points: TLineChartPoint[],
  entryPrice?: number,
): { min: number; max: number } {
  const vals = points.map((p) => p.value);
  if (typeof entryPrice === 'number' && Number.isFinite(entryPrice)) {
    vals.push(entryPrice);
  }
  if (vals.length === 0) {
    return { min: 0, max: 1 };
  }

  let min = Math.min(...vals);
  let max = Math.max(...vals);

  if (max - min <= 1e-12) {
    const pad = Math.max(Math.abs(max) * 0.005, 1e-6);
    min -= pad;
    max += pad;
  } else {
    const spanPad = (max - min) * 0.08;
    min -= spanPad;
    max += spanPad;
  }

  return { min, max };
}

export function buildCandlestickChartData(candles: ArcadeCandle[]): TCandle[] {
  return candles
    .filter(
      (c) =>
        Array.isArray(c) &&
        c.length >= 5 &&
        Number.isFinite(c[0]) &&
        Number.isFinite(c[1]) &&
        Number.isFinite(c[2]) &&
        Number.isFinite(c[3]) &&
        Number.isFinite(c[4]),
    )
    .map(([timestamp, open, high, low, close]) => ({
      timestamp,
      open,
      high,
      low,
      close,
    }));
}

export function computeSafeCandleDomain(
  candles: TCandle[],
): [number, number] | undefined {
  if (candles.length === 0) return undefined;
  let min = Infinity;
  let max = -Infinity;
  for (const c of candles) {
    if (c.low < min) min = c.low;
    if (c.high > max) max = c.high;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return [0, 1];
  }
  if (max - min <= 1e-12) {
    const pad = Math.max(Math.abs(max) * 0.005, 1e-6);
    return [min - pad, max + pad];
  }
  const spanPad = (max - min) * 0.06;
  return [min - spanPad, max + spanPad];
}

export function getSparklineTrendColor(
  latestPrice: number | undefined,
  entryPrice: number | undefined,
  direction?: Direction,
): string {
  if (
    typeof latestPrice !== 'number' ||
    !Number.isFinite(latestPrice) ||
    typeof entryPrice !== 'number' ||
    !Number.isFinite(entryPrice)
  ) {
    return pirateTheme.colors.treasureGold;
  }

  if (latestPrice === entryPrice) {
    return pirateTheme.colors.treasureGold;
  }

  if (direction === 'DUMP') {
    return latestPrice < entryPrice
      ? pirateTheme.colors.seaDevilEmerald
      : pirateTheme.colors.krakenCrimson;
  }

  return latestPrice > entryPrice
    ? pirateTheme.colors.seaDevilEmerald
    : pirateTheme.colors.krakenCrimson;
}

export function formatChartPrice(price: number): string {
  if (!Number.isFinite(price)) return '$0.00';
  if (price >= 1) return `$${price.toFixed(4)}`;
  if (price >= 0.0001) return `$${price.toFixed(6)}`;
  return `$${price.toExponential(3)}`;
}

export function LiveChart({
  mode,
  samples = [],
  entryPrice,
  direction,
  candles = [],
  timeframe = '1m',
  height = 180,
  style,
}: LiveChartProps) {
  const [measuredWidth, setMeasuredWidth] = useState<number>(300);

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.floor(event.nativeEvent.layout.width);
    if (nextWidth > 40 && Math.abs(nextWidth - measuredWidth) > 2) {
      setMeasuredWidth(nextWidth);
    }
  };

  const sparklineData = useMemo(
    () => buildSparklineChartData(samples, entryPrice),
    [samples, entryPrice],
  );
  const sparklineYRange = useMemo(
    () => computeSafeYRange(sparklineData, entryPrice),
    [sparklineData, entryPrice],
  );
  const candleData = useMemo(
    () => buildCandlestickChartData(candles),
    [candles],
  );
  const candleDomain = useMemo(
    () => computeSafeCandleDomain(candleData),
    [candleData],
  );

  const latestPrice =
    sparklineData.length > 0
      ? sparklineData[sparklineData.length - 1].value
      : entryPrice;
  const strokeColor = getSparklineTrendColor(latestPrice, entryPrice, direction);
  const innerWidth = Math.max(180, measuredWidth - pirateTheme.spacing.md * 2);

  return (
    <View style={[styles.hullFrame, style]} onLayout={handleLayout}>
      <View style={styles.headerRow}>
        <Text style={styles.chartBadge}>
          {mode === 'sparkline'
            ? 'LIVE 3S RADAR'
            : `MYSTERY ${timeframe.toUpperCase()} CHART • 30 CANDLES`}
        </Text>
        {mode === 'sparkline' && typeof latestPrice === 'number' ? (
          <Text style={[styles.livePriceText, { color: strokeColor }]}>
            {formatChartPrice(latestPrice)}
          </Text>
        ) : mode === 'candlestick' && candleData.length > 0 ? (
          <Text style={styles.blindBadge}>IDENTITY SEALED</Text>
        ) : null}
      </View>

      {mode === 'sparkline' ? (
        sparklineData.length < 2 ? (
          <View style={[styles.emptyState, { height }]}>
            <Text style={styles.emptyTitle}>CHARTING THE CURRENTS...</Text>
            <Text style={styles.emptySubtitle}>
              Waiting for CoinGecko 3-second price ticks
            </Text>
          </View>
        ) : (
          <View style={[styles.chartViewport, { height }]}>
            <LineChart.Provider data={sparklineData} yRange={sparklineYRange}>
              <LineChart width={innerWidth} height={height + 32} yGutter={10}>
                <LineChart.Path color={strokeColor} width={3} showInactivePath={false}>
                  <LineChart.Gradient color={strokeColor} />
                  {typeof entryPrice === 'number' && Number.isFinite(entryPrice) ? (
                    <LineChart.HorizontalLine
                      at={{ value: entryPrice }}
                      color={pirateTheme.colors.treasureGold}
                    />
                  ) : null}
                </LineChart.Path>
              </LineChart>
            </LineChart.Provider>
          </View>
        )
      ) : candleData.length === 0 ? (
        <View style={[styles.emptyState, { height }]}>
          <Text style={styles.emptyTitle}>NO CANDLES IN LOGBOOK</Text>
          <Text style={styles.emptySubtitle}>
            Loading 30 historical SOL candles...
          </Text>
        </View>
      ) : (
        <View style={[styles.chartViewport, { height }]}>
          <CandlestickChart.Provider data={candleData} valueRangeY={candleDomain}>
            <CandlestickChart width={innerWidth} height={height}>
              <CandlestickChart.Candles
                positiveColor={pirateTheme.colors.seaDevilEmerald}
                negativeColor={pirateTheme.colors.krakenCrimson}
                margin={1.5}
                useAnimations={false}
              />
            </CandlestickChart>
          </CandlestickChart.Provider>
        </View>
      )}

      {mode === 'sparkline' &&
      typeof entryPrice === 'number' &&
      Number.isFinite(entryPrice) ? (
        <View style={styles.footerRow}>
          <Text style={styles.entryLabel}>
            ENTRY LOCK: {formatChartPrice(entryPrice)}
          </Text>
          <Text style={styles.samplesLabel}>{samples.length} TICKS</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  hullFrame: {
    ...pirateTheme.surfaces.hullCard,
    padding: pirateTheme.spacing.md,
    gap: pirateTheme.spacing.sm,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: pirateTheme.spacing.sm,
  },
  chartBadge: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.9,
    color: pirateTheme.colors.treasureGold,
  },
  livePriceText: {
    fontSize: 13,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  blindBadge: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.8,
    color: pirateTheme.colors.ivory,
    backgroundColor: pirateTheme.colors.seekerHakiViolet,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: pirateTheme.radii.pill,
    overflow: 'hidden',
  },
  chartViewport: {
    width: '100%',
    backgroundColor: pirateTheme.colors.abyssalSea,
    borderRadius: pirateTheme.radii.md,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyState: {
    width: '100%',
    backgroundColor: pirateTheme.colors.abyssalSea,
    borderRadius: pirateTheme.radii.md,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
    justifyContent: 'center',
    alignItems: 'center',
    padding: pirateTheme.spacing.md,
    gap: 4,
  },
  emptyTitle: {
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.8,
    color: pirateTheme.colors.treasureGold,
  },
  emptySubtitle: {
    fontSize: 11,
    fontWeight: '600',
    color: pirateTheme.colors.slate,
    textAlign: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  entryLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: pirateTheme.colors.treasureGold,
    fontVariant: ['tabular-nums'],
  },
  samplesLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: pirateTheme.colors.slate,
    fontVariant: ['tabular-nums'],
  },
});
