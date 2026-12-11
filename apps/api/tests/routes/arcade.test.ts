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
    pool_address: 'HVNwzt7Pxfu76KHCMQPTLuTCLTm6WnQ1esLv4eizseSv',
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
    expect(rawText).not.toContain(mockOhlcv.pool_address);
    expect(rawText).not.toContain('1700000000');
    expect(rawText).not.toContain('17000018');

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
      points_awarded: 63, // 50 * 1x * 1.25 (Snap Call within 3s)
      current_streak: 1,
      streak_multiplier: 1,
      overdrive_tier: 'NORMAL',
      snap_call: true,
      next_overdrive_tier: 'WARM',
      next_streak_multiplier: 1.25,
      next_guess_seconds: 9,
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

  describe('chart proof', () => {
    const guess = async (env: ReturnType<typeof createTestEnv>['env'], direction: string) => {
      const roundRes = await app.request('/api/arcade/round', {}, env);
      const { round_id } = (await roundRes.json()) as { round_id: string };
      const res = await app.request(
        '/api/arcade/guess',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ round_id, direction }),
        },
        env
      );
      expect(res.status).toBe(200);
      return (await res.json()) as any;
    };

    it('reveals the pool, the timeframe and when the chart starts and ends once the run is lost', async () => {
      const { env } = createTestEnv();
      vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

      const body = await guess(env, 'DUMP');
      expect(body.is_correct).toBe(false);
      expect(body.chart_proof).toEqual({
        pool_address: 'HVNwzt7Pxfu76KHCMQPTLuTCLTm6WnQ1esLv4eizseSv',
        timeframe: '1m',
        window_start: 1_700_000_000,
        candle_time: 1_700_000_000 + 30 * 60,
      });
    });

    it('keeps the proof back while the run is still going', async () => {
      const { env } = createTestEnv();
      vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

      const body = await guess(env, 'PUMP');
      expect(body.is_correct).toBe(true);
      expect(body.chart_proof).toBeNull();
      expect(JSON.stringify(body)).not.toContain(mockOhlcv.pool_address);
    });

    it('keeps the timeframe of a 15m round', async () => {
      const { env } = createTestEnv();
      vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue({
        ...mockOhlcv,
        timeframe: '15m',
      });

      expect((await guess(env, 'DUMP')).chart_proof.timeframe).toBe('15m');
    });

    it('offers no proof for a simulated chart', async () => {
      const { env } = createTestEnv();
      vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue({
        ...mockOhlcv,
        pool_address: null,
        synthetic: true,
      });

      const body = await guess(env, 'DUMP');
      expect(body.is_correct).toBe(false);
      expect(body.chart_proof).toBeNull();
    });

    it('offers no proof for a round dealt before pools were recorded', async () => {
      const { env } = createTestEnv();
      vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);
      const roundRes = await app.request('/api/arcade/round', {}, env);
      const { round_id } = (await roundRes.json()) as { round_id: string };
      await env.DB.prepare(
        'UPDATE arcade_rounds SET pool_address = NULL, timeframe = NULL, next_candle_at = NULL, window_start_at = NULL WHERE id = ?'
      )
        .bind(round_id)
        .run();

      const res = await app.request(
        '/api/arcade/guess',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ round_id, direction: 'DUMP' }),
        },
        env
      );
      expect(((await res.json()) as any).chart_proof).toBeNull();
    });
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
    // Starting at streak 2 (1.5x HEATING UP) + Snap Call (+25%) -> round(50 * 1.5 * 1.25) = 94 * 2x SGT = 188
    expect(body.points_awarded).toBe(188);
    expect(body.streak_multiplier).toBe(1.5);
    expect(body.snap_call).toBe(true);
    expect(body.current_streak).toBe(3);
    expect(body.next_overdrive_tier).toBe('FEVER');
    expect(body.next_guess_seconds).toBe(7);
    expect(body.total_points).toBe(288);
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

  it('escalates Overdrive tiers (multiplier + compressed timer) and respects Snap Call window', async () => {
    const { env } = createTestEnv();
    const wallet = createTestWallet();
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at)
       VALUES (?, 0, 5, 5, 500, 5, 0, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, now, now)
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, false);
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    // Streak 5 -> OVERDRIVE (3x, 6s)
    const roundRes = await app.request(
      '/api/arcade/round',
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    const round = (await roundRes.json()) as any;
    expect(round.overdrive_tier).toBe('OVERDRIVE');
    expect(round.streak_multiplier).toBe(3);
    expect(round.guess_seconds).toBe(6);

    // Simulate answering at 4.2s (outside the 3s Snap Call window)
    await env.DB.prepare('UPDATE arcade_rounds SET started_at = ?, created_at = ? WHERE id = ?')
      .bind(Date.now() - 4_200, Date.now() - 4_200, round.round_id)
      .run();

    const guessRes = await app.request(
      '/api/arcade/guess',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ round_id: round.round_id, direction: 'PUMP' }),
      },
      env
    );
    expect(guessRes.status).toBe(200);
    const body = (await guessRes.json()) as any;
    expect(body.snap_call).toBe(false);
    expect(body.points_awarded).toBe(150); // 50 * 3x, no Snap Call
    expect(body.current_streak).toBe(6);
  });

  it('supports prefetch=1 + POST /api/arcade/start without losing countdown time and POST /timeout', async () => {
    const { env } = createTestEnv();
    const wallet = createTestWallet();
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at)
       VALUES (?, 0, 8, 8, 900, 8, 0, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, now, now)
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, false);
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    const prefetchRes = await app.request(
      '/api/arcade/round?prefetch=1',
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    expect(prefetchRes.status).toBe(200);
    const prefetched = (await prefetchRes.json()) as any;
    expect(prefetched.prefetched).toBe(true);
    expect(prefetched.deadline_at).toBeNull();
    expect(prefetched.overdrive_tier).toBe('RUG_GOD');
    expect(prefetched.streak_multiplier).toBe(5);
    expect(prefetched.guess_seconds).toBe(5);

    const startRes = await app.request(
      '/api/arcade/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ round_id: prefetched.round_id }),
      },
      env
    );
    expect(startRes.status).toBe(200);
    const started = (await startRes.json()) as any;
    expect(started.deadline_at).toBeGreaterThan(started.started_at + 5_000);

    // Timeout resets server streak back to 0
    const timeoutRes = await app.request(
      '/api/arcade/timeout',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ round_id: prefetched.round_id }),
      },
      env
    );
    expect(timeoutRes.status).toBe(200);
    const userAfter = await env.DB.prepare('SELECT current_streak FROM users WHERE wallet_address = ?')
      .bind(wallet.publicKeyBase58)
      .first<{ current_streak: number }>();
    expect(userAfter?.current_streak).toBe(0);
  });

  it('reconciles guest Overdrive + Snap Call points accurately on leaderboard claim', async () => {
    const { env } = createTestEnv();
    const wallet = createTestWallet();
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at)
       VALUES (?, 1, 0, 0, 0, 0, 0, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, now, now)
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, true);
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    // Guest round 1 (streak 0, 1x, Snap Call -> 63 pre-SGT)
    const r1 = (await (await app.request('/api/arcade/round', {}, env)).json()) as any;
    const g1 = (await (
      await app.request(
        '/api/arcade/guess',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ round_id: r1.round_id, direction: 'PUMP' }),
        },
        env
      )
    ).json()) as any;
    expect(g1.points_awarded).toBe(63);

    // Guest round 2 (streak 1 -> WARM 1.25x, Snap Call -> round(50*1.25*1.25) = 78 pre-SGT)
    const r2 = (await (
      await app.request(`/api/arcade/round?session_id=${r1.session_id}`, {}, env)
    ).json()) as any;
    expect(r2.overdrive_tier).toBe('WARM');
    expect(r2.guess_seconds).toBe(9);
    const g2 = (await (
      await app.request(
        '/api/arcade/guess',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ round_id: r2.round_id, direction: 'PUMP' }),
        },
        env
      )
    ).json()) as any;
    expect(g2.points_awarded).toBe(78);

    const msg = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:${r1.session_id}`;
    const claimRes = await app.request(
      '/api/leaderboard/submit',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          session_id: r1.session_id,
          message: msg,
          signature: wallet.signMessage(msg),
        }),
      },
      env
    );
    expect(claimRes.status).toBe(200);
    const claimed = (await claimRes.json()) as any;
    // (63 + 78) * 2 (Seeker SGT) = 282
    expect(claimed.points_credited).toBe(282);
    expect(claimed.current_streak).toBe(2);
  });
});
