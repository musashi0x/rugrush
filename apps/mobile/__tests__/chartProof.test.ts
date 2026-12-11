import { describe, expect, it } from 'vitest';
import { blitzProofLink, chartProofLink, realChartScale } from '../src/services/chartProof';
import type { ArcadeCandle } from '../src/types/api';

const POOL = 'HVNwzt7Pxfu76KHCMQPTLuTCLTm6WnQ1esLv4eizseSv';
// 2026-12-10 14:30:00 UTC
const CANDLE_TIME = Date.UTC(2026, 11, 10, 14, 30) / 1000;

describe('chartProofLink', () => {
  it('opens the pool chart on GeckoTerminal at the timeframe the round was played on', () => {
    const link = chartProofLink({ pool_address: POOL, timeframe: '15m', candle_time: CANDLE_TIME });
    expect(link?.url).toBe(
      `https://www.geckoterminal.com/solana/pools/${POOL}?embed=1&info=0&swaps=0&light_chart=0&chart_type=price&resolution=15m`,
    );

    const oneMinute = chartProofLink({
      pool_address: POOL,
      timeframe: '1m',
      candle_time: CANDLE_TIME,
    });
    expect(oneMinute?.url.endsWith('&resolution=1m')).toBe(true);
  });

  it('falls back to the plain pool page when the timeframe is not one it knows', () => {
    const link = chartProofLink({
      pool_address: POOL,
      timeframe: '1m&x=1',
      candle_time: CANDLE_TIME,
    });
    expect(link?.url).toBe(`https://www.geckoterminal.com/solana/pools/${POOL}`);
  });

  it('says which candle to look for, in UTC', () => {
    const link = chartProofLink({ pool_address: POOL, timeframe: '15m', candle_time: CANDLE_TIME });
    expect(link?.candleLabel).toBe('15M · 10 Dec 14:30 UTC');
  });

  it('pads the clock and the day stays in UTC whatever the phone is set to', () => {
    const link = chartProofLink({
      pool_address: POOL,
      timeframe: '1m',
      candle_time: Date.UTC(2027, 0, 1, 0, 5) / 1000,
    });
    expect(link?.candleLabel).toBe('1M · 1 Jan 00:05 UTC');
  });

  it('has nothing to show for a simulated chart or an older server', () => {
    expect(chartProofLink(null)).toBeNull();
    expect(chartProofLink(undefined)).toBeNull();
  });

  it('refuses anything that is not a Solana address, so the link cannot be bent elsewhere', () => {
    for (const pool of ['', 'abc', `${POOL}/../../evil`, `${POOL}?x=1`, 'O0Il'.repeat(10)]) {
      expect(
        chartProofLink({ pool_address: pool, timeframe: '1m', candle_time: CANDLE_TIME }),
      ).toBeNull();
    }
  });

  it('refuses a candle time that is not a real moment', () => {
    for (const time of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(chartProofLink({ pool_address: POOL, timeframe: '1m', candle_time: time })).toBeNull();
    }
  });

  it('leaves out a timeframe it does not recognise instead of printing it', () => {
    const link = chartProofLink({
      pool_address: POOL,
      timeframe: '<b>x</b>',
      candle_time: CANDLE_TIME,
    });
    expect(link?.candleLabel).toBe('10 Dec 14:30 UTC');
  });

  it('links to the raw candles on GeckoTerminal: the 31 of the round and the one before them', () => {
    const link = chartProofLink({ pool_address: POOL, timeframe: '15m', candle_time: CANDLE_TIME });
    expect(link?.dataUrl).toBe(
      `https://api.geckoterminal.com/api/v2/networks/solana/pools/${POOL}/ohlcv/minute?aggregate=15&before_timestamp=${CANDLE_TIME}&limit=32`,
    );

    const oneMinute = chartProofLink({
      pool_address: POOL,
      timeframe: '1m',
      candle_time: CANDLE_TIME,
    });
    expect(oneMinute?.dataUrl).toContain('/ohlcv/minute?aggregate=1&before_timestamp=');
  });

  it('has no raw-candle link for a timeframe that is not counted in minutes', () => {
    const link = chartProofLink({ pool_address: POOL, timeframe: '4h', candle_time: CANDLE_TIME });
    expect(link?.dataUrl).toBeNull();
  });
});

