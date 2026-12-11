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

  /** A scored chart is dealt unstarted: the app starts its clock when it lands on screen. */
  const startChart = (
    env: ReturnType<typeof createTestEnv>['env'],
    token: string,
    roundId: string
  ) =>
    app.request(
      '/api/arcade/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ round_id: roundId }),
      },
      env
    );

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
      `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, blitz_tickets, created_at, updated_at)
       VALUES (?, 1, 2, 2, 100, 2, 0, 5, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, now, now)
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, true);

    await kv.put('leaderboard:top50', JSON.stringify({ updated_at: now, entries: [] }), {
      expirationTtl: 60,
    });
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    const roundRes = await app.request(
      '/api/arcade/round?ticket=1',
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    const { round_id } = (await roundRes.json()) as { round_id: string };
    await startChart(env, token, round_id);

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
      `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, blitz_tickets, created_at, updated_at)
       VALUES (?, 0, 4, 4, 300, 4, 1, 5, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, now, now)
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, false);
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    const roundRes = await app.request(
      '/api/arcade/round?ticket=1',
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    const round = (await roundRes.json()) as { round_id: string; deadline_at: number | null };
    // The clock of a scored chart starts when the app shows it, not when it is dealt
    expect(round.deadline_at).toBeNull();
    const started = (await (await startChart(env, token, round.round_id)).json()) as any;
    expect(started.deadline_at).toBeGreaterThan(now + 10_000);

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
    // No points and no win or loss on the record, but the fuse burning out ends the streak
    expect(user).toEqual({ total_points: 300, current_streak: 0, wins: 4, losses: 1 });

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
        `INSERT INTO users (wallet_address, blitz_tickets, created_at, updated_at) VALUES (?, 5, ?, ?)`
      )
        .bind(w.publicKeyBase58, now, now)
        .run();
    }
    const ownerToken = await signAuthJwt(env.JWT_SECRET, owner.publicKeyBase58, false);
    const otherToken = await signAuthJwt(env.JWT_SECRET, other.publicKeyBase58, false);
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    const roundRes = await app.request(
      '/api/arcade/round?ticket=1',
      { headers: { Authorization: `Bearer ${ownerToken}` } },
      env
    );
    const { round_id } = (await roundRes.json()) as { round_id: string };
    await startChart(env, ownerToken, round_id);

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
      `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, blitz_tickets, created_at, updated_at)
       VALUES (?, 0, 5, 5, 500, 5, 0, 5, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, now, now)
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, false);
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    // Streak 5 -> OVERDRIVE (3x, 6s)
    const roundRes = await app.request(
      '/api/arcade/round?ticket=1',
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
      `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, blitz_tickets, created_at, updated_at)
       VALUES (?, 0, 8, 8, 900, 8, 0, 5, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, now, now)
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, false);
    vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);

    const prefetchRes = await app.request(
      '/api/arcade/round?ticket=1&prefetch=1',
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

  describe('tickets', () => {
    type Env = ReturnType<typeof createTestEnv>['env'];

    async function seedPlayer(env: Env, opts: { tickets?: number; streak?: number } = {}) {
      const wallet = createTestWallet();
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO users (wallet_address, current_streak, best_streak, total_points, blitz_tickets, created_at, updated_at)
         VALUES (?, ?, ?, 100, ?, ?, ?)`
      )
        .bind(wallet.publicKeyBase58, opts.streak ?? 0, opts.streak ?? 0, opts.tickets ?? 2, now, now)
        .run();
      const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, false);
      return { address: wallet.publicKeyBase58, auth: { Authorization: `Bearer ${token}` } };
    }

    /** A signed-in app that knows about tickets asks for a scored chart with `ticket=1`. */
    const deal = (env: Env, headers: Record<string, string> = {}, query = '') =>
      app.request(
        `/api/arcade/round?${headers.Authorization ? 'ticket=1' : ''}${query}`,
        { headers },
        env
      );

    const post = (
      env: Env,
      path: 'guess' | 'timeout' | 'start',
      headers: Record<string, string>,
      body: Record<string, unknown>
    ) =>
      app.request(
        `/api/arcade/${path}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(body),
        },
        env
      );

    /** Deals a scored chart and starts its clock, as the app does when the chart is on screen. */
    async function play(env: Env, auth: Record<string, string>) {
      const round = (await (await deal(env, auth)).json()) as any;
      const started = await post(env, 'start', auth, { round_id: round.round_id });
      expect(started.status).toBe(200);
      return round;
    }

    const player = (env: Env, address: string) =>
      env.DB.prepare(
        'SELECT blitz_tickets AS tickets, current_streak AS streak, total_points AS points FROM users WHERE wallet_address = ?'
      )
        .bind(address)
        .first<{ tickets: number; streak: number; points: number }>();

    const runOutTheClock = (env: Env, roundId: string) =>
      env.DB.prepare('UPDATE arcade_rounds SET deadline_at = ? WHERE id = ?')
        .bind(Date.now() - 1, roundId)
        .run();

    beforeEach(() => {
      vi.spyOn(coingeckoService, 'getArcadeOhlcv').mockResolvedValue(mockOhlcv);
    });

    it('deals no chart to a signed-in wallet without a ticket', async () => {
      const { env } = createTestEnv();
      const { auth } = await seedPlayer(env, { tickets: 0 });

      const res = await deal(env, auth);
      expect(res.status).toBe(402);
      expect(await res.json()).toMatchObject({ code: 'no_tickets', tickets: 0 });
      const rounds = await env.DB.prepare('SELECT COUNT(*) AS n FROM arcade_rounds').first('n');
      expect(rounds).toBe(0);
    });

    it('shows the ticket balance with the chart and keeps the ticket through a win', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2 });

      const round = (await (await deal(env, auth)).json()) as any;
      expect(round).toMatchObject({ tickets: 2, practice: false, deadline_at: null });
      await post(env, 'start', auth, { round_id: round.round_id });

      const res = await post(env, 'guess', auth, { round_id: round.round_id, direction: 'PUMP' });
      expect(await res.json()).toMatchObject({ is_correct: true, credited: true, tickets: 2 });
      expect(await player(env, address)).toMatchObject({ tickets: 2, streak: 1 });
    });

    it('takes one ticket when the call is wrong', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2, streak: 3 });

      const round = await play(env, auth);
      const res = await post(env, 'guess', auth, { round_id: round.round_id, direction: 'DUMP' });
      expect(await res.json()).toMatchObject({ is_correct: false, tickets: 1, current_streak: 0 });
      expect(await player(env, address)).toMatchObject({ tickets: 1, streak: 0 });
    });

    it('takes one ticket, once, when the fuse burns out', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2, streak: 3 });

      const round = await play(env, auth);
      const res = await post(env, 'timeout', auth, { round_id: round.round_id });
      expect(await res.json()).toMatchObject({ ok: true, current_streak: 0, tickets: 1 });

      const again = await post(env, 'timeout', auth, { round_id: round.round_id });
      expect(await again.json()).toMatchObject({ tickets: 1 });
      expect(await player(env, address)).toMatchObject({ tickets: 1, streak: 0 });
    });

    it('takes one ticket for a call that arrives after the deadline', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2, streak: 3 });

      const round = await play(env, auth);
      await runOutTheClock(env, round.round_id);
      const res = await post(env, 'guess', auth, { round_id: round.round_id, direction: 'PUMP' });
      expect(res.status).toBe(410);
      expect(await res.json()).toMatchObject({ expired: true, tickets: 1 });
      expect(await player(env, address)).toMatchObject({ tickets: 1, streak: 0, points: 100 });
    });

    it('counts a chart left unanswered as a lost run when the next one is dealt', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2, streak: 3 });

      const left = await play(env, auth);
      await runOutTheClock(env, left.round_id);

      const next = (await (await deal(env, auth)).json()) as any;
      expect(next).toMatchObject({ tickets: 1, active_streak: 0, overdrive_tier: 'NORMAL' });
      expect(await player(env, address)).toMatchObject({ tickets: 1, streak: 0 });
      const closed = await env.DB.prepare(
        'SELECT is_correct, resolved_at FROM arcade_rounds WHERE id = ?'
      )
        .bind(left.round_id)
        .first<{ is_correct: number; resolved_at: number | null }>();
      expect(closed?.is_correct).toBe(0);
      expect(closed?.resolved_at).not.toBeNull();
    });

    it('takes a single ticket however many charts were left unanswered', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 3 });
      const then = Date.now() - 60_000;
      for (const id of ['left-1', 'left-2']) {
        await env.DB.prepare(
          `INSERT INTO arcade_rounds (
             id, wallet_address, token_address, token_symbol, token_name, entry_close_price,
             next_close_price, credited, created_at, started_at, deadline_at, ticketed
           ) VALUES (?, ?, 'addr', 'OLD', 'Old', 1, 2, 0, ?, ?, ?, 1)`
        )
          .bind(id, address, then, then, then + 15_000)
          .run();
      }

      const next = (await (await deal(env, auth)).json()) as any;
      expect(next.tickets).toBe(2);
      expect(await player(env, address)).toMatchObject({ tickets: 2 });
    });

    it('refuses the next chart when the unanswered one took the last ticket', async () => {
      const { env } = createTestEnv();
      const { auth } = await seedPlayer(env, { tickets: 1 });

      const left = await play(env, auth);
      await runOutTheClock(env, left.round_id);
      const res = await deal(env, auth);
      expect(res.status).toBe(402);
      expect(await res.json()).toMatchObject({ code: 'no_tickets', tickets: 0 });
    });

    it('never charges for a chart that was dealt ahead and never shown', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2, streak: 3 });

      await deal(env, auth, '&prefetch=1');
      await env.DB.prepare('UPDATE arcade_rounds SET created_at = ?')
        .bind(Date.now() - 3_600_000)
        .run();

      const next = (await (await deal(env, auth)).json()) as any;
      expect(next).toMatchObject({ tickets: 2, active_streak: 3 });
      expect(await player(env, address)).toMatchObject({ tickets: 2, streak: 3 });
    });

    it('never charges for a round dealt before runs cost a ticket', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2, streak: 3 });
      const then = Date.now() - 3_600_000;
      await env.DB.prepare(
        `INSERT INTO arcade_rounds (
           id, wallet_address, token_address, token_symbol, token_name,
           entry_close_price, next_close_price, credited, created_at, started_at, deadline_at
         ) VALUES ('legacy-round', ?, 'addr', 'OLD', 'Old', 1, 2, 0, ?, ?, ?)`
      )
        .bind(address, then, then, then + 15_000)
        .run();

      const next = (await (await deal(env, auth)).json()) as any;
      expect(next).toMatchObject({ tickets: 2, active_streak: 3 });
    });

    it('refuses a call from a wallet that no longer holds a ticket', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 1 });

      const round = await play(env, auth);
      await env.DB.prepare('UPDATE users SET blitz_tickets = 0 WHERE wallet_address = ?')
        .bind(address)
        .run();

      const res = await post(env, 'guess', auth, { round_id: round.round_id, direction: 'PUMP' });
      expect(res.status).toBe(402);
      expect(await res.json()).toMatchObject({ code: 'no_tickets', tickets: 0 });
      expect(await player(env, address)).toMatchObject({ points: 100, streak: 0 });
    });

    it('never charges for a chart whose clock was never started', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2, streak: 3 });

      // The answer to START RUN was lost on the way, or the player left before it arrived
      const unseen = (await (await deal(env, auth)).json()) as any;
      const call = await post(env, 'guess', auth, { round_id: unseen.round_id, direction: 'PUMP' });
      expect(call.status).toBe(409);
      expect(await call.json()).toMatchObject({ code: 'not_started' });
      await post(env, 'timeout', auth, { round_id: unseen.round_id });

      expect(await player(env, address)).toEqual({ tickets: 2, streak: 3, points: 100 });
    });

    it('takes one ticket when a wrong call and the burnt fuse arrive together', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 3 });

      const round = await play(env, auth);
      await Promise.all([
        post(env, 'guess', auth, { round_id: round.round_id, direction: 'DUMP' }),
        post(env, 'guess', auth, { round_id: round.round_id, direction: 'DUMP' }),
        post(env, 'timeout', auth, { round_id: round.round_id }),
      ]);
      expect(await player(env, address)).toMatchObject({ tickets: 2, streak: 0 });
    });

    it('keeps one scored chart on the clock at a time', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 1 });

      await play(env, auth);
      const second = (await (await deal(env, auth)).json()) as any;
      const res = await post(env, 'start', auth, { round_id: second.round_id });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'round_in_progress' });
      expect(await player(env, address)).toMatchObject({ tickets: 1 });
    });

    it('starts no clock for a wallet whose ticket went elsewhere after the deal', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 1 });

      const round = (await (await deal(env, auth)).json()) as any;
      await env.DB.prepare('UPDATE users SET blitz_tickets = 0 WHERE wallet_address = ?')
        .bind(address)
        .run();
      const res = await post(env, 'start', auth, { round_id: round.round_id });
      expect(res.status).toBe(402);
      expect(await res.json()).toMatchObject({ code: 'no_tickets' });
    });

    it('closes a chart it refused for lack of a ticket, so it costs nothing later', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 1 });

      const round = await play(env, auth);
      await env.DB.prepare('UPDATE users SET blitz_tickets = 0 WHERE wallet_address = ?')
        .bind(address)
        .run();
      await post(env, 'guess', auth, { round_id: round.round_id, direction: 'PUMP' });
      await env.DB.prepare(
        'UPDATE users SET blitz_tickets = 2 WHERE wallet_address = ?'
      )
        .bind(address)
        .run();
      await env.DB.prepare('UPDATE arcade_rounds SET deadline_at = ?').bind(Date.now() - 1).run();

      const next = (await (await deal(env, auth)).json()) as any;
      expect(next.tickets).toBe(2);
    });

    it('counts a chart left unanswered before showing the ticket balance', async () => {
      const { env } = createTestEnv();
      const { auth } = await seedPlayer(env, { tickets: 2 });

      const left = await play(env, auth);
      await runOutTheClock(env, left.round_id);
      const res = await app.request('/api/blitz/tickets', { headers: auth }, env);
      expect(await res.json()).toMatchObject({ tickets: 1 });
    });

    it('lets no ticket be cashed out from under a chart that is still on the clock', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2 });

      await play(env, auth);
      const res = await app.request(
        '/api/blitz/tickets/refund',
        { method: 'POST', headers: auth },
        env
      );
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'arcade_in_progress' });
      expect(await player(env, address)).toMatchObject({ tickets: 2 });
    });

    it('lets no Blitz ticket bet spend a ticket while a scored Arcade chart is on the clock', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 1 });
      vi.spyOn(coingeckoService, 'getLivePrice').mockResolvedValue({
        token_address: mockOhlcv.token_address,
        price_usd: 1.5,
        updated_at: Date.now(),
      });

      await play(env, auth);
      const res = await app.request(
        '/api/blitz/bet',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...auth },
          body: JSON.stringify({
            use_ticket: true,
            client_bet_id: crypto.randomUUID(),
            token_address: mockOhlcv.token_address,
            token_symbol: 'BONK',
            direction: 'PUMP',
            duration_seconds: 5,
          }),
        },
        env
      );
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'arcade_in_progress' });
      expect(await player(env, address)).toMatchObject({ tickets: 1 });
    });

    it('settles an expired Arcade chart before accepting a Blitz ticket bet', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 1, streak: 2 });

      const left = await play(env, auth);
      await runOutTheClock(env, left.round_id);

      const res = await app.request(
        '/api/blitz/bet',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...auth },
          body: JSON.stringify({
            use_ticket: true,
            client_bet_id: crypto.randomUUID(),
            token_address: mockOhlcv.token_address,
            token_symbol: 'BONK',
            direction: 'PUMP',
            duration_seconds: 5,
          }),
        },
        env
      );
      expect(res.status).toBe(402);
      expect(await res.json()).toMatchObject({ code: 'no_tickets' });
      expect(await player(env, address)).toMatchObject({ tickets: 0, streak: 0 });
    });

    it('returns code prefetch_expired when starting a stale prefetched chart and keeps ticket and streak', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2, streak: 3 });

      const prefetched = (await (await deal(env, auth, '&prefetch=1')).json()) as any;
      await env.DB.prepare('UPDATE arcade_rounds SET created_at = ? WHERE id = ?')
        .bind(Date.now() - 180_000, prefetched.round_id)
        .run();

      const res = await post(env, 'start', auth, { round_id: prefetched.round_id });
      expect(res.status).toBe(410);
      expect(await res.json()).toMatchObject({ code: 'prefetch_expired', expired: true });
      expect(await player(env, address)).toMatchObject({ tickets: 2, streak: 3 });
    });

    it('clears the leaderboard cache on timeout and late 410 guesses', async () => {
      const { env, kv } = createTestEnv();
      const { auth } = await seedPlayer(env, { tickets: 3, streak: 4 });

      const r1 = await play(env, auth);
      await kv.put('leaderboard:top50', JSON.stringify({ updated_at: Date.now(), entries: [] }), {
        expirationTtl: 60,
      });
      const timeoutRes = await post(env, 'timeout', auth, { round_id: r1.round_id });
      expect(timeoutRes.status).toBe(200);
      expect(await kv.get('leaderboard:top50')).toBeNull();

      const r2 = await play(env, auth);
      await runOutTheClock(env, r2.round_id);
      await kv.put('leaderboard:top50', JSON.stringify({ updated_at: Date.now(), entries: [] }), {
        expirationTtl: 60,
      });
      const lateRes = await post(env, 'guess', auth, { round_id: r2.round_id, direction: 'PUMP' });
      expect(lateRes.status).toBe(410);
      expect(await lateRes.json()).toMatchObject({ code: 'round_expired', expired: true });
      expect(await kv.get('leaderboard:top50')).toBeNull();
    });

    it('deals practice to an app that predates tickets: it would start charts nobody is watching', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2, streak: 3 });

      // Signed in, but no `ticket=1`: an old build that deals a chart whenever its tab opens
      const res = await app.request('/api/arcade/round', { headers: auth }, env);
      const round = (await res.json()) as any;
      expect(round).toMatchObject({ practice: true, tickets: null });

      await runOutTheClock(env, round.round_id);
      await post(env, 'timeout', auth, { round_id: round.round_id });
      const won = (await (await app.request('/api/arcade/round', { headers: auth }, env)).json()) as any;
      const guess = await post(env, 'guess', auth, { round_id: won.round_id, direction: 'PUMP' });
      expect(await guess.json()).toMatchObject({ is_correct: true, credited: false });

      expect(await player(env, address)).toEqual({ tickets: 2, streak: 3, points: 100 });
    });

    it('refuses a scored chart, not a practice one, to a wallet without a ticket', async () => {
      const { env } = createTestEnv();
      const { auth } = await seedPlayer(env, { tickets: 0 });

      expect((await deal(env, auth)).status).toBe(402);
      expect((await app.request('/api/arcade/round', { headers: auth }, env)).status).toBe(200);
    });

    it('deals practice charts to a guest for free', async () => {
      const { env } = createTestEnv();

      const round = (await (await deal(env)).json()) as any;
      expect(round).toMatchObject({ practice: true, tickets: null });

      const res = await post(env, 'guess', {}, { round_id: round.round_id, direction: 'DUMP' });
      expect(await res.json()).toMatchObject({ is_correct: false, credited: false, tickets: null });
    });

    it('never scores or charges a practice chart, even one answered after signing in', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env, { tickets: 2, streak: 3 });

      for (const direction of ['PUMP', 'DUMP']) {
        const round = (await (await deal(env)).json()) as any;
        const res = await post(env, 'guess', auth, { round_id: round.round_id, direction });
        expect(await res.json()).toMatchObject({ credited: false, total_points: null });
      }
      const timedOut = (await (await deal(env)).json()) as any;
      await post(env, 'timeout', auth, { round_id: timedOut.round_id });

      expect(await player(env, address)).toEqual({ tickets: 2, streak: 3, points: 100 });
      const stamped = await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM arcade_rounds WHERE wallet_address IS NOT NULL OR credited != 0'
      ).first('n');
      expect(stamped).toBe(0);
    });

    it('no longer turns practice rounds into points', async () => {
      const { env } = createTestEnv();
      const { address, auth } = await seedPlayer(env);

      const round = (await (await deal(env)).json()) as any;
      await post(env, 'guess', {}, { round_id: round.round_id, direction: 'PUMP' });

      const res = await app.request(
        '/api/leaderboard/submit',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...auth },
          body: JSON.stringify({ session_id: round.session_id, message: 'm', signature: 's' }),
        },
        env
      );
      expect(res.status).toBe(410);
      expect(await res.json()).toMatchObject({ code: 'practice_only' });
      expect(await player(env, address)).toMatchObject({ points: 100 });
    });
  });
});
