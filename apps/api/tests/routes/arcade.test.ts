import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/index';
import { signAuthJwt } from '../../src/middleware/auth';
import * as coingeckoService from '../../src/services/coingecko';
import { createTestEnv, createTestWallet } from '../helpers/testEnv';

describe('Arcade Routes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const mockOhlcv = {
    timeframe: '1m' as const,
    token_address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    token_symbol: 'SECRET_BONK',
    token_name: 'Secret Bonk Name',
    candles: Array.from({ length: 40 }, (_, i) => [
      1_700_000_000 + i * 60,
      1.0 + i * 0.01,
      1.05 + i * 0.01,
      0.95 + i * 0.01,
      i === 29 ? 1.5 : i === 30 ? 1.8 : 1.02 + i * 0.01,
      10_000 + i * 100,
    ]) as [number, number, number, number, number, number][],
  };

  it('strips token identity and timestamps from GET /api/arcade/round', async () => {
    const { env } = createTestEnv();
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    const res = await app.request('/api/arcade/round', {}, env);
    expect(res.status).toBe(200);
    const rawText = await res.text();
    expect(rawText).not.toContain('SECRET_BONK');
    expect(rawText).not.toContain('Secret Bonk Name');
    expect(rawText).not.toContain(mockOhlcv.token_address);
    expect(rawText).not.toContain('1700000000');

    const body = JSON.parse(rawText) as {
      round_id: string;
      timeframe: string;
      candles: number[][];
    };
    expect(body.round_id).toBeTruthy();
    expect(body.candles).toHaveLength(30);
    expect(body.candles[0][0]).toBe(0);
    expect(body.candles[29][0]).toBe(29 * 60);
    expect(body.candles[29][4]).toBe(1.5);
  });

  it('evaluates candle 31 for guest (credited=false) and rejects replay with 409', async () => {
    const { env } = createTestEnv();
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    const roundRes = await app.request('/api/arcade/round', {}, env);
    const { round_id } = (await roundRes.json()) as { round_id: string };

    const guessRes = await app.request(
      '/api/arcade/guess',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ round_id, direction: 'PUMP' }),
      },
      env
    );
    expect(guessRes.status).toBe(200);
    const guessBody = (await guessRes.json()) as any;
    expect(guessBody).toEqual({
      is_correct: true,
      entry_close_price: 1.5,
      next_close_price: 1.8,
      pct_change: 20,
      revealed_token: {
        symbol: 'SECRET_BONK',
        name: 'Secret Bonk Name',
        address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      },
      points_awarded: 50,
      current_streak: 0,
      credited: false,
    });

    // Replay returns 409
    const replayRes = await app.request(
      '/api/arcade/guess',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ round_id, direction: 'PUMP' }),
      },
      env
    );
    expect(replayRes.status).toBe(409);
  });

  it('credits 2x points and updates streak immediately for authenticated SGT user', async () => {
    const { env, kv } = createTestEnv();
    const wallet = createTestWallet();
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at)
       VALUES (?, 1, 2, 2, 100, 2, 0, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, now, now)
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, true);

    await kv.put('leaderboard:top50', JSON.stringify({ updated_at: now, entries: [] }), {
      expirationTtl: 60,
    });
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    const roundRes = await app.request(
      '/api/arcade/round',
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    const { round_id } = (await roundRes.json()) as { round_id: string };

    const guessRes = await app.request(
      '/api/arcade/guess',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ round_id, direction: 'PUMP' }),
      },
      env
    );

    expect(guessRes.status).toBe(200);
    const body = (await guessRes.json()) as any;
    expect(body.credited).toBe(true);
    expect(body.points_awarded).toBe(100); // 50 * 2x SGT
    expect(body.current_streak).toBe(3);
    expect(await kv.get('leaderboard:top50')).toBeNull();
  });
});
