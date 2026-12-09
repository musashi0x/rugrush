import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CoinGeckoError,
  SEED_POOLS,
  getArcadeOhlcv,
  getLivePrice,
  getSettlementPrice,
  getTokenSecurityInfo,
  getTrendingPools,
} from '../../src/services/coingecko';
import { createTestEnv } from '../helpers/testEnv';

describe('CoinGecko Service', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('normalizes trending pools up to 10 items and caches in KV for 30s', async () => {
    const { env, kv } = createTestEnv();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/trending_pools')) {
        return new Response(
          JSON.stringify({
            data: Array.from({ length: 12 }, (_, idx) => ({
              id: `solana_Pool${idx}`,
              attributes: {
                address: `PoolAddress${idx}`,
                name: `TOK${idx} / SOL`,
                base_token_price_usd: String(1.25 + idx),
                price_change_percentage: { m5: String(5.5 + idx) },
                reserve_in_usd: '125000',
                transactions: { m5: { buys: 42, sells: 18 } },
              },
              relationships: {
                base_token: { data: { id: `solana_Token${idx}` } },
              },
            })),
            included: Array.from({ length: 12 }, (_, idx) => ({
              id: `solana_Token${idx}`,
              attributes: {
                address: `TokenAddress${idx}`,
                symbol: `TOK${idx}`,
                name: `Token ${idx}`,
                image_url: `https://example.com/${idx}.png`,
              },
            })),
          }),
          { status: 200 }
        );
      }

      if (url.includes('/tokens/')) {
        return new Response(
          JSON.stringify({
            data: {
              attributes: {
                holders: { distribution_percentage: { top_10: 21.5 } },
                mint_authority_revoked: true,
                freeze_authority_revoked: true,
              },
            },
          }),
          { status: 200 }
        );
      }

      return new Response('not found', { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const first = await getTrendingPools(env);
    expect(first.tokens).toHaveLength(10);
    expect(first.tokens[0]).toEqual({
      token_address: 'TokenAddress0',
      pool_address: 'PoolAddress0',
      symbol: 'TOK0',
      name: 'Token 0',
      image_url: 'https://example.com/0.png',
      price_usd: 1.25,
      price_change_5m: 5.5,
      liquidity_usd: 125000,
      buys_5m: 42,
      sells_5m: 18,
      top_10_holders_pct: 21.5,
      mint_authority_revoked: true,
      freeze_authority_revoked: true,
    });

    const callsAfterFirst = fetchMock.mock.calls.length;
    const second = await getTrendingPools(env);
    expect(second.tokens).toHaveLength(10);
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
    expect(await kv.get('cg:trending_pools:solana')).not.toBeNull();
    expect(await kv.get('cg:trending_pools:solana:stale')).not.toBeNull();
  });

  it('serves stale trending pools (<120s) when fresh cache missed and CoinGecko errors', async () => {
    const { env, kv } = createTestEnv();
    const stalePayload = {
      updated_at: Date.now() - 45_000,
      tokens: [
        {
          token_address: 'TokenA',
          pool_address: 'PoolA',
          symbol: 'STALE',
          name: 'Stale Token',
          image_url: null,
          price_usd: 0.5,
          price_change_5m: 3.1,
          liquidity_usd: 50000,
          buys_5m: 10,
          sells_5m: 5,
          top_10_holders_pct: 15,
          mint_authority_revoked: true,
          freeze_authority_revoked: false,
        },
      ],
    };
    await kv.put('cg:trending_pools:solana:stale', JSON.stringify(stalePayload), {
      expirationTtl: 120,
    });

    globalThis.fetch = vi.fn(async () => new Response('upstream down', { status: 503 })) as typeof fetch;

    const result = await getTrendingPools(env);
    expect(result.tokens).toHaveLength(1);
    expect(result.tokens[0].symbol).toBe('STALE');
  });

  it('throws CoinGeckoError when upstream fails and stale cache is older than 120s', async () => {
    const { env, kv } = createTestEnv();
    await kv.put(
      'cg:trending_pools:solana:stale',
      JSON.stringify({ updated_at: Date.now() - 125_000, tokens: [] }),
      { expirationTtl: 120 }
    );
    globalThis.fetch = vi.fn(async () => new Response('down', { status: 500 })) as typeof fetch;

    await expect(getTrendingPools(env)).rejects.toBeInstanceOf(CoinGeckoError);
  });

  it('preserves last known top_10_holders_pct and defaults authorities to false on token info failure', async () => {
    const { env, kv } = createTestEnv();
    await kv.put(
      'cg:token_info:solana:TokenX',
      JSON.stringify({
        top_10_holders_pct: 37.8,
        mint_authority_revoked: true,
        freeze_authority_revoked: true,
        updated_at: Date.now() - 350_000, // expired >300s
      }),
      { expirationTtl: 600 }
    );

    globalThis.fetch = vi.fn(async () => new Response('error', { status: 500 })) as typeof fetch;

    const info = await getTokenSecurityInfo(env, 'TokenX');
    expect(info).toEqual({
      top_10_holders_pct: 37.8,
      mint_authority_revoked: false,
      freeze_authority_revoked: false,
    });
  });

  it('retries live price once on transient failure and caches for 3s', async () => {
    const { env } = createTestEnv();
    let attempts = 0;
    const fetchMock = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response('rate limit', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          data: { attributes: { token_prices: { TokenLive: '1.42' } } },
        }),
        { status: 200 }
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const live = await getLivePrice(env, 'TokenLive', 1);
    expect(live.price_usd).toBe(1.42);
    expect(attempts).toBe(2);

    // Second call hits 3s KV cache
    const cached = await getLivePrice(env, 'TokenLive', 1);
    expect(cached.price_usd).toBe(1.42);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('bypasses KV cache for settlement price lookup', async () => {
    const { env, kv } = createTestEnv();
    await kv.put(
      'cg:price:solana:TokenSettle',
      JSON.stringify({
        token_address: 'TokenSettle',
        price_usd: 1.0,
        updated_at: Date.now(),
      }),
      { expirationTtl: 60 }
    );

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: { attributes: { token_prices: { TokenSettle: '1.75' } } },
        }),
        { status: 200 }
      )
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const settled = await getSettlementPrice(env, 'TokenSettle');
    expect(settled.price_usd).toBe(1.75);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches 40 OHLCV candles with ?aggregate=15 for 15m and caches for 600s', async () => {
    const { env, kv } = createTestEnv();
    const ohlcvList = Array.from({ length: 40 }, (_, i) => [
      1_700_000_000 + i * 900,
      1 + i * 0.01,
      1.02 + i * 0.01,
      0.99 + i * 0.01,
      1.01 + i * 0.01,
      5000 + i,
    ]).reverse(); // CoinGecko newest-first order

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain('limit=40&aggregate=15');
      return new Response(
        JSON.stringify({ data: { attributes: { ohlcv_list: ohlcvList } } }),
        { status: 200 }
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await getArcadeOhlcv(env, '15m');
    expect(result.timeframe).toBe('15m');
    expect(result.candles).toHaveLength(40);
    // Sorted chronologically ascending
    expect(result.candles[0][0]).toBeLessThan(result.candles[39][0]);

    const cachedKeys = (await kv.list({ prefix: 'cg:ohlcv:solana:' })).keys;
    expect(cachedKeys.length).toBe(1);
  });

  it('falls back to alternate pre-cached seed pool or static bundled candles when CoinGecko is unavailable', async () => {
    const { env, kv } = createTestEnv({ COINGECKO_API_KEY: '' });

    // Case 1: Cold KV + no API key -> bundled static seed-pool 40 candles
    const staticFallback = await getArcadeOhlcv(env, '1m');
    expect(staticFallback.candles).toHaveLength(40);
    expect(staticFallback.token_symbol).toBeTruthy();

    // Case 2: Alternate pre-cached seed pool in KV
    const altPool = SEED_POOLS[0];
    await kv.put(
      `cg:ohlcv:solana:${altPool.pool_address}:15m`,
      JSON.stringify({
        timeframe: '15m',
        token_address: altPool.token_address,
        token_symbol: 'CUSTOM_ALT',
        token_name: 'Alt Cached',
        candles: Array.from({ length: 35 }, (_, i) => [i * 900, 1, 2, 0.5, 1.5, 100]),
      }),
      { expirationTtl: 600 }
    );

    const { env: envWithFetchError } = createTestEnv();
    envWithFetchError.CACHE = env.CACHE;
    globalThis.fetch = vi.fn(async () => new Response('down', { status: 502 })) as typeof fetch;

    const altResult = await getArcadeOhlcv(envWithFetchError, '15m');
    expect(altResult.candles.length).toBeGreaterThanOrEqual(35);
  });
});
