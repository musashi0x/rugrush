import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ARCADE_WINDOW,
  CoinGeckoError,
  SEED_POOLS,
  getArcadeOhlcv,
  getLivePrice,
  getSettlementPrice,
  getTokenSecurityInfo,
  getTrendingPools,
  isAuthorityRevoked,
  pickArcadeWindow,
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

  it('serves a 31-candle window cut from a 1000-candle ?aggregate=15 series cached for 600s', async () => {
    const { env, kv } = createTestEnv();
    // 124 candles = four disjoint 31-candle windows
    const ohlcvList = Array.from({ length: 124 }, (_, i) => [
      1_700_000_000 + i * 900,
      1 + i * 0.01,
      1.02 + i * 0.01,
      0.99 + i * 0.01,
      1.01 + i * 0.01,
      5000 + i,
    ]).reverse(); // CoinGecko newest-first order

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain('/ohlcv/minute?limit=1000&aggregate=15');
      return new Response(
        JSON.stringify({ data: { attributes: { ohlcv_list: ohlcvList } } }),
        { status: 200 }
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await getArcadeOhlcv(env, '15m');
    expect(result.timeframe).toBe('15m');
    expect(result.synthetic).toBe(false);
    expect(result.candles).toHaveLength(ARCADE_WINDOW);
    // Chronological, contiguous, and aligned to a window boundary counted from the newest candle
    const times = result.candles.map((c) => c[0]);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times[30] - times[0]).toBe(30 * 900);
    const newest = 1_700_000_000 + 123 * 900;
    expect(((newest - times[30]) / 900) % ARCADE_WINDOW).toBe(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const cachedKeys = (await kv.list({ prefix: 'cg:ohlcv:solana:' })).keys;
    expect(cachedKeys.length).toBe(1);
    const entry = kv.store.get(cachedKeys[0].name)!;
    expect(entry.expiresAt! - Date.now()).toBeLessThanOrEqual(600_000);
    expect(JSON.parse(entry.value).candles).toHaveLength(124);
  });

  it('never repeats the answer: without CoinGecko every round is a different simulated chart', async () => {
    const { env, kv } = createTestEnv({ COINGECKO_API_KEY: '' });
    const fetchMock = vi.fn(async () => new Response('should not be called', { status: 500 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const rounds = await Promise.all(Array.from({ length: 12 }, () => getArcadeOhlcv(env, '1m')));
    for (const round of rounds) {
      expect(round.synthetic).toBe(true);
      expect(round.candles).toHaveLength(ARCADE_WINDOW);
      expect(round.token_symbol).toBeTruthy();
      // The hidden candle always has a definite answer
      expect(round.candles[30][4]).not.toBe(round.candles[29][4]);
      for (const [, open, high, low, close] of round.candles) {
        expect(high).toBeGreaterThanOrEqual(Math.max(open, close));
        expect(low).toBeLessThanOrEqual(Math.min(open, close));
        expect(low).toBeGreaterThan(0);
      }
    }
    // The old fallback cached five fixed charts; a bot could learn all five answers
    const fingerprints = new Set(rounds.map((r) => r.candles.map((c) => c[4]).join(',')));
    expect(fingerprints.size).toBe(rounds.length);
    expect((await kv.list({ prefix: 'cg:ohlcv:' })).keys).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses a KV-cached series of any pool when CoinGecko is down, after at most two upstream attempts', async () => {
    const { env, kv } = createTestEnv();
    const altPool = SEED_POOLS[SEED_POOLS.length - 1];
    await kv.put(
      `cg:ohlcv:solana:${altPool.pool_address}:15m`,
      JSON.stringify({
        timeframe: '15m',
        token_address: altPool.token_address,
        token_symbol: 'CUSTOM_ALT',
        token_name: 'Alt Cached',
        candles: Array.from({ length: 62 }, (_, i) => [
          i * 900,
          1 + i * 0.01,
          1.5 + i * 0.01,
          0.5 + i * 0.01,
          1.01 + i * 0.01,
          100,
        ]),
      }),
      { expirationTtl: 600 }
    );

    const fetchMock = vi.fn(async () => new Response('down', { status: 502 }));
    globalThis.fetch = fetchMock as typeof fetch;

    for (let i = 0; i < 8; i++) {
      fetchMock.mockClear();
      const result = await getArcadeOhlcv(env, '15m');
      expect(result.synthetic).toBe(false);
      expect(result.token_symbol).toBe('CUSTOM_ALT');
      expect(result.candles).toHaveLength(ARCADE_WINDOW);
      expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(2);
    }
  });

  describe('pickArcadeWindow', () => {
    const series = (length: number, closeAt: (i: number) => number) =>
      Array.from({ length }, (_, i) => {
        const close = closeAt(i);
        return [i * 60, close, close * 1.01, close * 0.99, close, 10] as [
          number,
          number,
          number,
          number,
          number,
          number,
        ];
      });

    it('returns null when there are fewer than 31 candles', () => {
      expect(pickArcadeWindow(series(30, (i) => 1 + i))).toBeNull();
    });

    it('only ever returns disjoint windows, so one round never reveals another round\'s answer', () => {
      const candles = series(100, (i) => 1 + i * 0.01); // 3 full windows + 7 oldest candles unused
      const starts = new Set<number>();
      for (let i = 0; i < 200; i++) {
        const window = pickArcadeWindow(candles)!;
        expect(window).toHaveLength(31);
        starts.add(window[0][0] / 60);
      }
      expect([...starts].sort((a, b) => a - b)).toEqual([7, 38, 69]);
    });

    it('skips windows whose hidden candle closes flat, and flat-lined charts', () => {
      // Window ending at the newest candle has candle 31 == candle 30 -> unanswerable
      const tieAtEnd = series(62, (i) => (i === 61 ? 1 + 60 * 0.01 : 1 + i * 0.01));
      for (let i = 0; i < 50; i++) {
        expect(pickArcadeWindow(tieAtEnd)![0][0]).toBe(0);
      }
      // A dead pool: the price never moves until the very last candle
      expect(pickArcadeWindow(series(31, (i) => (i === 30 ? 2 : 1)))).toBeNull();
    });
  });

  describe('isAuthorityRevoked', () => {
    it('reads CoinGecko "no"/"yes" strings instead of treating any non-null value as revoked=false', () => {
      // GeckoTerminal token info: "no" = the token has NO such authority = revoked (safe)
      expect(isAuthorityRevoked(undefined, 'no')).toBe(true);
      expect(isAuthorityRevoked(undefined, 'No')).toBe(true);
      expect(isAuthorityRevoked(undefined, null)).toBe(true);
      expect(isAuthorityRevoked(undefined, 'yes')).toBe(false);
      // An actual authority address means someone can still mint/freeze
      expect(isAuthorityRevoked(undefined, 'So11111111111111111111111111111111111111112')).toBe(false);
      // Field missing entirely: unknown, so do not claim it is safe
      expect(isAuthorityRevoked(undefined, undefined)).toBe(false);
      // An explicit boolean flag wins
      expect(isAuthorityRevoked(false, 'no')).toBe(false);
      expect(isAuthorityRevoked(true, 'yes')).toBe(true);
    });

    it('is applied to token info responses', async () => {
      const { env } = createTestEnv();
      globalThis.fetch = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                attributes: {
                  holders: { distribution_percentage: { top_10: '21.5' } },
                  mint_authority: 'no',
                  freeze_authority: 'yes',
                },
              },
            }),
            { status: 200 }
          )
      ) as typeof fetch;

      expect(await getTokenSecurityInfo(env, 'TokenAuthFlags')).toEqual({
        top_10_holders_pct: 21.5,
        mint_authority_revoked: true,
        freeze_authority_revoked: false,
      });
    });
  });
});
