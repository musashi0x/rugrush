import type { ArcadeCandle, ArcadeChartProof } from '../types/api';

/** Where a revealed Arcade chart can be checked against CoinGecko's own on-chain charts. */
export interface ChartProofLink {
  /**
   * The pool's chart on GeckoTerminal, CoinGecko's on-chain chart site, opened at the round's
   * timeframe. The site has no way to open at a given moment: the player goes to the candle time.
   */
  url: string;
  /**
   * The round's candles as GeckoTerminal's public API returns them, or null when the timeframe
   * is not one that API is asked for in minutes.
   */
  dataUrl: string | null;
  /**
   * What to look for there: the candle of an Arcade round (`15M · 10 Dec 14:30 UTC`) or the
   * seconds a Blitz call ran (`14:30:20 → 14:31:20 UTC`).
   */
  candleLabel: string;
}

/** What it takes to print real prices and times on a chart the server sent rebased. */
export interface RealChartScale {
  /** Multiply a price as drawn (first open = 100) by this to get the real price. */
  priceFactor: number;
  /** When the chart starts and ends, e.g. `10 Dec 07:00 → 14:30 UTC`. */
  rangeLabel: string;
}

const GECKOTERMINAL_POOL_URL = 'https://www.geckoterminal.com/solana/pools/';
// GeckoTerminal's own chart-first view: price chart on top, no adverts, times shown in UTC
const GECKOTERMINAL_CHART_VIEW =
  '?embed=1&info=0&swaps=0&light_chart=0&chart_type=price&resolution=';
const GECKOTERMINAL_API_POOL_URL = 'https://api.geckoterminal.com/api/v2/networks/solana/pools/';
/**
 * The round is 31 candles. One more is asked for because GeckoTerminal joins each candle's open
 * to the close before it, except on the first row of a response: with 32 rows, all 31 of the
 * round read exactly as they did when the chart was dealt.
 */
const RAW_CANDLE_ROWS = 32;

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TIMEFRAME = /^\d{1,2}[mhd]$/;
const MINUTE_TIMEFRAME = /^(\d{1,2})m$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const twoDigits = (value: number) => String(value).padStart(2, '0');

function utcMoment(unixSeconds: unknown): Date | null {
  const seconds = Number(unixSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const at = new Date(seconds * 1000);
  return Number.isNaN(at.getTime()) ? null : at;
}

const utcDay = (at: Date) => `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}`;
const utcClock = (at: Date) => `${twoDigits(at.getUTCHours())}:${twoDigits(at.getUTCMinutes())}`;

/** A proof that is safe to print and to build links from, or null. */
function readProof(proof: ArcadeChartProof | null | undefined) {
  if (!proof || typeof proof.pool_address !== 'string') return null;
  // The pool address goes into a URL, so only a plain Solana address is accepted
  if (!SOLANA_ADDRESS.test(proof.pool_address)) return null;
  const candleAt = utcMoment(proof.candle_time);
  if (!candleAt) return null;

  const timeframe =
    typeof proof.timeframe === 'string' && TIMEFRAME.test(proof.timeframe) ? proof.timeframe : null;
  const startAt = utcMoment(proof.window_start);

  return {
    pool: proof.pool_address,
    timeframe,
    candleAt,
    candleSeconds: Math.floor(candleAt.getTime() / 1000),
    startAt: startAt && startAt.getTime() < candleAt.getTime() ? startAt : null,
  };
}

/**
 * Turns the proof sent with a losing Arcade answer into links and a candle label. Returns null
 * when there is nothing to check (a simulated chart, an older server) or the proof is malformed.
 */
export function chartProofLink(proof: ArcadeChartProof | null | undefined): ChartProofLink | null {
  const read = readProof(proof);
  if (!read) return null;

  const when = `${utcDay(read.candleAt)} ${utcClock(read.candleAt)} UTC`;
  const pool = `${GECKOTERMINAL_POOL_URL}${read.pool}`;
  const minutes = read.timeframe ? MINUTE_TIMEFRAME.exec(read.timeframe)?.[1] : undefined;

  return {
    url: read.timeframe ? `${pool}${GECKOTERMINAL_CHART_VIEW}${read.timeframe}` : pool,
    dataUrl: minutes
      ? `${GECKOTERMINAL_API_POOL_URL}${read.pool}/ohlcv/minute?aggregate=${Number(minutes)}&before_timestamp=${read.candleSeconds}&limit=${RAW_CANDLE_ROWS}`
      : null,
    candleLabel: read.timeframe ? `${read.timeframe.toUpperCase()} · ${when}` : when,
  };
}

/**
 * The chart is dealt with its prices rebased, so the token cannot be recognised while the round
 * is on. Every price was multiplied by the same number, so once the real close of the last shown
 * candle is revealed the real price level of the whole chart follows from it.
 */
export function realChartScale(
  candles: ArcadeCandle[],
  entryClosePrice: number,
  proof: ArcadeChartProof | null | undefined,
): RealChartScale | null {
  const read = readProof(proof);
  if (!read) return null;

  const shownClose = Number(candles[candles.length - 1]?.[4]);
  const realClose = Number(entryClosePrice);
  if (!Number.isFinite(shownClose) || shownClose <= 0) return null;
  if (!Number.isFinite(realClose) || realClose <= 0) return null;

  const end = `${utcDay(read.candleAt)} ${utcClock(read.candleAt)} UTC`;
  let rangeLabel = end;
  if (read.startAt) {
    const sameDay = utcDay(read.startAt) === utcDay(read.candleAt);
    rangeLabel = sameDay
      ? `${utcDay(read.startAt)} ${utcClock(read.startAt)} → ${utcClock(read.candleAt)} UTC`
      : `${utcDay(read.startAt)} ${utcClock(read.startAt)} → ${end}`;
  }

  return { priceFactor: realClose / shownClose, rangeLabel };
}

const utcSeconds = (at: Date) => `${utcClock(at)}:${twoDigits(at.getUTCSeconds())}`;

/**
 * Links for a settled Blitz call. Blitz prices are the token's live price at two moments, not
 * candle closes, so there is no candle to match: the chart opens second by second, where a call
 * that has just settled sits at the live edge, and the label says which seconds to look at. The
 * public API only goes down to minute candles, so the raw link shows the minutes the call ran
 * through (and the one before, see RAW_CANDLE_ROWS): entry and exit lie inside their range.
 */
export function blitzProofLink(input: {
  poolAddress: string | null | undefined;
  /** Server time the call was placed, in ms. */
  startAtMs: number;
  /** Server time the call expired, in ms. */
  endAtMs: number;
}): ChartProofLink | null {
  const { poolAddress } = input;
  if (typeof poolAddress !== 'string' || !SOLANA_ADDRESS.test(poolAddress)) return null;

  const startSeconds = Math.floor(Number(input.startAtMs) / 1000);
  const endSeconds = Math.floor(Number(input.endAtMs) / 1000);
  const startAt = utcMoment(startSeconds);
  const endAt = utcMoment(endSeconds);
  if (!startAt || !endAt || endSeconds <= startSeconds) return null;

  const minutes = Math.floor(endSeconds / 60) - Math.floor(startSeconds / 60) + 1;

  return {
    url: `${GECKOTERMINAL_POOL_URL}${poolAddress}${GECKOTERMINAL_CHART_VIEW}1s`,
    dataUrl: `${GECKOTERMINAL_API_POOL_URL}${poolAddress}/ohlcv/minute?aggregate=1&before_timestamp=${endSeconds}&limit=${minutes + 1}`,
    candleLabel: `${utcSeconds(startAt)} → ${utcSeconds(endAt)} UTC`,
  };
}