describe('realChartScale', () => {
  // Rebased the way the server sends them: first open 100, last close 150
  const candles = Array.from({ length: 30 }, (_, i): ArcadeCandle => {
    const close = i === 29 ? 150 : 101 + i;
    return [i * 60, 100 + i, 160, 90, close, 10];
  });
  const proof = {
    pool_address: POOL,
    timeframe: '15m',
    window_start: CANDLE_TIME - 30 * 900,
    candle_time: CANDLE_TIME,
  };

  it('turns the rebased prices back into real ones from the revealed entry price', () => {
    const scale = realChartScale(candles, 0.0015, proof);
    expect(scale?.priceFactor).toBeCloseTo(0.00001, 12);
    expect(100 * scale!.priceFactor).toBeCloseTo(0.001, 12);
  });

  it('says when the chart starts and ends', () => {
    expect(realChartScale(candles, 0.0015, proof)?.rangeLabel).toBe('10 Dec 07:00 → 14:30 UTC');
  });

  it('names both days when the chart runs over midnight', () => {
    const overnight = { ...proof, window_start: Date.UTC(2026, 11, 9, 23, 15) / 1000 };
    expect(realChartScale(candles, 0.0015, overnight)?.rangeLabel).toBe(
      '9 Dec 23:15 → 10 Dec 14:30 UTC',
    );
  });

  it('shows only the last candle when the server did not say where the chart starts', () => {
    const noStart = { ...proof, window_start: null };
    expect(realChartScale(candles, 0.0015, noStart)?.rangeLabel).toBe('10 Dec 14:30 UTC');
    const lateStart = { ...proof, window_start: CANDLE_TIME + 60 };
    expect(realChartScale(candles, 0.0015, lateStart)?.rangeLabel).toBe('10 Dec 14:30 UTC');
  });

  it('stays out of the way without a proof, candles or a usable price', () => {
    expect(realChartScale(candles, 0.0015, null)).toBeNull();
    expect(realChartScale(candles, 0.0015, undefined)).toBeNull();
    expect(realChartScale([], 0.0015, proof)).toBeNull();
    expect(realChartScale(candles, 0, proof)).toBeNull();
    expect(realChartScale(candles, Number.NaN, proof)).toBeNull();
    expect(realChartScale(candles, 0.0015, { ...proof, pool_address: 'nope' })).toBeNull();
  });
});

describe('blitzProofLink', () => {
  // A 60-second call from 14:30:20 to 14:31:20 UTC
  const START = Date.UTC(2026, 11, 10, 14, 30, 20);
  const END = START + 60_000;

  it('opens the pool chart second by second, where the call sits at the live edge', () => {
    const link = blitzProofLink({ poolAddress: POOL, startAtMs: START, endAtMs: END });
    expect(link?.url).toBe(
      `https://www.geckoterminal.com/solana/pools/${POOL}?embed=1&info=0&swaps=0&light_chart=0&chart_type=price&resolution=1s`,
    );
  });

  it('says when the call ran, to the second, in UTC', () => {
    const link = blitzProofLink({ poolAddress: POOL, startAtMs: START, endAtMs: END });
    expect(link?.candleLabel).toBe('14:30:20 → 14:31:20 UTC');
  });

  it('links to the minute candles the call ran through, and the one before them', () => {
    const link = blitzProofLink({ poolAddress: POOL, startAtMs: START, endAtMs: END });
    // 14:30 and 14:31, plus 14:29
    expect(link?.dataUrl).toBe(
      `https://api.geckoterminal.com/api/v2/networks/solana/pools/${POOL}/ohlcv/minute?aggregate=1&before_timestamp=${END / 1000}&limit=3`,
    );

    const short = blitzProofLink({ poolAddress: POOL, startAtMs: START, endAtMs: START + 3_000 });
    expect(short?.dataUrl?.endsWith('&limit=2')).toBe(true);
  });

  it('rounds a server time with milliseconds to whole seconds', () => {
    const link = blitzProofLink({ poolAddress: POOL, startAtMs: START + 400, endAtMs: END + 400 });
    expect(link?.candleLabel).toBe('14:30:20 → 14:31:20 UTC');
    expect(link?.dataUrl).toContain(`before_timestamp=${END / 1000}&`);
  });

  it('has nothing to offer without a real pool or a real window', () => {
    expect(blitzProofLink({ poolAddress: null, startAtMs: START, endAtMs: END })).toBeNull();
    expect(blitzProofLink({ poolAddress: 'nope?x=1', startAtMs: START, endAtMs: END })).toBeNull();
    expect(blitzProofLink({ poolAddress: POOL, startAtMs: END, endAtMs: START })).toBeNull();
    expect(blitzProofLink({ poolAddress: POOL, startAtMs: Number.NaN, endAtMs: END })).toBeNull();
    expect(blitzProofLink({ poolAddress: POOL, startAtMs: 0, endAtMs: END })).toBeNull();
  });
});
