import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EXPO_PUSH_URL,
  sendBlitzSettlementNotification,
  sendVolatilityAlert,
} from '../../src/services/notifications';
import { createTestEnv } from '../helpers/testEnv';

describe('Notifications Service', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('formats and sends Expo Push payload for Blitz settlement', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { status: 'ok' } }), { status: 200 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await sendBlitzSettlementNotification('ExponentPushToken[abc-123]', {
      betId: 'bet-1',
      tokenSymbol: 'BONK',
      status: 'WON',
      pointsAwarded: 200,
    });

    expect(result).toEqual({ ok: true, sent: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(EXPO_PUSH_URL);
    const body = JSON.parse(String(init.body));
    expect(body.to).toBe('ExponentPushToken[abc-123]');
    expect(body.title).toContain('BONK');
    expect(body.data.bet_id).toBe('bet-1');
    expect(body.data.status).toBe('WON');
  });

  it.each([
    [{ status: 'WON', payoutLamports: 4_750_000 }, '0.00475 SOL paid to your wallet (+100 pts).'],
    [{ status: 'WON', payoutLamports: 95_000_000 }, '0.095 SOL paid to your wallet (+100 pts).'],
    [{ status: 'WON' }, '0.095 SOL paid to your wallet (+100 pts).'],
    [
      { status: 'TIE', ticketReturned: true },
      'Price ended flat. Your ticket is back in your stack.',
    ],
    [{ status: 'TIE' }, 'Price ended flat. Your 0.05 SOL wager was refunded.'],
  ] as const)('words the settlement push for %o', async (extra, expected) => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ data: { status: 'ok' } }), { status: 200 })
    );
    globalThis.fetch = fetchMock as typeof fetch;
    await sendBlitzSettlementNotification('ExponentPushToken[abc-123]', {
      betId: 'bet-1',
      tokenSymbol: 'BONK',
      pointsAwarded: 100,
      ...extra,
    });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).body).toBe(expected);
  });

  it('dispatches volatility alert to registered users and handles fetch errors gracefully', async () => {
    const { env } = createTestEnv();
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO users (wallet_address, expo_push_token, created_at, updated_at)
       VALUES (?, ?, ?, ?), (?, ?, ?, ?)`
    )
      .bind('Wallet1', 'ExpoPushToken[token1]', now, now, 'Wallet2', 'invalid-token', now, now)
      .run();

    globalThis.fetch = vi.fn(async () => {
      throw new Error('Network down');
    }) as typeof fetch;

    const res = await sendVolatilityAlert(env, {
      token_address: 'Tok1',
      pool_address: 'Pool1',
      symbol: 'WIF',
      name: 'dogwifhat',
      image_url: null,
      price_usd: 2.1,
      price_change_5m: 22.4,
      liquidity_usd: 100000,
      buys_5m: 50,
      sells_5m: 10,
      top_10_holders_pct: 12,
      mint_authority_revoked: true,
      freeze_authority_revoked: true,
    });

    expect(res).toEqual({ ok: false, sent: 0 });
  });
});
