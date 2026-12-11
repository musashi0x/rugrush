import type {
  ArcadeTimeframe,
  Bindings,
  BlitzToken,
  CandleTuple,
  OhlcvPayload,
  PricePayload,
  TokenSecurityInfo,
  TrendingPoolsPayload,
} from '../types';

const COINGECKO_BASE_URL = 'https://pro-api.coingecko.com/api/v3';

export const TRENDING_TTL_MS = 30_000;
export const TRENDING_STALE_TTL_MS = 120_000;
export const TRENDING_MAX_TOKENS = 25;
/** How many trending tokens are checked against their main pool: the most one lookup takes. */
export const MAIN_POOL_LOOKUP_MAX = 30;
const MAIN_POOL_LOOKUP_TIMEOUT_MS = 3_000;
export const TRENDING_PAGES = [1, 2] as const;
export const TRENDING_DURATION = '1h';
export const TOKEN_INFO_TTL_SECONDS = 300;
export const PRICE_TTL_MS = 1_500;
export const SETTLEMENT_TIMEOUT_MS = 2_000;
export const OHLCV_TTL_SECONDS = 600;

/** Wrapped SOL and major Solana stablecoins excluded from Blitz meme/altcoin trending cards. */
export const EXCLUDED_BLITZ_TOKEN_ADDRESSES = new Set<string>([
  'So11111111111111111111111111111111111111112', // WSOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', // PYUSD
  'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA', // USDS
  'USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB', // USD1
  'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr', // EURC
  '7kbnvuGBxxj8AG9qp8Scn56muWGaRaFqxg1FsRp3PaFT', // UXD
  'USDH1SM1ojwWUga67PGrgFWUHibbjqMvuMaDkRJTgkX', // USDH
]);

export const EXCLUDED_BLITZ_SYMBOLS = new Set<string>([
  'SOL',
  'WSOL',
  'USDC',
  'USDT',
  'PYUSD',
  'USDS',
  'USD1',
  'DAI',
  'EURC',
  'FDUSD',
  'USDE',
  'USDG',
  'USDH',
  'UXD',
]);

export class CoinGeckoError extends Error {
  status: 502 | 503 | 404;

  constructor(message: string, status: 502 | 503 | 404 = 502) {
    super(message);
    this.name = 'CoinGeckoError';
    this.status = status;
  }
}

export interface SeedPoolMeta {
  pool_address: string;
  token_address: string;
  symbol: string;
  name: string;
  base_price: number;
}

// Pool addresses verified against CoinGecko on 2026-12-09 (each has the listed token as base).
// `base_price` only scales the simulated fallback chart.
export const SEED_POOLS: SeedPoolMeta[] = [
  {
    pool_address: '5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9',
    token_address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    symbol: 'BONK',
    name: 'Bonk',
    base_price: 0.0000019,
  },
  {
    pool_address: 'EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx',
    token_address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    symbol: 'WIF',
    name: 'dogwifhat',
    base_price: 0.116,
  },
  {
    pool_address: 'FRhB8L7Y9Qq41qZXYLtC2nw8An1RJfLLxRF2x9RwLLMo',
    token_address: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    symbol: 'POPCAT',
    name: 'Popcat',
    base_price: 0.025,
  },
  {
    pool_address: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
    token_address: 'So11111111111111111111111111111111111111112',
    symbol: 'SOL',
    name: 'Wrapped SOL',
    base_price: 61.8,
  },
  {
    pool_address: 'C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg',
    token_address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    symbol: 'JUP',
    name: 'Jupiter',
    base_price: 0.2,
  },
];

