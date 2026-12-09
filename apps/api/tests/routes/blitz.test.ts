import { beforeEach, describe, expect, it, vi } from 'vitest';
import workerEntry, { app } from '../../src/index';
import { signAuthJwt } from '../../src/middleware/auth';
import * as coingeckoService from '../../src/services/coingecko';
import * as notificationsService from '../../src/services/notifications';
import * as solanaService from '../../src/services/solana';
import { createTestEnv, createTestWallet } from '../helpers/testEnv';

describe('Blitz Routes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  async function seedUserAndToken(
    env: ReturnType<typeof createTestEnv>['env'],
    hasSgt = false,
    expoPushToken: string | null = null
  ) {
    const wallet = createTestWallet();
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO users (wallet_address, has_seeker_sgt, expo_push_token, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, hasSgt ? 1 : 0, expoPushToken, now, now)
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, hasSgt);
    return { wallet, token };
  }

  it('returns /api/blitz/feed and schedules >15% volatility alert with 300s cooldown without ExecutionContext errors', async () => {
    const { env, kv } = createTestEnv();
    const tokenAddr = createTestWallet().publicKeyBase58;

    vi.spyOn(coingeckoService, 'getTrendingPools').mockResolvedValue({
      updated_at: Date.now(),
      tokens: [
        {
          token_address: tokenAddr,
          pool_address: 'PoolVol1',
          symbol: 'SURGE',
          name: 'Surge Coin',
          image_url: null,
          price_usd: 1.5,
          price_change_5m: 24.5,
          liquidity_usd: 90000,
          buys_5m: 120,
          sells_5m: 15,
          top_10_holders_pct: 14.2,
          mint_authority_revoked: true,
          freeze_authority_revoked: true,
        },
      ],
    });
    const alertSpy = vi
      .spyOn(notificationsService, 'sendVolatilityAlert')
      .mockResolvedValue({ ok: true, sent: 1 });

    const res1 = await app.request('/api/blitz/feed', {}, env);
    expect(res1.status).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(await kv.get(`volatility_alert:${tokenAddr}`)).toBe('1');

    // Second feed request within 300s respects cooldown
    const res2 = await app.request('/api/blitz/feed', {}, env);
    expect(res2.status).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  it('accepts valid Devnet wager tx and rejects duplicate bet_tx_sig with 409', async () => {
    const { env } = createTestEnv();
    const { token } = await seedUserAndToken(env, true);
    const tokenAddr = createTestWallet().publicKeyBase58;

    vi.spyOn(solanaService, 'verifyBlitzWagerTransaction').mockResolvedValue(undefined);
    vi.spyOn(coingeckoService, 'getLivePrice').mockResolvedValue({
      token_address: tokenAddr,
      price_usd: 0.45,
      updated_at: Date.now(),
    });

    const betRes = await app.request(
      '/api/blitz/bet',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          token_address: tokenAddr,
          token_symbol: 'BONK',
          direction: 'PUMP',
          bet_tx_sig: 'SigValid111',
        }),
      },
      env
    );

    expect(betRes.status).toBe(201);
    const betBody = (await betRes.json()) as {
      bet_id: string;
      entry_price: number;
      expires_at: number;
      seeker_multiplier: number;
    };
    expect(betBody.entry_price).toBe(0.45);
    expect(betBody.seeker_multiplier).toBe(2);

    // Duplicate signature -> 409
    const dupRes = await app.request(
      '/api/blitz/bet',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          token_address: tokenAddr,
          token_symbol: 'BONK',
          direction: 'PUMP',
          bet_tx_sig: 'SigValid111',
        }),
      },
      env
    );
    expect(dupRes.status).toBe(409);
  });

  it('handles early-settle 409, WIN payout (0.095 SOL), idempotent repeat settle, LOSS, and TIE refund (0.05 SOL)', async () => {
    const { env, kv } = createTestEnv();
    const { wallet, token } = await seedUserAndToken(
      env,
      true,
      'ExpoPushToken[blitz-player]'
    );
    const tokenAddr = createTestWallet().publicKeyBase58;

    const now = Date.now();
    // Bet 1: Not yet expired -> 409
    await env.DB.prepare(
      `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at)
       VALUES (?, ?, ?, ?, 'PUMP', 50000000, 1.0, 'sig-early', 'ACTIVE', 0, ?, ?)`
    )
      .bind('bet-early', wallet.publicKeyBase58, tokenAddr, 'WIF', now, now + 30_000)
      .run();

    const earlyRes = await app.request(
      '/api/blitz/settle/bet-early',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
      env
    );
    expect(earlyRes.status).toBe(409);

    // Bet 2: Expired WIN (exit > entry)
    await env.DB.prepare(
      `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at)
       VALUES (?, ?, ?, ?, 'PUMP', 50000000, 1.0, 'sig-win', 'ACTIVE', 0, ?, ?)`
    )
      .bind('bet-win', wallet.publicKeyBase58, tokenAddr, 'WIF', now - 70_000, now - 10_000)
      .run();

    await kv.put('leaderboard:top50', JSON.stringify({ updated_at: now, entries: [] }), {
      expirationTtl: 60,
    });

    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValueOnce({
      price_usd: 1.25,
      updated_at: now,
    });
    const transferSpy = vi
      .spyOn(solanaService, 'sendVaultSolTransfer')
      .mockResolvedValue('PayoutTxSigWin');
    const pushSpy = vi
      .spyOn(notificationsService, 'sendBlitzSettlementNotification')
      .mockResolvedValue({ ok: true, sent: 1 });

    const winRes = await app.request(
      '/api/blitz/settle/bet-win',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
      env
    );
    expect(winRes.status).toBe(200);
    const winBody = (await winRes.json()) as any;
    expect(winBody).toMatchObject({
      bet_id: 'bet-win',
      status: 'WON',
      entry_price: 1.0,
      exit_price: 1.25,
      payout_tx_sig: 'PayoutTxSigWin',
      points_awarded: 200, // 100 * 2x SGT
      current_streak: 1,
    });
    expect(transferSpy).toHaveBeenCalledWith(
      env,
      wallet.publicKeyBase58,
      solanaService.WIN_PAYOUT_LAMPORTS
    );
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(await kv.get('leaderboard:top50')).toBeNull();
    expect(await kv.get('settle_lock:bet-win')).toBeNull();

    // Idempotent duplicate settle -> 200 without second transfer
    const repeatRes = await app.request(
      '/api/blitz/settle/bet-win',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
      env
    );
    expect(repeatRes.status).toBe(200);
    expect(transferSpy).toHaveBeenCalledTimes(1);

    // Bet 3: Expired TIE -> 0.05 SOL refund, streak preserved (stays 1)
    await env.DB.prepare(
      `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at)
       VALUES (?, ?, ?, ?, 'PUMP', 50000000, 1.0, 'sig-tie', 'ACTIVE', 0, ?, ?)`
    )
      .bind('bet-tie', wallet.publicKeyBase58, tokenAddr, 'WIF', now - 70_000, now - 5_000)
      .run();
    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValueOnce({
      price_usd: 1.0,
      updated_at: now,
    });
    transferSpy.mockResolvedValueOnce('RefundTxSigTie');

    const tieRes = await app.request(
      '/api/blitz/settle/bet-tie',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
      env
    );
    expect(tieRes.status).toBe(200);
    const tieBody = (await tieRes.json()) as any;
    expect(tieBody.status).toBe('TIE');
    expect(tieBody.payout_tx_sig).toBe('RefundTxSigTie');
    expect(tieBody.current_streak).toBe(1);
    expect(transferSpy).toHaveBeenLastCalledWith(
      env,
      wallet.publicKeyBase58,
      solanaService.TIE_REFUND_LAMPORTS
    );

    // Bet 4: Expired LOSS -> no transfer, streak resets to 0
    await env.DB.prepare(
      `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at)
       VALUES (?, ?, ?, ?, 'PUMP', 50000000, 1.0, 'sig-loss', 'ACTIVE', 0, ?, ?)`
    )
      .bind('bet-loss', wallet.publicKeyBase58, tokenAddr, 'WIF', now - 70_000, now - 5_000)
      .run();
    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValueOnce({
      price_usd: 0.85,
      updated_at: now,
    });

    const lossRes = await app.request(
      '/api/blitz/settle/bet-loss',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
      env
    );
    expect(lossRes.status).toBe(200);
    const lossBody = (await lossRes.json()) as any;
    expect(lossBody.status).toBe('LOST');
    expect(lossBody.payout_tx_sig).toBeNull();
    expect(lossBody.current_streak).toBe(0);
    expect(transferSpy).toHaveBeenCalledTimes(2);
  });

  it('enforces settle_lock 409 and releases lock in finally when CoinGecko times out', async () => {
    const { env, kv } = createTestEnv();
    const { wallet, token } = await seedUserAndToken(env);
    const tokenAddr = createTestWallet().publicKeyBase58;
    const now = Date.now();

    await env.DB.prepare(
      `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at)
       VALUES (?, ?, ?, ?, 'PUMP', 50000000, 1.0, 'sig-lock', 'ACTIVE', 0, ?, ?)`
    )
      .bind('bet-lock', wallet.publicKeyBase58, tokenAddr, 'WIF', now - 70_000, now - 5_000)
      .run();

    // Held lock -> 409
    await kv.put('settle_lock:bet-lock', '1', { expirationTtl: 60 });
    const lockedRes = await app.request(
      '/api/blitz/settle/bet-lock',
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
      env
    );
    expect(lockedRes.status).toBe(409);
    await kv.delete('settle_lock:bet-lock');

    // CoinGecko error -> 502 and lock released in finally, bet stays ACTIVE
    vi.spyOn(coingeckoService, 'getSettlementPrice').mockRejectedValueOnce(
      new coingeckoService.CoinGeckoError('Timeout', 502)
    );
    const failRes = await app.request(
      '/api/blitz/settle/bet-lock',
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
      env
    );
    expect(failRes.status).toBe(502);
    expect(await kv.get('settle_lock:bet-lock')).toBeNull();

    const betRow = await env.DB.prepare('SELECT status FROM blitz_bets WHERE id = ?')
      .bind('bet-lock')
      .first<{ status: string }>();
    expect(betRow?.status).toBe('ACTIVE');
  });

  it('sweeps expired active bets via scheduled cron handler', async () => {
    const { env } = createTestEnv();
    const { wallet } = await seedUserAndToken(env, false);
    const tokenAddr = createTestWallet().publicKeyBase58;
    const now = Date.now();

    await env.DB.prepare(
      `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at)
       VALUES (?, ?, ?, ?, 'DUMP', 50000000, 2.0, 'sig-cron', 'ACTIVE', 0, ?, ?)`
    )
      .bind('bet-cron', wallet.publicKeyBase58, tokenAddr, 'POPCAT', now - 75_000, now - 15_000)
      .run();

    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValueOnce({
      price_usd: 1.8,
      updated_at: now,
    });
    vi.spyOn(solanaService, 'sendVaultSolTransfer').mockResolvedValueOnce('CronPayoutSig');

    const pending: Promise<unknown>[] = [];
    await workerEntry.scheduled({} as ScheduledEvent, env, {
      waitUntil: (p: Promise<unknown>) => pending.push(p),
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext);
    await Promise.all(pending);

    const settled = await env.DB.prepare('SELECT status, payout_tx_sig FROM blitz_bets WHERE id = ?')
      .bind('bet-cron')
      .first<{ status: string; payout_tx_sig: string }>();
    expect(settled?.status).toBe('WON');
    expect(settled?.payout_tx_sig).toBe('CronPayoutSig');
  });
});
