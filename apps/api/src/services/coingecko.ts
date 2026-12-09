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
export const TOKEN_INFO_TTL_SECONDS = 300;
export const PRICE_TTL_MS = 3_000;
export const SETTLEMENT_TIMEOUT_MS = 2_000;
export const OHLCV_TTL_SECONDS = 600;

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

export const SEED_POOLS: SeedPoolMeta[] = [
  {
    pool_address: '8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj',
    token_address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    symbol: 'BONK',
    name: 'Bonk',
    base_price: 0.0000245,
  },
  {
    pool_address: 'EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx',
    token_address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    symbol: 'WIF',
    name: 'dogwifhat',
    base_price: 2.15,
  },
  {
    pool_address: 'FRhB8L7Y9Qq41qZXYLtC2nw8An1RJfLLxRF2x9RWLLMo',
    token_address: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
    symbol: 'POPCAT',
    name: 'Popcat',
    base_price: 1.18,
  },
  {
    pool_address: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
    token_address: 'So11111111111111111111111111111111111111112',
    symbol: 'SOL',
    name: 'Wrapped SOL',
    base_price: 182.4,
  },
  {
    pool_address: 'C1MgLjobVLRYB9V3y2M1p8m9k4V5x2b7y4n6m9p2q3r4',
    token_address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    symbol: 'JUP',
    name: 'Jupiter',
    base_price: 0.94,
  },
];

function buildStaticCandles(seed: SeedPoolMeta, timeframe: ArcadeTimeframe): CandleTuple[] {
  const stepSeconds = timeframe === '15m' ? 900 : 60;
  const startTs = 1_700_000_000;
  const candles: CandleTuple[] = [];
  let price = seed.base_price;

  // Deterministic pseudo-random wave with realistic wicks and clear candle-31 move
  const pattern = [
    0.012, -0.008, 0.018, 0.006, -0.015, 0.022, -0.004, 0.011, -0.019, 0.009,
    0.015, -0.012, 0.007, 0.024, -0.011, -0.006, 0.016, 0.008, -0.014, 0.019,
    -0.009, 0.013, 0.005, -0.017, 0.021, -0.007, 0.014, -0.005, 0.009, 0.011,
    0.028, 0.012, -0.01, 0.007, 0.015, -0.009, 0.004, 0.012, -0.006, 0.01,
  ];

  for (let i = 0; i < 40; i++) {
    const delta = pattern[i % pattern.length];
    const open = Number(price.toPrecision(6));
    const close = Number((open * (1 + delta)).toPrecision(6));
    const high = Number((Math.max(open, close) * (1 + Math.abs(delta) * 0.45 + 0.002)).toPrecision(6));
    const low = Number((Math.min(open, close) * (1 - Math.abs(delta) * 0.45 - 0.002)).toPrecision(6));
    const volume = Number((12_500 + ((i * 3_719) % 45_000)).toFixed(2));
    candles.push([startTs + i * stepSeconds, open, high, low, close, volume]);
    price = close;
  }
  return candles;
}