async function fetchCoinGeckoJson<T>(
  env: Bindings,
  path: string,
  timeoutMs = 5_000,
  signal?: AbortSignal
): Promise<T> {
  if (!env.COINGECKO_API_KEY) {
    throw new CoinGeckoError('COINGECKO_API_KEY is not configured', 503);
  }
  if (signal?.aborted) {
    throw new CoinGeckoError('CoinGecko request aborted', 502);
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${COINGECKO_BASE_URL}${path}`, {
      headers: {
        accept: 'application/json',
        'x-cg-pro-api-key': env.COINGECKO_API_KEY,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new CoinGeckoError(
        `CoinGecko upstream error (${response.status})`,
        response.status >= 500 ? 502 : 502
      );
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof CoinGeckoError) throw err;
    throw new CoinGeckoError(
      err instanceof Error ? err.message : 'CoinGecko request failed',
      502
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * CoinGecko reports `mint_authority` / `freeze_authority` as the strings "no" (nobody holds the
 * authority any more, i.e. it is revoked) or "yes" (someone still can mint / freeze). Older or
 * alternative shapes use null, "revoked", a boolean, or an explicit `*_revoked` flag.
 */
export function isAuthorityRevoked(explicitFlag: unknown, authority: unknown): boolean {
  if (typeof explicitFlag === 'boolean') return explicitFlag;
  if (authority === null) return true;
  if (typeof authority === 'boolean') return !authority;
  if (typeof authority === 'string') {
    const v = authority.trim().toLowerCase();
    return v === 'no' || v === 'revoked' || v === 'none' || v === 'null' || v === 'false';
  }
  return false;
}

interface CachedTokenSecurity extends TokenSecurityInfo {
  updated_at: number;
}

export async function getTokenSecurityInfo(
  env: Bindings,
  tokenAddress: string
): Promise<TokenSecurityInfo> {
  const key = `cg:token_info:solana:${tokenAddress}`;
  let staleCached: CachedTokenSecurity | null = null;

  try {
    const raw = await env.CACHE.get(key);
    if (raw) {
      const parsed = JSON.parse(raw) as CachedTokenSecurity;
      staleCached = parsed;
      if (Date.now() - parsed.updated_at < TOKEN_INFO_TTL_SECONDS * 1000) {
        return {
          top_10_holders_pct: parsed.top_10_holders_pct,
          mint_authority_revoked: parsed.mint_authority_revoked,
          freeze_authority_revoked: parsed.freeze_authority_revoked,
        };
      }
    }
  } catch {
    // Ignore malformed cache entries
  }

  try {
    const json = await fetchCoinGeckoJson<Record<string, any>>(
      env,
      `/onchain/networks/solana/tokens/${encodeURIComponent(tokenAddress)}/info`,
      4_000
    );
    const attrs = json?.data?.attributes ?? json?.attributes ?? json ?? {};
    const top10Raw =
      attrs?.holders?.distribution_percentage?.top_10 ??
      attrs?.top_10_holders_pct ??
      attrs?.top_10_holder_percentage ??
      staleCached?.top_10_holders_pct ??
      0;

    const mintRevoked = isAuthorityRevoked(attrs?.mint_authority_revoked, attrs?.mint_authority);
    const freezeRevoked = isAuthorityRevoked(
      attrs?.freeze_authority_revoked,
      attrs?.freeze_authority
    );

    const normalized: CachedTokenSecurity = {
      top_10_holders_pct: Number(top10Raw) || 0,
      mint_authority_revoked: Boolean(mintRevoked),
      freeze_authority_revoked: Boolean(freezeRevoked),
      updated_at: Date.now(),
    };

    await env.CACHE.put(key, JSON.stringify(normalized), {
      expirationTtl: TOKEN_INFO_TTL_SECONDS * 2,
    });

    return {
      top_10_holders_pct: normalized.top_10_holders_pct,
      mint_authority_revoked: normalized.mint_authority_revoked,
      freeze_authority_revoked: normalized.freeze_authority_revoked,
    };
  } catch {
    // Fallback defaults authorities to false, preserves last known holders
    return {
      top_10_holders_pct: staleCached?.top_10_holders_pct ?? 0,
      mint_authority_revoked: false,
      freeze_authority_revoked: false,
    };
  }
}

function stripNetworkPrefix(idOrAddress: string | undefined): string {
  if (!idOrAddress) return '';
  return idOrAddress.startsWith('solana_') ? idOrAddress.slice('solana_'.length) : idOrAddress;
}

type TrendingPoolCandidate = Omit<BlitzToken, keyof TokenSecurityInfo>;

function isExcludedBlitzToken(tokenAddress: string, symbol: string, priceUsd: number): boolean {
  if (!tokenAddress || !(Number.isFinite(priceUsd) && priceUsd > 0)) {
    return true;
  }
  if (EXCLUDED_BLITZ_TOKEN_ADDRESSES.has(tokenAddress)) {
    return true;
  }
  return EXCLUDED_BLITZ_SYMBOLS.has(symbol.trim().toUpperCase());
}

export function normalizeAndDedupeTrendingPools(
  pages: Array<Record<string, any>>,
  maxTokens = TRENDING_MAX_TOKENS
): TrendingPoolCandidate[] {
  const includedById = new Map<string, any>();
  const rawPools: any[] = [];

  for (const page of pages) {
    if (Array.isArray(page?.included)) {
      for (const item of page.included) {
        if (item?.id) {
          includedById.set(item.id, item);
        }
      }
    }
    if (Array.isArray(page?.data)) {
      rawPools.push(...page.data);
    }
  }

  const bestByToken = new Map<string, { rank: number; candidate: TrendingPoolCandidate }>();

  for (const pool of rawPools) {
    const attrs = pool?.attributes ?? {};
    const baseTokenRelId: string | undefined = pool?.relationships?.base_token?.data?.id;
    const baseToken = baseTokenRelId ? includedById.get(baseTokenRelId) : undefined;
    const baseAttrs = baseToken?.attributes ?? {};

    const poolAddress = String(attrs.address ?? stripNetworkPrefix(pool?.id)).trim();
    const tokenAddress = String(
      baseAttrs.address ??
        attrs.base_token_address ??
        stripNetworkPrefix(baseTokenRelId) ??
        poolAddress
    ).trim();

    const rawName = String(attrs.name ?? baseAttrs.name ?? 'Unknown');
    const inferredSymbol = rawName.includes('/') ? rawName.split('/')[0].trim() : rawName;

    const symbol = String(baseAttrs.symbol ?? attrs.base_token_symbol ?? inferredSymbol).trim();
    const name = String(baseAttrs.name ?? attrs.base_token_name ?? symbol).trim();
    const imageUrl = (baseAttrs.image_url ?? attrs.image_url ?? null) as string | null;

    const priceUsd = Number(attrs.base_token_price_usd ?? attrs.price_usd ?? 0) || 0;
    if (isExcludedBlitzToken(tokenAddress, symbol, priceUsd)) {
      continue;
    }

    const priceChange5m =
      Number(attrs.price_change_percentage?.m5 ?? attrs.price_change_5m ?? 0) || 0;
    const liquidityUsd =
      Number(attrs.reserve_in_usd ?? attrs.liquidity_usd ?? 0) || 0;
    const buys5m = Number(attrs.transactions?.m5?.buys ?? attrs.buys_5m ?? 0) || 0;
    const sells5m = Number(attrs.transactions?.m5?.sells ?? attrs.sells_5m ?? 0) || 0;

    const candidate: TrendingPoolCandidate = {
      token_address: tokenAddress,
      pool_address: poolAddress,
      symbol,
      name,
      image_url: imageUrl,
      price_usd: priceUsd,
      price_change_5m: priceChange5m,
      liquidity_usd: liquidityUsd,
      buys_5m: buys5m,
      sells_5m: sells5m,
    };

    const existing = bestByToken.get(tokenAddress);
    if (!existing) {
      bestByToken.set(tokenAddress, { rank: bestByToken.size, candidate });
    } else if (candidate.liquidity_usd > existing.candidate.liquidity_usd) {
      // Keep the token's highest trending rank while upgrading to its deepest-liquidity pool
      existing.candidate = {
        ...candidate,
        image_url: candidate.image_url ?? existing.candidate.image_url,
      };
    } else if (!existing.candidate.image_url && candidate.image_url) {
      existing.candidate.image_url = candidate.image_url;
    }
  }

  return [...bestByToken.values()]
    .sort((a, b) => a.rank - b.rank)
    .slice(0, maxTokens)
    .map((entry) => entry.candidate);
}

/**
 * Reads token address → main pool address out of a `/tokens/multi` response: the first of each
 * token's top pools. A token with no top pool listed is left out.
 */
export function extractMainPools(json: unknown): Map<string, string> {
  const mainPools = new Map<string, string>();
  const data = (json as Record<string, any> | null)?.data;
  if (!Array.isArray(data)) return mainPools;

  for (const token of data) {
    const tokenAddress = String(
      token?.attributes?.address ?? stripNetworkPrefix(token?.id) ?? ''
    ).trim();
    const topPools = token?.relationships?.top_pools?.data;
    const mainPool = Array.isArray(topPools) ? stripNetworkPrefix(topPools[0]?.id).trim() : '';
    if (tokenAddress && mainPool) mainPools.set(tokenAddress, mainPool);
  }
  return mainPools;
}

/**
 * A token's live and settlement price (`/simple/.../token_price`) is the last trade in its main
 * pool, the first of its top pools. A trending pool is not always that pool. When it is not, the
 * card, its chart and the Verify link show one pool while a call settles on another, whose price
 * may not have moved in minutes. Such tokens are left out of the list.
 *
 * One lookup covers the whole list. A token the lookup says nothing about, or a lookup that
 * fails, keeps the token: the list is worth more than the check.
 */
async function dropPoolsPricedElsewhere(
  env: Bindings,
  candidates: TrendingPoolCandidate[]
): Promise<TrendingPoolCandidate[]> {
  if (candidates.length === 0) return candidates;

  let mainPools: Map<string, string>;
  try {
    const addresses = candidates.map((c) => encodeURIComponent(c.token_address)).join(',');
    mainPools = extractMainPools(
      await fetchCoinGeckoJson<Record<string, any>>(
        env,
        `/onchain/networks/solana/tokens/multi/${addresses}?include=top_pools`,
        MAIN_POOL_LOOKUP_TIMEOUT_MS
      )
    );
  } catch {
    return candidates;
  }

  return candidates.filter((candidate) => {
    const mainPool = mainPools.get(candidate.token_address);
    return mainPool === undefined || mainPool === candidate.pool_address;
  });
}

export async function getTrendingPools(env: Bindings): Promise<TrendingPoolsPayload> {
  const freshKey = 'cg:trending_pools:solana';
  const staleKey = 'cg:trending_pools:solana:stale';

  try {
    const rawFresh = await env.CACHE.get(freshKey);
    if (rawFresh) {
      const parsed = JSON.parse(rawFresh) as TrendingPoolsPayload;
      if (Date.now() - parsed.updated_at < TRENDING_TTL_MS) {
        return parsed;
      }
    }
  } catch {
    // Ignore cache parse issues
  }

  try {
    const pageResults = await Promise.allSettled(
      TRENDING_PAGES.map((page) =>
        fetchCoinGeckoJson<Record<string, any>>(
          env,
          `/onchain/networks/solana/trending_pools?include=base_token&duration=${TRENDING_DURATION}&page=${page}`,
          5_000
        )
      )
    );

    const fulfilledPages: Array<Record<string, any>> = [];
    let firstRejection: unknown = null;
    for (const res of pageResults) {
      if (res.status === 'fulfilled') {
        fulfilledPages.push(res.value);
      } else if (firstRejection === null) {
        firstRejection = res.reason;
      }
    }

    if (fulfilledPages.length === 0) {
      throw firstRejection ?? new CoinGeckoError('Failed to fetch trending pools', 502);
    }

    const candidates = (
      await dropPoolsPricedElsewhere(
        env,
        normalizeAndDedupeTrendingPools(fulfilledPages, MAIN_POOL_LOOKUP_MAX)
      )
    ).slice(0, TRENDING_MAX_TOKENS);

    const tokens: BlitzToken[] = await Promise.all(
      candidates.map(async (candidate) => {
        const security = await getTokenSecurityInfo(env, candidate.token_address);
        return {
          ...candidate,
          top_10_holders_pct: security.top_10_holders_pct,
          mint_authority_revoked: security.mint_authority_revoked,
          freeze_authority_revoked: security.freeze_authority_revoked,
        };
      })
    );

    const payload: TrendingPoolsPayload = {
      updated_at: Date.now(),
      tokens,
    };

    const serialized = JSON.stringify(payload);
    await Promise.all([
      env.CACHE.put(freshKey, serialized, { expirationTtl: 60 }),
      env.CACHE.put(staleKey, serialized, { expirationTtl: 120 }),
    ]);

    return payload;
  } catch (err) {
    // Stale fallback up to 120s
    try {
      const rawStale = (await env.CACHE.get(staleKey)) ?? (await env.CACHE.get(freshKey));
      if (rawStale) {
        const parsedStale = JSON.parse(rawStale) as TrendingPoolsPayload;
        if (Date.now() - parsedStale.updated_at <= TRENDING_STALE_TTL_MS) {
          return parsedStale;
        }
      }
    } catch {
      // Ignore parse failure
    }

    if (err instanceof CoinGeckoError) throw err;
    throw new CoinGeckoError('Failed to fetch trending pools', 502);
  }
}

function extractTokenPrice(json: Record<string, any>, tokenAddress: string): number | null {
  const tokenPrices =
    json?.data?.attributes?.token_prices ??
    json?.attributes?.token_prices ??
    json?.token_prices;

  if (!tokenPrices || typeof tokenPrices !== 'object') {
    return null;
  }

  const rawPrice =
    tokenPrices[tokenAddress] ??
    tokenPrices[tokenAddress.toLowerCase()] ??
    Object.entries(tokenPrices).find(
      ([k]) => k.toLowerCase() === tokenAddress.toLowerCase()
    )?.[1];

  if (rawPrice === undefined || rawPrice === null) {
    return null;
  }

  const parsed = Number(rawPrice);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export const LIVE_PRICE_TIMEOUT_MS = 2_500;
export const LIVE_PRICE_RETRY_DELAY_MS = 350;

export async function getLivePrice(
  env: Bindings,
  tokenAddress: string,
  retryDelayMs = LIVE_PRICE_RETRY_DELAY_MS,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<PricePayload> {
  const key = `cg:price:solana:${tokenAddress}`;

  try {
    const raw = await env.CACHE.get(key);
    if (raw) {
      const parsed = JSON.parse(raw) as PricePayload;
      if (Date.now() - parsed.updated_at < PRICE_TTL_MS) {
        return parsed;
      }
    }
  } catch {
    // Ignore cache parse failure
  }

  const path = `/onchain/simple/networks/solana/token_price/${encodeURIComponent(tokenAddress)}`;
  const timeoutMs = options?.timeoutMs ?? LIVE_PRICE_TIMEOUT_MS;
  const signal = options?.signal;
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) {
      throw new CoinGeckoError('Live price lookup aborted', 502);
    }
    try {
      const json = await fetchCoinGeckoJson<Record<string, any>>(env, path, timeoutMs, signal);
      const priceUsd = extractTokenPrice(json, tokenAddress);
      if (priceUsd === null) {
        throw new CoinGeckoError(`Token price not found for ${tokenAddress}`, 404);
      }

      const payload: PricePayload = {
        token_address: tokenAddress,
        price_usd: priceUsd,
        updated_at: Date.now(),
      };
      await env.CACHE.put(key, JSON.stringify(payload), { expirationTtl: 60 });
      return payload;
    } catch (err) {
      lastError = err;
      if (signal?.aborted) throw err;
      if (err instanceof CoinGeckoError && err.status === 404) {
        throw err;
      }
      if (attempt === 0) {
        await sleep(retryDelayMs, signal);
      }
    }
  }

  if (lastError instanceof CoinGeckoError) throw lastError;
  throw new CoinGeckoError('Failed to fetch live token price', 502);
}

export async function getSettlementPrice(
  env: Bindings,
  tokenAddress: string
): Promise<{ price_usd: number; updated_at: number }> {
  // Strictly bypasses KV cache and enforces max 2s timeout
  const path = `/onchain/simple/networks/solana/token_price/${encodeURIComponent(tokenAddress)}`;
  const json = await fetchCoinGeckoJson<Record<string, any>>(
    env,
    path,
    SETTLEMENT_TIMEOUT_MS
  );
  const priceUsd = extractTokenPrice(json, tokenAddress);
  if (priceUsd === null) {
    throw new CoinGeckoError(`Live settlement price unavailable for ${tokenAddress}`, 502);
  }
  return {
    price_usd: priceUsd,
    updated_at: Date.now(),
  };
}

function normalizeOhlcvList(rawList: unknown): CandleTuple[] {
  if (!Array.isArray(rawList)) return [];
  const candles: CandleTuple[] = [];
  for (const row of rawList) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const tuple: CandleTuple = [
      Number(row[0]),
      Number(row[1]),
      Number(row[2]),
      Number(row[3]),
      Number(row[4]),
      Number(row[5]),
    ];
    if (tuple.every((v) => Number.isFinite(v))) {
      candles.push(tuple);
    }
  }
  // CoinGecko often returns newest first; sort chronologically ascending
  candles.sort((a, b) => a[0] - b[0]);
  return candles;
}

export const ARCADE_WINDOW = 31;
const ARCADE_SERIES_LIMIT = 1000;
/** At most this many pools are fetched from CoinGecko per round; the rest are served from KV only. */
const ARCADE_MAX_NETWORK_ATTEMPTS = 2;
const ARCADE_NETWORK_BUDGET_MS = 5_000;

export interface ArcadeRoundSource extends OhlcvPayload {
  /** Exactly ARCADE_WINDOW candles: 30 shown to the player + the hidden candle 31. */
  candles: CandleTuple[];
  /** The CoinGecko pool the candles were read from; null for a simulated chart. */
  pool_address: string | null;
  /** True when CoinGecko data was unavailable and the chart is a generated random walk. */
  synthetic: boolean;
}

interface ArcadePoolCandidate {
  pool_address: string;
  token_address: string;
  symbol: string;
  name: string;
}

function randomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % maxExclusive;
}

function randomUnit(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 0x1_0000_0000;
}

function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Seed pools plus whatever is in the trending cache right now (read-only: never calls upstream). */
async function listArcadePools(env: Bindings): Promise<ArcadePoolCandidate[]> {
  const pools = new Map<string, ArcadePoolCandidate>();
  for (const seed of SEED_POOLS) {
    pools.set(seed.pool_address, seed);
  }

  for (const key of ['cg:trending_pools:solana', 'cg:trending_pools:solana:stale']) {
    try {
      const raw = await env.CACHE.get(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as TrendingPoolsPayload;
      for (const t of parsed.tokens ?? []) {
        if (t.pool_address && t.token_address && !pools.has(t.pool_address)) {
          pools.set(t.pool_address, {
            pool_address: t.pool_address,
            token_address: t.token_address,
            symbol: t.symbol,
            name: t.name,
          });
        }
      }
      break;
    } catch {
      // Ignore malformed cache entries
    }
  }

  return [...pools.values()];
}

async function loadArcadeSeries(
  env: Bindings,
  pool: ArcadePoolCandidate,
  timeframe: ArcadeTimeframe,
  options?: { cacheOnly?: boolean; onNetworkAttempt?: () => void }
): Promise<OhlcvPayload | null> {
  const cacheKey = `cg:ohlcv:solana:${pool.pool_address}:${timeframe}`;

  try {
    const cached = await env.CACHE.get(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached) as OhlcvPayload;
      if (Array.isArray(parsed.candles) && parsed.candles.length >= ARCADE_WINDOW) {
        return parsed;
      }
    }
  } catch {
    // Ignore parse errors
  }

  if (!env.COINGECKO_API_KEY || options?.cacheOnly) return null;
  options?.onNetworkAttempt?.();

  const aggregateQuery = timeframe === '15m' ? '&aggregate=15' : '';
  const path = `/onchain/networks/solana/pools/${encodeURIComponent(
    pool.pool_address
  )}/ohlcv/minute?limit=${ARCADE_SERIES_LIMIT}${aggregateQuery}`;

  try {
    const json = await fetchCoinGeckoJson<Record<string, any>>(env, path, 4_000);
    const rawList =
      json?.data?.attributes?.ohlcv_list ?? json?.attributes?.ohlcv_list ?? json?.ohlcv_list;
    const candles = normalizeOhlcvList(rawList);
    if (candles.length < ARCADE_WINDOW) return null;

    const baseInfo = json?.meta?.base;
    const payload: OhlcvPayload = {
      timeframe,
      token_address: String(baseInfo?.address ?? pool.token_address),
      token_symbol: String(baseInfo?.symbol ?? pool.symbol),
      token_name: String(baseInfo?.name ?? pool.name),
      candles,
    };
    await env.CACHE.put(cacheKey, JSON.stringify(payload), {
      expirationTtl: OHLCV_TTL_SECONDS,
    });
    return payload;
  } catch {
    return null;
  }
}

/**
 * Picks one 31-candle window out of a series. Windows are aligned to multiples of 31 counted
 * from the newest candle, so they never overlap: the 30 candles shown in one round are never the
 * hidden candle of another. Windows whose candle 31 closes exactly at candle 30 (neither PUMP nor
 * DUMP is right) or that are almost flat are skipped.
 */
/**
 * Picks one 31-candle window out of a series. Windows are aligned to multiples of 31 counted
 * from the newest candle, so they never overlap: the 30 candles shown in one round are never the
 * hidden candle of another. Windows whose candle 31 closes exactly at candle 30 (neither PUMP nor
 * DUMP is right) or that are almost flat are skipped.
 *
 * Valid windows are weighted by Candle 31 drama (percentage move + move relative to the 30-candle
 * price range) so explosive breakouts and rug-pulls show up far more often than microscopic ticks,
 * while still keeping every non-flat window reachable and direction unpredictable.
 */
export function pickArcadeWindow(candles: CandleTuple[]): CandleTuple[] | null {
  const windowCount = Math.floor(candles.length / ARCADE_WINDOW);
  if (windowCount < 1) return null;

  const candidates: Array<{ window: CandleTuple[]; weight: number }> = [];
  for (let k = 0; k < windowCount; k++) {
    const end = candles.length - k * ARCADE_WINDOW;
    const window = candles.slice(end - ARCADE_WINDOW, end);
    const entryClose = window[ARCADE_WINDOW - 2][4];
    const nextClose = window[ARCADE_WINDOW - 1][4];
    if (!(entryClose > 0) || !(nextClose > 0) || entryClose === nextClose) continue;

    const visible = window.slice(0, ARCADE_WINDOW - 1);
    const distinctCloses = new Set(visible.map((c) => c[4])).size;
    if (distinctCloses < 8) continue;

    let minLow = Infinity;
    let maxHigh = -Infinity;
    for (const c of visible) {
      if (c[3] < minLow) minLow = c[3];
      if (c[2] > maxHigh) maxHigh = c[2];
    }
    const priceSpan = Math.max(maxHigh - minLow, entryClose * 0.001);
    const absMove = Math.abs(nextClose - entryClose);
    const absPct = (absMove / entryClose) * 100;
    const rangeRatio = absMove / priceSpan;

    // Spicy windows (>= 0.4% move or big relative breakout) receive up to ~13x selection weight.
    const dramaBoost = Math.min(12, absPct * 2.6 + rangeRatio * 10);
    const weight = 1 + dramaBoost;
    candidates.push({ window, weight });
  }

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0].window;

  const totalWeight = candidates.reduce((sum, c) => sum + c.weight, 0);
  let target = randomUnit() * totalWeight;
  for (const candidate of candidates) {
    target -= candidate.weight;
    if (target <= 0) return candidate.window;
  }
  return candidates[candidates.length - 1].window;
}

/** Fresh random walk for when CoinGecko is unconfigured or down. Never cached, never repeated. */
function buildSyntheticWindow(basePrice: number, timeframe: ArcadeTimeframe): CandleTuple[] {
  const stepSeconds = timeframe === '15m' ? 900 : 60;
  const candles: CandleTuple[] = [];
  let price = basePrice * (0.6 + randomUnit() * 0.8);
  const drift = (randomUnit() - 0.5) * 0.004;
  const volatility = 0.009 + randomUnit() * 0.018;

  for (let i = 0; i < ARCADE_WINDOW; i++) {
    const isFinalCandle = i === ARCADE_WINDOW - 1;
    let delta = drift + (randomUnit() + randomUnit() + randomUnit() - 1.5) * volatility;
    if (isFinalCandle) {
      // Ensure the hidden candle 31 delivers a punchy, unmistakable pump or rug-pull
      const sign = delta >= 0 ? 1 : -1;
      const magnitude = Math.max(Math.abs(delta) * 1.6, 0.012 + randomUnit() * 0.035);
      delta = sign * magnitude;
    } else if (Math.abs(delta) < 0.0005) {
      delta = delta < 0 ? -0.0005 : 0.0005;
    }
    const open = Number(price.toPrecision(6));
    let close = Number((open * (1 + delta)).toPrecision(6));
    if (close === open) close = Number((open * (delta < 0 ? 0.999 : 1.001)).toPrecision(6));
    const wick = Math.abs(delta) * (0.2 + randomUnit() * 0.6) + 0.001;
    const high = Number((Math.max(open, close) * (1 + wick)).toPrecision(6));
    const low = Number((Math.min(open, close) * (1 - wick)).toPrecision(6));
    const volume = Number((5_000 + randomUnit() * 60_000).toFixed(2));
    candles.push([i * stepSeconds, open, high, low, close, volume]);
    price = close;
  }
  return candles;
}

/**
 * Source for one Blind Chart round: a random pool (seed pools + current trending pools), a random
 * timeframe and a random non-overlapping 31-candle window of up to 1000 cached candles.
 */
export async function getArcadeOhlcv(
  env: Bindings,
  preferredTimeframe?: ArcadeTimeframe
): Promise<ArcadeRoundSource> {
  const timeframe: ArcadeTimeframe =
    preferredTimeframe ?? (randomInt(2) === 0 ? '1m' : '15m');

  // Every pool is tried from KV; only the first few may cost a CoinGecko call, so an outage
  // cannot stall a round for more than the budget before the simulated chart takes over.
  const startedAt = Date.now();
  let networkAttempts = 0;
  const pools = shuffled(await listArcadePools(env));
  for (const pool of pools) {
    const cacheOnly =
      networkAttempts >= ARCADE_MAX_NETWORK_ATTEMPTS ||
      Date.now() - startedAt > ARCADE_NETWORK_BUDGET_MS;
    const series = await loadArcadeSeries(env, pool, timeframe, {
      cacheOnly,
      onNetworkAttempt: () => {
        networkAttempts += 1;
      },
    });
    if (!series) continue;
    const window = pickArcadeWindow(series.candles);
    if (!window) continue;
    return {
      timeframe: series.timeframe,
      token_address: series.token_address,
      token_symbol: series.token_symbol,
      token_name: series.token_name,
      pool_address: pool.pool_address,
      candles: window,
      synthetic: false,
    };
  }

  const seed = SEED_POOLS[randomInt(SEED_POOLS.length)];
  return {
    timeframe,
    token_address: seed.token_address,
    token_symbol: seed.symbol,
    token_name: `${seed.name} (simulated chart)`,
    pool_address: null,
    candles: buildSyntheticWindow(seed.base_price, timeframe),
    synthetic: true,
  };
}
