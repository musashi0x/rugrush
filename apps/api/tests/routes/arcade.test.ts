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
    synthetic: false,
    candles: Array.from({ length: 31 }, (_, i) => [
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
    // Prices are rebased so the first open is 100: the real price level is hidden too
    expect(body.candles[0][1]).toBe(100);
    expect(body.candles[29][4]).toBe(150);
    expect(Math.max(...body.candles.map((c) => c[5]))).toBe(1000);
    expect(rawText).not.toContain('1.8');
    expect((body as any).guess_seconds).toBe(10);
    expect((body as any).session_id).toMatch(/^[0-9a-f-]{36}$/);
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
    expect(guessBody).toMatchObject({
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
      total_points: null,
    });
    expect(guessBody.session_id).toMatch(/^[0-9a-f-]{36}$/);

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
    expect(body.total_points).toBe(200);
    expect(await kv.get('leaderboard:top50')).toBeNull();
  });

  it('rejects a guess after the server-side deadline with 410 and awards nothing', async () => {
    const { env } = createTestEnv();
    const wallet = createTestWallet();
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at)
       VALUES (?, 0, 4, 4, 300, 4, 1, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, now, now)
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, false);
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    const roundRes = await app.request(
      '/api/arcade/round',
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    const round = (await roundRes.json()) as { round_id: string; deadline_at: number };
    expect(round.deadline_at).toBeGreaterThan(now + 10_000);

    // Simulate the clock running out
    await env.DB.prepare('UPDATE arcade_rounds SET deadline_at = ? WHERE id = ?')
      .bind(Date.now() - 1, round.round_id)
      .run();

    const lateRes = await app.request(
      '/api/arcade/guess',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ round_id: round.round_id, direction: 'PUMP' }),
      },
      env
    );
    expect(lateRes.status).toBe(410);
    const lateBody = (await lateRes.json()) as any;
    expect(lateBody.expired).toBe(true);
    expect(JSON.stringify(lateBody)).not.toContain('SECRET_BONK');

    const user = await env.DB.prepare(
      'SELECT total_points, current_streak, wins, losses FROM users WHERE wallet_address = ?'
    )
      .bind(wallet.publicKeyBase58)
      .first<any>();
    expect(user).toEqual({ total_points: 300, current_streak: 4, wins: 4, losses: 1 });

    // The round is closed: it cannot be answered afterwards
    const retryRes = await app.request(
      '/api/arcade/guess',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ round_id: round.round_id, direction: 'PUMP' }),
      },
      env
    );
    expect(retryRes.status).toBe(409);
  });

  it('only lets the wallet a round was dealt to answer it', async () => {
    const { env } = createTestEnv();
    const owner = createTestWallet();
    const other = createTestWallet();
    const now = Date.now();
    for (const w of [owner, other]) {
      await env.DB.prepare(
        `INSERT INTO users (wallet_address, created_at, updated_at) VALUES (?, ?, ?)`
      )
        .bind(w.publicKeyBase58, now, now)
        .run();
    }
    const ownerToken = await signAuthJwt(env.JWT_SECRET, owner.publicKeyBase58, false);
    const otherToken = await signAuthJwt(env.JWT_SECRET, other.publicKeyBase58, false);
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    const roundRes = await app.request(
      '/api/arcade/round',
      { headers: { Authorization: `Bearer ${ownerToken}` } },
      env
    );
    const { round_id } = (await roundRes.json()) as { round_id: string };

    for (const headers of [
      { 'Content-Type': 'application/json', Authorization: `Bearer ${otherToken}` },
      { 'Content-Type': 'application/json' },
    ] as Record<string, string>[]) {
      const res = await app.request(
        '/api/arcade/guess',
        { method: 'POST', headers, body: JSON.stringify({ round_id, direction: 'PUMP' }) },
        env
      );
      expect(res.status).toBe(403);
    }
  });

  it('keeps guest rounds in one session and throttles round farming with 429', async () => {
    const { env } = createTestEnv();
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    const first = (await (await app.request('/api/arcade/round', {}, env)).json()) as any;
    const second = (await (
      await app.request(`/api/arcade/round?session_id=${first.session_id}`, {}, env)
    ).json()) as any;
    expect(second.session_id).toBe(first.session_id);

    let lastStatus = 200;
    for (let i = 0; i < 70 && lastStatus === 200; i++) {
      lastStatus = (await app.request('/api/arcade/round', {}, env)).status;
    }
    expect(lastStatus).toBe(429);
  });
});