async function fetchCoinGeckoJson<T>(
  env: Bindings,
  path: string,
  timeoutMs = 5_000
): Promise<T> {
  if (!env.COINGECKO_API_KEY) {
    throw new CoinGeckoError('COINGECKO_API_KEY is not configured', 503);
  }

  const controller = new AbortController();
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
  }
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

    const mintRevoked =
      typeof attrs?.mint_authority_revoked === 'boolean'
        ? attrs.mint_authority_revoked
        : attrs?.mint_authority === null || attrs?.mint_authority === 'revoked';

    const freezeRevoked =
      typeof attrs?.freeze_authority_revoked === 'boolean'
        ? attrs.freeze_authority_revoked
        : attrs?.freeze_authority === null || attrs?.freeze_authority === 'revoked';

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
    const json = await fetchCoinGeckoJson<Record<string, any>>(
      env,
      '/onchain/networks/solana/trending_pools?include=base_token',
      5_000
    );

    const pools: any[] = Array.isArray(json?.data) ? json.data.slice(0, 10) : [];
    const included: any[] = Array.isArray(json?.included) ? json.included : [];
    const includedById = new Map<string, any>();
    for (const item of included) {
      if (item?.id) {
        includedById.set(item.id, item);
      }
    }

    const tokens: BlitzToken[] = await Promise.all(
      pools.map(async (pool) => {
        const attrs = pool?.attributes ?? {};
        const baseTokenRelId: string | undefined = pool?.relationships?.base_token?.data?.id;
        const baseToken = baseTokenRelId ? includedById.get(baseTokenRelId) : undefined;
        const baseAttrs = baseToken?.attributes ?? {};

        const poolAddress = String(attrs.address ?? stripNetworkPrefix(pool?.id));
        const tokenAddress = String(
          baseAttrs.address ??
            attrs.base_token_address ??
            stripNetworkPrefix(baseTokenRelId) ??
            poolAddress
        );

        const rawName = String(attrs.name ?? baseAttrs.name ?? 'Unknown');
        const inferredSymbol = rawName.includes('/') ? rawName.split('/')[0].trim() : rawName;

        const symbol = String(baseAttrs.symbol ?? attrs.base_token_symbol ?? inferredSymbol);
        const name = String(baseAttrs.name ?? attrs.base_token_name ?? symbol);
        const imageUrl = (baseAttrs.image_url ?? attrs.image_url ?? null) as string | null;

        const priceUsd = Number(attrs.base_token_price_usd ?? attrs.price_usd ?? 0) || 0;
        const priceChange5m =
          Number(attrs.price_change_percentage?.m5 ?? attrs.price_change_5m ?? 0) || 0;
        const liquidityUsd =
          Number(attrs.reserve_in_usd ?? attrs.liquidity_usd ?? 0) || 0;
        const buys5m = Number(attrs.transactions?.m5?.buys ?? attrs.buys_5m ?? 0) || 0;
        const sells5m = Number(attrs.transactions?.m5?.sells ?? attrs.sells_5m ?? 0) || 0;

        const security = await getTokenSecurityInfo(env, tokenAddress);

        return {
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function getLivePrice(
  env: Bindings,
  tokenAddress: string,
  retryDelayMs = 1_000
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
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const json = await fetchCoinGeckoJson<Record<string, any>>(env, path, 3_000);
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
      if (err instanceof CoinGeckoError && err.status === 404) {
        throw err;
      }
      if (attempt === 0) {
        await sleep(retryDelayMs);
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

export async function getArcadeOhlcv(
  env: Bindings,
  preferredTimeframe?: ArcadeTimeframe
): Promise<OhlcvPayload> {
  const timeframe: ArcadeTimeframe =
    preferredTimeframe ?? (Math.random() < 0.5 ? '1m' : '15m');
  const startIndex = Math.floor(Math.random() * SEED_POOLS.length);
  const selectedPool = SEED_POOLS[startIndex];
  const cacheKey = `cg:ohlcv:solana:${selectedPool.pool_address}:${timeframe}`;

  // 1. Check KV for selected pool
  try {
    const cached = await env.CACHE.get(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached) as OhlcvPayload;
      if (Array.isArray(parsed.candles) && parsed.candles.length >= 31) {
        return parsed;
      }
    }
  } catch {
    // Ignore parse errors
  }

  // 2. Try CoinGecko upstream if configured
  if (env.COINGECKO_API_KEY) {
    const aggregateQuery = timeframe === '15m' ? '&aggregate=15' : '';
    const path = `/onchain/networks/solana/pools/${encodeURIComponent(
      selectedPool.pool_address
    )}/ohlcv/minute?limit=40${aggregateQuery}`;

    try {
      const json = await fetchCoinGeckoJson<Record<string, any>>(env, path, 4_000);
      const rawList =
        json?.data?.attributes?.ohlcv_list ?? json?.attributes?.ohlcv_list ?? json?.ohlcv_list;
      const candles = normalizeOhlcvList(rawList);

      if (candles.length >= 31) {
        const baseInfo = json?.meta?.base;
        const payload: OhlcvPayload = {
          timeframe,
          token_address: String(baseInfo?.address ?? selectedPool.token_address),
          token_symbol: String(baseInfo?.symbol ?? selectedPool.symbol),
          token_name: String(baseInfo?.name ?? selectedPool.name),
          candles: candles.slice(0, 40),
        };
        await env.CACHE.put(cacheKey, JSON.stringify(payload), {
          expirationTtl: OHLCV_TTL_SECONDS,
        });
        return payload;
      }
    } catch {
      // Fall through to alternate pre-cached seed pools
    }
  }

  // 3. Fallback to any alternate pre-cached seed pool in KV
  for (const pool of SEED_POOLS) {
    for (const tf of [timeframe, timeframe === '1m' ? '15m' : '1m'] as ArcadeTimeframe[]) {
      const altKey = `cg:ohlcv:solana:${pool.pool_address}:${tf}`;
      try {
        const rawAlt = await env.CACHE.get(altKey);
        if (rawAlt) {
          const parsedAlt = JSON.parse(rawAlt) as OhlcvPayload;
          if (Array.isArray(parsedAlt.candles) && parsedAlt.candles.length >= 31) {
            return parsedAlt;
          }
        }
      } catch {
        // Ignore parse error
      }
    }
  }

  // 4. Bundled static seed-pool fallback when KV is cold and CoinGecko is unconfigured/unavailable
  const fallbackPayload: OhlcvPayload = {
    timeframe,
    token_address: selectedPool.token_address,
    token_symbol: selectedPool.symbol,
    token_name: selectedPool.name,
    candles: buildStaticCandles(selectedPool, timeframe),
  };

  if (!env.COINGECKO_API_KEY) {
    await env.CACHE.put(cacheKey, JSON.stringify(fallbackPayload), {
      expirationTtl: OHLCV_TTL_SECONDS,
    });
  }

  return fallbackPayload;
}
