import { beforeEach, describe, expect, it, vi } from 'vitest';
import workerEntry, { app } from '../../src/index';
import { signAuthJwt } from '../../src/middleware/auth';
import * as coingeckoService from '../../src/services/coingecko';
import * as notificationsService from '../../src/services/notifications';
import * as solanaService from '../../src/services/solana';
import { reconcilePayouts } from '../../src/routes/blitz';
import type { BlitzBetRow } from '../../src/types';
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

  function insertBet(
    env: ReturnType<typeof createTestEnv>['env'],
    row: {
      id: string;
      wallet: string;
      token: string;
      direction?: 'PUMP' | 'DUMP';
      entry?: number;
      sig: string;
      createdAt: number;
      expiresAt: number;
    }
  ) {
    return env.DB.prepare(
      `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at)
       VALUES (?, ?, ?, 'WIF', ?, 50000000, ?, ?, 'ACTIVE', 0, ?, ?)`
    )
      .bind(
        row.id,
        row.wallet,
        row.token,
        row.direction ?? 'PUMP',
        row.entry ?? 1.0,
        row.sig,
        row.createdAt,
        row.expiresAt
      )
      .run();
  }

  function settle(env: ReturnType<typeof createTestEnv>['env'], token: string, betId: string) {
    return app.request(
      `/api/blitz/settle/${betId}`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
      env
    );
  }

  function prepared(signature: string, lastValidBlockHeight = 1_000) {
    return { signature, rawTxBase64: `raw:${signature}`, lastValidBlockHeight };
  }

  function readBet(env: ReturnType<typeof createTestEnv>['env'], id: string) {
    return env.DB.prepare('SELECT * FROM blitz_bets WHERE id = ?').bind(id).first<BlitzBetRow>();
  }

  it('accepts a valid Devnet wager, replays it for the same wallet, and rejects the signature from another wallet', async () => {
    const { env } = createTestEnv();
    const { token } = await seedUserAndToken(env, true);
    const { token: strangerToken } = await seedUserAndToken(env, false);
    const tokenAddr = createTestWallet().publicKeyBase58;

    const verifySpy = vi
      .spyOn(solanaService, 'verifyBlitzWagerTransaction')
      .mockResolvedValue(undefined);
    const priceSpy = vi.spyOn(coingeckoService, 'getLivePrice').mockResolvedValue({
      token_address: tokenAddr,
      price_usd: 0.45,
      updated_at: Date.now(),
    });

    const postBet = (jwt: string) =>
      app.request(
        '/api/blitz/bet',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
          body: JSON.stringify({
            token_address: tokenAddr,
            token_symbol: 'BONK',
            direction: 'PUMP',
            bet_tx_sig: 'SigValid111',
          }),
        },
        env
      );

    const before = Date.now();
    const betRes = await postBet(token);
    expect(betRes.status).toBe(201);
    const betBody = (await betRes.json()) as {
      bet_id: string;
      entry_price: number;
      expires_at: number;
      seeker_multiplier: number;
      server_time: number;
    };
    expect(betBody.entry_price).toBe(0.45);
    expect(betBody.seeker_multiplier).toBe(2);
    expect(betBody.server_time).toBeGreaterThanOrEqual(before);
    expect(betBody.expires_at - betBody.server_time).toBeLessThanOrEqual(60_000);

    // The app retries /bet when the first response was lost: same wallet gets the SAME bet back,
    // with the original entry price, and nothing is verified or priced a second time.
    priceSpy.mockResolvedValue({ token_address: tokenAddr, price_usd: 9.99, updated_at: Date.now() });
    const replayRes = await postBet(token);
    expect(replayRes.status).toBe(200);
    expect(await replayRes.json()).toMatchObject({
      bet_id: betBody.bet_id,
      entry_price: 0.45,
      expires_at: betBody.expires_at,
      replayed: true,
    });
    expect(verifySpy).toHaveBeenCalledTimes(1);

    // Someone else cannot ride on that signature
    const strangerRes = await postBet(strangerToken);
    expect(strangerRes.status).toBe(409);

    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM blitz_bets').first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it('turns away a bet from an account that was deleted, before looking at the chain', async () => {
    const { env } = createTestEnv();
    const { wallet, token } = await seedUserAndToken(env);
    await env.DB.prepare('DELETE FROM users WHERE wallet_address = ?')
      .bind(wallet.publicKeyBase58)
      .run();
    const verifySpy = vi
      .spyOn(solanaService, 'verifyBlitzWagerTransaction')
      .mockResolvedValue(undefined);
    const tokenAddr = createTestWallet().publicKeyBase58;
    vi.spyOn(coingeckoService, 'getLivePrice').mockResolvedValue({
      token_address: tokenAddr,
      price_usd: 0.45,
      updated_at: Date.now(),
    });

    const res = await app.request(
      '/api/blitz/bet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          token_address: tokenAddr,
          token_symbol: 'BONK',
          direction: 'PUMP',
          bet_tx_sig: 'SigAfterDeletion1',
        }),
      },
      env
    );

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Account not found. Sign in again.' });
    expect(verifySpy).not.toHaveBeenCalled();
  });

  it('handles early-settle 409, WIN payout (0.095 SOL), idempotent repeat settle, LOSS, and TIE refund (0.05 SOL)', async () => {
    const { env, kv } = createTestEnv();
    const { wallet, token } = await seedUserAndToken(env, true, 'ExpoPushToken[blitz-player]');
    const tokenAddr = createTestWallet().publicKeyBase58;
    const now = Date.now();

    // Bet 1: not yet expired -> 409 carrying the server clock so the app can correct its countdown
    await insertBet(env, {
      id: 'bet-early',
      wallet: wallet.publicKeyBase58,
      token: tokenAddr,
      sig: 'sig-early',
      createdAt: now,
      expiresAt: now + 30_000,
    });
    const earlyRes = await settle(env, token, 'bet-early');
    expect(earlyRes.status).toBe(409);
    expect(await earlyRes.json()).toMatchObject({ expires_at: now + 30_000 });

    // Bet 2: expired WIN (exit > entry)
    await insertBet(env, {
      id: 'bet-win',
      wallet: wallet.publicKeyBase58,
      token: tokenAddr,
      sig: 'sig-win',
      createdAt: now - 70_000,
      expiresAt: now - 10_000,
    });
    await kv.put('leaderboard:top50', JSON.stringify({ updated_at: now, entries: [] }), {
      expirationTtl: 60,
    });

    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValueOnce({
      price_usd: 1.25,
      updated_at: now,
    });
    vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('pending');
    const prepareSpy = vi
      .spyOn(solanaService, 'prepareVaultTransfer')
      .mockResolvedValue(prepared('PayoutTxSigWin'));
    const broadcastSpy = vi.spyOn(solanaService, 'broadcastVaultTransfer').mockResolvedValue(true);
    const pushSpy = vi
      .spyOn(notificationsService, 'sendBlitzSettlementNotification')
      .mockResolvedValue({ ok: true, sent: 1 });

    const winRes = await settle(env, token, 'bet-win');
    expect(winRes.status).toBe(200);
    expect(await winRes.json()).toMatchObject({
      bet_id: 'bet-win',
      status: 'WON',
      entry_price: 1.0,
      exit_price: 1.25,
      payout_tx_sig: 'PayoutTxSigWin',
      payout_state: 'SENT',
      points_awarded: 200, // 100 * 2x SGT
      current_streak: 1,
      best_streak: 1,
      total_points: 200,
    });
    expect(prepareSpy).toHaveBeenCalledWith(
      env,
      wallet.publicKeyBase58,
      solanaService.WIN_PAYOUT_LAMPORTS
    );
    expect(broadcastSpy).toHaveBeenCalledWith(env, 'raw:PayoutTxSigWin');
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(await kv.get('leaderboard:top50')).toBeNull();
    expect(await kv.get('settle_lock:bet-win')).toBeNull();

    // The signed payout is persisted with the outcome, so it survives a lost RPC response
    const winRow = await readBet(env, 'bet-win');
    expect(winRow).toMatchObject({
      status: 'WON',
      payout_tx_sig: 'PayoutTxSigWin',
      payout_state: 'SENT',
      payout_lamports: solanaService.WIN_PAYOUT_LAMPORTS,
      payout_raw_tx: 'raw:PayoutTxSigWin',
      payout_last_valid_block_height: 1_000,
    });

    // Idempotent duplicate settle -> 200 without signing a second payout
    const repeatRes = await settle(env, token, 'bet-win');
    expect(repeatRes.status).toBe(200);
    expect(await repeatRes.json()).toMatchObject({
      status: 'WON',
      payout_tx_sig: 'PayoutTxSigWin',
      points_awarded: 200,
      // Asking again reports the same total: the app never has to add points itself
      total_points: 200,
    });
    expect(prepareSpy).toHaveBeenCalledTimes(1);

    // Bet 3: expired TIE -> 0.05 SOL refund, streak preserved (stays 1)
    await insertBet(env, {
      id: 'bet-tie',
      wallet: wallet.publicKeyBase58,
      token: tokenAddr,
      sig: 'sig-tie',
      createdAt: now - 70_000,
      expiresAt: now - 5_000,
    });
    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValueOnce({
      price_usd: 1.0,
      updated_at: now,
    });
    prepareSpy.mockResolvedValueOnce(prepared('RefundTxSigTie'));

    const tieRes = await settle(env, token, 'bet-tie');
    expect(tieRes.status).toBe(200);
    const tieBody = (await tieRes.json()) as any;
    expect(tieBody.status).toBe('TIE');
    expect(tieBody.payout_tx_sig).toBe('RefundTxSigTie');
    expect(tieBody.current_streak).toBe(1);
    expect(prepareSpy).toHaveBeenLastCalledWith(
      env,
      wallet.publicKeyBase58,
      solanaService.TIE_REFUND_LAMPORTS
    );

    // Bet 4: expired LOSS -> no transfer, streak resets to 0
    await insertBet(env, {
      id: 'bet-loss',
      wallet: wallet.publicKeyBase58,
      token: tokenAddr,
      sig: 'sig-loss',
      createdAt: now - 70_000,
      expiresAt: now - 5_000,
    });
    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValueOnce({
      price_usd: 0.85,
      updated_at: now,
    });

    const lossRes = await settle(env, token, 'bet-loss');
    expect(lossRes.status).toBe(200);
    const lossBody = (await lossRes.json()) as any;
    expect(lossBody.status).toBe('LOST');
    expect(lossBody.payout_tx_sig).toBeNull();
    expect(lossBody.payout_state).toBeNull();
    expect(lossBody.current_streak).toBe(0);
    expect(prepareSpy).toHaveBeenCalledTimes(2);
  });

  it('updates the streak before the payout goes on the wire, so a concurrent reader never sees it stale', async () => {
    const { env } = createTestEnv();
    const { wallet, token } = await seedUserAndToken(env);
    const now = Date.now();
    await insertBet(env, {
      id: 'bet-race',
      wallet: wallet.publicKeyBase58,
      token: createTestWallet().publicKeyBase58,
      sig: 'sig-race',
      createdAt: now - 70_000,
      expiresAt: now - 10_000,
    });

    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValueOnce({
      price_usd: 1.25,
      updated_at: now,
    });
    vi.spyOn(solanaService, 'prepareVaultTransfer').mockResolvedValue(prepared('PayoutTxSigRace'));
    vi.spyOn(notificationsService, 'sendBlitzSettlementNotification').mockResolvedValue({
      ok: true,
      sent: 0,
    });
    // While the broadcast is in flight the bet already reads as WON; the user row must agree
    let streakDuringBroadcast: number | null = null;
    vi.spyOn(solanaService, 'broadcastVaultTransfer').mockImplementation(async () => {
      const row = await env.DB.prepare('SELECT current_streak FROM users WHERE wallet_address = ?')
        .bind(wallet.publicKeyBase58)
        .first<{ current_streak: number }>();
      streakDuringBroadcast = Number(row?.current_streak ?? -1);
      return true;
    });

    const res = await settle(env, token, 'bet-race');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'WON', current_streak: 1 });
    expect(streakDuringBroadcast).toBe(1);
  });

  it('enforces settle_lock 409 and releases lock in finally when CoinGecko times out', async () => {
    const { env, kv } = createTestEnv();
    const { wallet, token } = await seedUserAndToken(env);
    const tokenAddr = createTestWallet().publicKeyBase58;
    const now = Date.now();

    await insertBet(env, {
      id: 'bet-lock',
      wallet: wallet.publicKeyBase58,
      token: tokenAddr,
      sig: 'sig-lock',
      createdAt: now - 70_000,
      expiresAt: now - 5_000,
    });

    // Held lock -> 409
    await kv.put('settle_lock:bet-lock', '1', { expirationTtl: 60 });
    const lockedRes = await settle(env, token, 'bet-lock');
    expect(lockedRes.status).toBe(409);
    await kv.delete('settle_lock:bet-lock');

    // CoinGecko error -> 502, lock and claim released, bet stays ACTIVE and can be retried
    vi.spyOn(coingeckoService, 'getSettlementPrice').mockRejectedValueOnce(
      new coingeckoService.CoinGeckoError('Timeout', 502)
    );
    const failRes = await settle(env, token, 'bet-lock');
    expect(failRes.status).toBe(502);
    expect(await kv.get('settle_lock:bet-lock')).toBeNull();

    const betRow = await readBet(env, 'bet-lock');
    expect(betRow?.status).toBe('ACTIVE');
    expect(betRow?.payout_tx_sig).toBeNull();
  });

  it('records the outcome even when the payout cannot be signed, and the reconciler pays it later', async () => {
    const { env } = createTestEnv();
    const { wallet, token } = await seedUserAndToken(env);
    const tokenAddr = createTestWallet().publicKeyBase58;
    const now = Date.now();

    await insertBet(env, {
      id: 'bet-deferred',
      wallet: wallet.publicKeyBase58,
      token: tokenAddr,
      sig: 'sig-deferred',
      createdAt: now - 70_000,
      expiresAt: now - 5_000,
    });

    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValueOnce({
      price_usd: 1.4,
      updated_at: now,
    });
    vi.spyOn(notificationsService, 'sendBlitzSettlementNotification').mockResolvedValue({
      ok: true,
      sent: 0,
    });
    const prepareSpy = vi
      .spyOn(solanaService, 'prepareVaultTransfer')
      .mockRejectedValueOnce(new solanaService.SolanaServiceError('RPC down', 503));
    const broadcastSpy = vi.spyOn(solanaService, 'broadcastVaultTransfer').mockResolvedValue(true);
    vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('pending');

    const res = await settle(env, token, 'bet-deferred');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: 'WON',
      exit_price: 1.4,
      payout_tx_sig: null,
      payout_state: 'SENT',
      points_awarded: 100,
    });
    expect(broadcastSpy).not.toHaveBeenCalled();

    // The win is locked in at the price seen at settlement; a later price cannot change it
    expect(await readBet(env, 'bet-deferred')).toMatchObject({
      status: 'WON',
      exit_price: 1.4,
      payout_state: 'SENT',
      payout_tx_sig: null,
      payout_lamports: solanaService.WIN_PAYOUT_LAMPORTS,
    });

    prepareSpy.mockResolvedValueOnce(prepared('LatePayoutSig'));
    const summary = await reconcilePayouts(env);
    expect(summary).toEqual({ confirmed: 0, resent: 0, resigned: 1 });
    expect(broadcastSpy).toHaveBeenCalledWith(env, 'raw:LatePayoutSig');
    expect(await readBet(env, 'bet-deferred')).toMatchObject({
      payout_tx_sig: 'LatePayoutSig',
      payout_state: 'SENT',
    });
  });

  describe('reconcilePayouts', () => {
    async function seedSentPayout(
      env: ReturnType<typeof createTestEnv>['env'],
      id: string,
      wallet: string
    ) {
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, exit_price, bet_tx_sig, status, points_awarded, created_at, expires_at, settled_at,
                                 payout_tx_sig, payout_state, payout_lamports, payout_raw_tx, payout_last_valid_block_height)
         VALUES (?, ?, 'Tok', 'WIF', 'PUMP', 50000000, 1.0, 1.2, ?, 'WON', 100, ?, ?, ?, 'OldSig', 'SENT', 95000000, 'raw:OldSig', 500)`
      )
        .bind(id, wallet, `sig-${id}`, now - 120_000, now - 60_000, now - 59_000)
        .run();
    }

    it('marks a payout CONFIRMED once it is on-chain and never sends it again', async () => {
      const { env } = createTestEnv();
      const { wallet } = await seedUserAndToken(env);
      await seedSentPayout(env, 'p-confirmed', wallet.publicKeyBase58);

      const statusSpy = vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('confirmed');
      const prepareSpy = vi.spyOn(solanaService, 'prepareVaultTransfer');
      const broadcastSpy = vi.spyOn(solanaService, 'broadcastVaultTransfer');

      expect(await reconcilePayouts(env)).toEqual({ confirmed: 1, resent: 0, resigned: 0 });
      expect(statusSpy).toHaveBeenCalledWith(env, 'OldSig', 500);
      expect(await readBet(env, 'p-confirmed')).toMatchObject({
        payout_state: 'CONFIRMED',
        payout_tx_sig: 'OldSig',
        payout_raw_tx: null,
      });

      // Nothing left to do on the next sweep
      expect(await reconcilePayouts(env)).toEqual({ confirmed: 0, resent: 0, resigned: 0 });
      expect(prepareSpy).not.toHaveBeenCalled();
      expect(broadcastSpy).not.toHaveBeenCalled();
    });

    it('re-broadcasts the SAME signed transaction while its blockhash is still valid', async () => {
      const { env } = createTestEnv();
      const { wallet } = await seedUserAndToken(env);
      await seedSentPayout(env, 'p-pending', wallet.publicKeyBase58);

      vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('pending');
      const prepareSpy = vi.spyOn(solanaService, 'prepareVaultTransfer');
      const broadcastSpy = vi.spyOn(solanaService, 'broadcastVaultTransfer').mockResolvedValue(true);

      expect(await reconcilePayouts(env)).toEqual({ confirmed: 0, resent: 1, resigned: 0 });
      expect(broadcastSpy).toHaveBeenCalledWith(env, 'raw:OldSig');
      // A second signature while the first can still land would risk paying twice
      expect(prepareSpy).not.toHaveBeenCalled();
      expect((await readBet(env, 'p-pending'))?.payout_tx_sig).toBe('OldSig');
    });

    it('signs a fresh transaction only after the old one can no longer land', async () => {
      const { env } = createTestEnv();
      const { wallet } = await seedUserAndToken(env);
      await seedSentPayout(env, 'p-expired', wallet.publicKeyBase58);

      vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('expired');
      const prepareSpy = vi
        .spyOn(solanaService, 'prepareVaultTransfer')
        .mockResolvedValue(prepared('FreshSig', 900));
      const broadcastSpy = vi.spyOn(solanaService, 'broadcastVaultTransfer').mockResolvedValue(true);

      expect(await reconcilePayouts(env)).toEqual({ confirmed: 0, resent: 0, resigned: 1 });
      expect(prepareSpy).toHaveBeenCalledWith(env, wallet.publicKeyBase58, 95_000_000);
      expect(broadcastSpy).toHaveBeenCalledWith(env, 'raw:FreshSig');
      expect(await readBet(env, 'p-expired')).toMatchObject({
        payout_tx_sig: 'FreshSig',
        payout_raw_tx: 'raw:FreshSig',
        payout_last_valid_block_height: 900,
        payout_state: 'SENT',
      });
    });

    it('keeps the stored payout when the chain cannot be queried', async () => {
      const { env } = createTestEnv();
      const { wallet } = await seedUserAndToken(env);
      await seedSentPayout(env, 'p-rpc-down', wallet.publicKeyBase58);

      vi.spyOn(solanaService, 'getPayoutChainStatus').mockRejectedValue(new Error('RPC 503'));
      const prepareSpy = vi.spyOn(solanaService, 'prepareVaultTransfer');
      const broadcastSpy = vi.spyOn(solanaService, 'broadcastVaultTransfer');

      expect(await reconcilePayouts(env)).toEqual({ confirmed: 0, resent: 0, resigned: 0 });
      expect(prepareSpy).not.toHaveBeenCalled();
      expect(broadcastSpy).not.toHaveBeenCalled();
      expect(await readBet(env, 'p-rpc-down')).toMatchObject({
        payout_tx_sig: 'OldSig',
        payout_state: 'SENT',
      });
    });
  });

  it('takes over a settlement whose claim went stale, and leaves a fresh claim alone', async () => {
    const { env } = createTestEnv();
    const { wallet, token } = await seedUserAndToken(env);
    const tokenAddr = createTestWallet().publicKeyBase58;
    const now = Date.now();

    for (const id of ['bet-fresh-claim', 'bet-stale-claim', 'bet-legacy-claim']) {
      await insertBet(env, {
        id,
        wallet: wallet.publicKeyBase58,
        token: tokenAddr,
        sig: `sig-${id}`,
        createdAt: now - 400_000,
        expiresAt: now - 340_000,
      });
    }
    const setClaim = (id: string, claim: string) =>
      env.DB.prepare('UPDATE blitz_bets SET payout_tx_sig = ? WHERE id = ?').bind(claim, id).run();
    await setClaim('bet-fresh-claim', `PENDING:${now - 5_000}:abc`);
    await setClaim('bet-stale-claim', `PENDING:${now - 200_000}:abc`);
    // Format written by the previous release: no timestamp, aged from the round's expiry
    await setClaim('bet-legacy-claim', 'PENDING:6f1c2a34-aaaa-4bbb-8ccc-123456789abc');

    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValue({
      price_usd: 1.3,
      updated_at: now,
    });
    vi.spyOn(notificationsService, 'sendBlitzSettlementNotification').mockResolvedValue({
      ok: true,
      sent: 0,
    });
    vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('pending');
    vi.spyOn(solanaService, 'broadcastVaultTransfer').mockResolvedValue(true);
    const prepareSpy = vi
      .spyOn(solanaService, 'prepareVaultTransfer')
      .mockImplementation(async () => prepared(`Sig-${Math.random()}`));

    const freshRes = await settle(env, token, 'bet-fresh-claim');
    expect(freshRes.status).toBe(409);
    expect(prepareSpy).not.toHaveBeenCalled();
    expect((await readBet(env, 'bet-fresh-claim'))?.status).toBe('ACTIVE');

    const staleRes = await settle(env, token, 'bet-stale-claim');
    expect(staleRes.status).toBe(200);
    expect(await staleRes.json()).toMatchObject({ status: 'WON', payout_state: 'SENT' });

    const legacyRes = await settle(env, token, 'bet-legacy-claim');
    expect(legacyRes.status).toBe(200);
    expect(prepareSpy).toHaveBeenCalledTimes(2);
  });

  it('sweeps expired active bets via the scheduled handler and confirms their payouts', async () => {
    const { env } = createTestEnv();
    const { wallet } = await seedUserAndToken(env, false);
    const tokenAddr = createTestWallet().publicKeyBase58;
    const now = Date.now();

    await insertBet(env, {
      id: 'bet-cron',
      wallet: wallet.publicKeyBase58,
      token: tokenAddr,
      direction: 'DUMP',
      entry: 2.0,
      sig: 'sig-cron',
      createdAt: now - 75_000,
      expiresAt: now - 15_000,
    });
    // A spent login nonce that expired long ago: the same sweep must delete it
    await env.DB.prepare('INSERT INTO used_nonces (nonce_key, expires_at) VALUES (?, ?)')
      .bind('stale-nonce', now - 3_600_000)
      .run();
    await env.DB.prepare('INSERT INTO used_nonces (nonce_key, expires_at) VALUES (?, ?)')
      .bind('live-nonce', now + 3_600_000)
      .run();

    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValueOnce({
      price_usd: 1.8,
      updated_at: now,
    });
    vi.spyOn(solanaService, 'prepareVaultTransfer').mockResolvedValueOnce(prepared('CronPayoutSig'));
    vi.spyOn(solanaService, 'broadcastVaultTransfer').mockResolvedValue(true);
    vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('confirmed');

    const pending: Promise<unknown>[] = [];
    await workerEntry.scheduled({} as ScheduledEvent, env, {
      waitUntil: (p: Promise<unknown>) => pending.push(p),
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext);
    await Promise.all(pending);

    expect(await readBet(env, 'bet-cron')).toMatchObject({
      status: 'WON',
      payout_tx_sig: 'CronPayoutSig',
      payout_state: 'CONFIRMED',
    });

    const nonces = await env.DB.prepare('SELECT nonce_key FROM used_nonces').all<{ nonce_key: string }>();
    expect(nonces.results.map((r) => r.nonce_key)).toEqual(['live-nonce']);
  });

  it('supports 15s Blitz rounds and awards +50% Rug Hunter Bonus stacking with Seeker 2x', async () => {
    const { env, kv } = createTestEnv();
    const { wallet, token } = await seedUserAndToken(env, true);
    const riskyTokenAddr = createTestWallet().publicKeyBase58;

    // Seed trending pool cache with a rug-flagged token (active mint authority + high Top 10)
    await kv.put(
      'cg:trending_pools:solana',
      JSON.stringify({
        updated_at: Date.now(),
        tokens: [
          {
            token_address: riskyTokenAddr,
            pool_address: createTestWallet().publicKeyBase58,
            symbol: 'RUGZ',
            name: 'RugZilla',
            image_url: null,
            price_usd: 1.0,
            price_change_5m: -12,
            liquidity_usd: 18_000,
            buys_5m: 5,
            sells_5m: 40,
            top_10_holders_pct: 68,
            mint_authority_revoked: false,
            freeze_authority_revoked: true,
          },
        ],
      }),
      { expirationTtl: 60 }
    );

    vi.spyOn(solanaService, 'verifyBlitzWagerTransaction').mockResolvedValue({
      signature: 'sig-rug-15s',
      payer: wallet.publicKeyBase58,
      lamports: 50_000_000,
      memo: `blitz:${riskyTokenAddr}:DUMP`,
    });
    vi.spyOn(coingeckoService, 'getLivePrice').mockResolvedValue({
      token_address: riskyTokenAddr,
      price_usd: 1.0,
      updated_at: Date.now(),
    });
    vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValue({
      price_usd: 0.82,
      updated_at: Date.now(),
    });
    vi.spyOn(solanaService, 'prepareVaultTransfer').mockResolvedValue(prepared('RugWinPayout'));
    vi.spyOn(solanaService, 'broadcastVaultTransfer').mockResolvedValue(true);
    vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('pending');
    vi.spyOn(notificationsService, 'sendBlitzSettlementNotification').mockResolvedValue({
      ok: true,
      sent: 0,
    });

    // Invalid duration rejected with 400
    const badDur = await app.request(
      '/api/blitz/bet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          token_address: riskyTokenAddr,
          token_symbol: 'RUGZ',
          direction: 'DUMP',
          bet_tx_sig: 'sig-bad-dur',
          duration_seconds: 45,
        }),
      },
      env
    );
    expect(badDur.status).toBe(400);

    // Valid 15s DUMP call on risky token activates Rug Hunter Bonus
    const before = Date.now();
    const betRes = await app.request(
      '/api/blitz/bet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          token_address: riskyTokenAddr,
          token_symbol: 'RUGZ',
          direction: 'DUMP',
          bet_tx_sig: 'sig-rug-15s',
          duration_seconds: 15,
        }),
      },
      env
    );
    expect(betRes.status).toBe(201);
    const betBody = (await betRes.json()) as {
      bet_id: string;
      expires_at: number;
      duration_seconds: number;
      rug_hunter_bonus: boolean;
      seeker_multiplier: number;
    };
    expect(betBody.duration_seconds).toBe(15);
    expect(betBody.rug_hunter_bonus).toBe(true);
    expect(betBody.expires_at - before).toBeGreaterThanOrEqual(14_000);
    expect(betBody.expires_at - before).toBeLessThan(20_000);

    // Fast-forward expiry and settle -> 100 * 2 (Seeker) * 1.5 (Rug Hunter) = 300 pts
    await env.DB.prepare('UPDATE blitz_bets SET expires_at = ? WHERE id = ?')
      .bind(Date.now() - 1_000, betBody.bet_id)
      .run();

    const settleRes = await settle(env, token, betBody.bet_id);
    expect(settleRes.status).toBe(200);
    const settled = (await settleRes.json()) as {
      status: string;
      points_awarded: number;
      rug_hunter_bonus: boolean;
    };
    expect(settled.status).toBe('WON');
    expect(settled.rug_hunter_bonus).toBe(true);
    expect(settled.points_awarded).toBe(300);
  });

  it('runs tx verification and live price lookup concurrently and returns structured error codes', async () => {
    const { env } = createTestEnv();
    const { token } = await seedUserAndToken(env, false);
    const tokenAddr = createTestWallet().publicKeyBase58;

    // 1. Both verify and price start in parallel on the happy path
    let resolveVerify!: () => void;
    let resolvePrice!: (v: { token_address: string; price_usd: number; updated_at: number }) => void;
    const verifySpy = vi
      .spyOn(solanaService, 'verifyBlitzWagerTransaction')
      .mockImplementationOnce(
        () => new Promise<void>((r) => { resolveVerify = r; })
      );
    const priceSpy = vi
      .spyOn(coingeckoService, 'getLivePrice')
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolvePrice = r;
          })
      );

    const betReq = app.request(
      '/api/blitz/bet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          token_address: tokenAddr,
          token_symbol: 'PINO',
          direction: 'PUMP',
          bet_tx_sig: 'SigParallel1',
          duration_seconds: 5,
        }),
      },
      env
    );

    await new Promise((r) => setTimeout(r, 10));
    expect(verifySpy).toHaveBeenCalledTimes(1);
    expect(priceSpy).toHaveBeenCalledTimes(1);

    resolveVerify();
    resolvePrice({ token_address: tokenAddr, price_usd: 0.001722, updated_at: Date.now() });
    const okRes = await betReq;
    expect(okRes.status).toBe(201);

    // 2. tx_not_indexed fails fast, aborts sibling price lookup, and returns code: tx_not_indexed
    let priceSignalAborted = false;
    verifySpy.mockRejectedValueOnce(
      new solanaService.SolanaServiceError(
        'Transaction not found or not confirmed on Devnet',
        400,
        'tx_not_indexed'
      )
    );
    priceSpy.mockImplementationOnce(async (_env, _addr, _delay, opts) => {
      await new Promise((r) => setTimeout(r, 20));
      priceSignalAborted = Boolean(opts?.signal?.aborted);
      throw new coingeckoService.CoinGeckoError('Live price lookup aborted', 502);
    });

    const notIndexedRes = await app.request(
      '/api/blitz/bet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          token_address: tokenAddr,
          token_symbol: 'PINO',
          direction: 'PUMP',
          bet_tx_sig: 'SigUnindexed2',
        }),
      },
      env
    );
    expect(notIndexedRes.status).toBe(400);
    expect(await notIndexedRes.json()).toMatchObject({ code: 'tx_not_indexed' });
    expect(priceSignalAborted).toBe(true);

    // 3. CoinGecko failure returns 502 with code: price_unavailable
    verifySpy.mockResolvedValueOnce(undefined);
    priceSpy.mockRejectedValueOnce(
      new coingeckoService.CoinGeckoError('CoinGecko upstream error (502)', 502)
    );

    const priceErrRes = await app.request(
      '/api/blitz/bet',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          token_address: tokenAddr,
          token_symbol: 'PINO',
          direction: 'PUMP',
          bet_tx_sig: 'SigPriceErr3',
        }),
      },
      env
    );
    expect(priceErrRes.status).toBe(502);
    expect(await priceErrRes.json()).toMatchObject({ code: 'price_unavailable' });
  });

  it('GET /api/blitz/vault says whether wagers can be paid out, without auth', async () => {
    const { env } = createTestEnv();
    const ok = await app.request('/api/blitz/vault', {}, env);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      vault_public_key: env.VAULT_PUBLIC_KEY,
      payouts_ready: true,
      issue: null,
      ticket_lamports: 2_500_000,
    });

    const { env: broken } = createTestEnv({ VAULT_PRIVATE_KEY: createTestWallet().secretKeyBase58 });
    const res = await app.request('/api/blitz/vault', {}, broken);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ payouts_ready: false, issue: 'key_mismatch' });
  });
});
