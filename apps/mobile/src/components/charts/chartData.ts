import { pirateTheme } from '../../theme/pirateTheme';
import type { ArcadeCandle, Direction } from '../../types/api';

/** Pure data shaping for the two hand-drawn charts (PriceVoyage, SealedCandles). */

export interface PriceSample {
  timestamp: number;
  price: number;
}

export interface PricePoint {
  timestamp: number;
  value: number;
}

export interface Candle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export function buildSparklineChartData(
  samples: PriceSample[],
  entryPrice?: number,
): PricePoint[] {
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
  points: PricePoint[],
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

export function buildCandlestickChartData(candles: ArcadeCandle[]): Candle[] {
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
    .map(([timestamp, open, high, low, close, volume]) => ({
      timestamp,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    }));
}

export function computeSafeCandleDomain(
  candles: Candle[],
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
