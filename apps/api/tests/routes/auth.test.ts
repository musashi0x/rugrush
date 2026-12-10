import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/index';
import { signAuthJwt, verifyAuthJwt } from '../../src/middleware/auth';
import * as seekerClaims from '../../src/services/seekerClaims';
import * as skrNameService from '../../src/services/skrName';
import * as solanaService from '../../src/services/solana';
import {
  createTestEnv,
  createTestWallet,
  signSiws,
  type SiwsPayload,
  type TestWallet,
} from '../helpers/testEnv';

/** The honest sign-in message for `wallet`, but signed by `signer`. */
function forgeSiws(wallet: TestWallet, signer: TestWallet, payload: SiwsPayload) {
  const honest = signSiws(wallet, payload);
  const bytes = Buffer.from(honest.signed_message, 'base64');
  return {
    signed_message: honest.signed_message,
    signature: Buffer.from(signer.signBytes(bytes)).toString('base64'),
  };
}

describe('Auth Routes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('issues a single-use nonce and authenticates valid Ed25519 SIWS signature with SGT persistence', async () => {
    const { env, kv } = createTestEnv();
    const wallet = createTestWallet();
    vi.spyOn(seekerClaims, 'resolveSeekerPerk').mockResolvedValueOnce(true);

    // 1. Malformed wallet rejected
    const badNonceRes = await app.request(
      '/api/auth/nonce',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet_address: 'bad-wallet' }),
      },
      env
    );
    expect(badNonceRes.status).toBe(400);

    // 2. Valid nonce issued
    const nonceRes = await app.request(
      '/api/auth/nonce',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet_address: wallet.publicKeyBase58 }),
      },
      env
    );
    expect(nonceRes.status).toBe(200);
    const nonceBody = (await nonceRes.json()) as {
      nonce: string;
      issued_at: number;
      statement: string;
      sign_in_payload: SiwsPayload;
    };
    expect(nonceBody.nonce).toBeTruthy();
    expect(nonceBody.statement).toBe('Sign in to RugRush. This does not move any funds.');

    // 3. Verify valid signature
    const signed = signSiws(wallet, nonceBody.sign_in_payload);
    const verifyRes = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          nonce: nonceBody.nonce,
          ...signed,
        }),
      },
      env
    );
    expect(verifyRes.status).toBe(200);
    const verifyBody = (await verifyRes.json()) as {
      token: string;
      user: { wallet_address: string; has_seeker_sgt: number };
    };
    expect(verifyBody.token).toBeTruthy();
    expect(verifyBody.user.wallet_address).toBe(wallet.publicKeyBase58);
    expect(verifyBody.user.has_seeker_sgt).toBe(1);

    // 4. Replay of same nonce fails with 401
    const replayRes = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          nonce: nonceBody.nonce,
          ...signed,
        }),
      },
      env
    );
    expect(replayRes.status).toBe(401);

    // 5. Expired nonce rejected with 401
    const expiredPayload: SiwsPayload = {
      ...nonceBody.sign_in_payload,
      nonce: 'expired123',
      issuedAt: new Date(Date.now() - 350_000).toISOString(),
      expirationTime: new Date(Date.now() - 50_000).toISOString(),
    };
    await kv.put(
      `nonce:${wallet.publicKeyBase58}:expired123`,
      JSON.stringify({ issued_at: Date.now() - 350_000, payload: expiredPayload }),
      { expirationTtl: 300 }
    );
    const expiredRes = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          nonce: 'expired123',
          ...signSiws(wallet, expiredPayload),
        }),
      },
      env
    );
    expect(expiredRes.status).toBe(401);
  });

  it('issues a nonce before the wallet is known and binds it to whoever signs it, once', async () => {
    const { env } = createTestEnv();
    const wallet = createTestWallet();
    const attacker = createTestWallet();
    vi.spyOn(seekerClaims, 'resolveSeekerPerk').mockResolvedValue(false);

    const post = (path: string, body: unknown) =>
      app.request(
        path,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        env
      );

    // The app fetches the nonce BEFORE opening the wallet, so it has no address to send yet
    const nonceRes = await post('/api/auth/nonce', {});
    expect(nonceRes.status).toBe(200);
    const { nonce, sign_in_payload: payload } = (await nonceRes.json()) as {
      nonce: string;
      sign_in_payload: SiwsPayload;
    };
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);

    // Claiming to be `wallet` with someone else's signature fails and does not burn the nonce
    const forged = await post('/api/auth/verify', {
      wallet_address: wallet.publicKeyBase58,
      nonce,
      ...forgeSiws(wallet, attacker, payload),
    });
    expect(forged.status).toBe(401);

    const ok = await post('/api/auth/verify', {
      wallet_address: wallet.publicKeyBase58,
      nonce,
      ...signSiws(wallet, payload),
    });
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as { token: string; user: { wallet_address: string } };
    expect(okBody.token).toBeTruthy();
    expect(okBody.user.wallet_address).toBe(wallet.publicKeyBase58);

    // Single use: neither the same wallet nor another one can redeem it again
    const replay = await post('/api/auth/verify', {
      wallet_address: wallet.publicKeyBase58,
      nonce,
      ...signSiws(wallet, payload),
    });
    expect(replay.status).toBe(401);
    const hijack = await post('/api/auth/verify', {
      wallet_address: attacker.publicKeyBase58,
      nonce,
      ...signSiws(attacker, payload),
    });
    expect(hijack.status).toBe(401);
  });

  it('POST /nonce returns a sign_in_payload with our domain and a 300 s expiry', async () => {
    const { env } = createTestEnv();
    const res = await app.request(
      '/api/auth/nonce',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      env
    );
    const body = (await res.json()) as { nonce: string; sign_in_payload: SiwsPayload };

    expect(body.sign_in_payload).toMatchObject({
      domain: 'rugrush.app',
      uri: 'https://rugrush.app',
      version: '1',
      chainId: 'solana:devnet',
      nonce: body.nonce,
      statement: 'Sign in to RugRush. This does not move any funds.',
    });
    const lifetimeMs =
      Date.parse(body.sign_in_payload.expirationTime) - Date.parse(body.sign_in_payload.issuedAt);
    expect(lifetimeMs).toBe(300_000);
  });

  it('issues the payload for SIWS_DOMAIN when the deployment sets one', async () => {
    const { env } = createTestEnv({ SIWS_DOMAIN: 'play.example.org' });
    const wallet = createTestWallet();
    vi.spyOn(seekerClaims, 'resolveSeekerPerk').mockResolvedValue(false);
    const post = (path: string, body: unknown) =>
      app.request(
        path,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
        env
      );

    const { nonce, sign_in_payload: payload } = (await (
      await post('/api/auth/nonce', {})
    ).json()) as { nonce: string; sign_in_payload: SiwsPayload };
    expect(payload.domain).toBe('play.example.org');

    // A message signed for another site is not accepted here
    const wrongSite = await post('/api/auth/verify', {
      wallet_address: wallet.publicKeyBase58,
      nonce,
      ...signSiws(wallet, payload, { domain: 'rugrush.app' }),
    });
    expect(wrongSite.status).toBe(401);

    const ok = await post('/api/auth/verify', {
      wallet_address: wallet.publicKeyBase58,
      nonce,
      ...signSiws(wallet, payload),
    });
    expect(ok.status).toBe(200);
  });

  it('rejects the retired custom sign-in message', async () => {
    const { env } = createTestEnv();
    const wallet = createTestWallet();
    const nonceRes = await app.request(
      '/api/auth/nonce',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      env
    );
    const { nonce } = (await nonceRes.json()) as { nonce: string };

    const res = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          nonce,
          signature: wallet.signMessage(`Sign in to RugRush Arcade: ${nonce}`),
        }),
      },
      env
    );
    expect(res.status).toBe(400);
  });

  it('keeps has_seeker_sgt = 1 when the perk cannot be checked at sign-in', async () => {
    const { env } = createTestEnv();
    const wallet = createTestWallet();
    const perk = vi.spyOn(seekerClaims, 'resolveSeekerPerk');
    const signIn = async () => {
      const post = (path: string, body: unknown) =>
        app.request(
          path,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
          env
        );
      const { nonce, sign_in_payload: payload } = (await (
        await post('/api/auth/nonce', {})
      ).json()) as { nonce: string; sign_in_payload: SiwsPayload };
      const res = await post('/api/auth/verify', {
        wallet_address: wallet.publicKeyBase58,
        nonce,
        ...signSiws(wallet, payload),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as { token: string; user: { has_seeker_sgt: number } };
    };

    perk.mockResolvedValueOnce(true);
    expect((await signIn()).user.has_seeker_sgt).toBe(1);

    // The mainnet RPC is down on the next sign-in: sign-in still works and the perk stays
    perk.mockResolvedValueOnce(null);
    const second = await signIn();
    expect(second.user.has_seeker_sgt).toBe(1);
    const claims = await verifyAuthJwt(second.token, env.JWT_SECRET);
    expect(claims?.sgt).toBe(true);

    // A definite "no" does clear it
    perk.mockResolvedValueOnce(false);
    expect((await signIn()).user.has_seeker_sgt).toBe(0);
  });

  it('starts a new wallet without the perk when it cannot be checked', async () => {
    const { env } = createTestEnv();
    const wallet = createTestWallet();
    vi.spyOn(seekerClaims, 'resolveSeekerPerk').mockResolvedValue(null);
    const post = (path: string, body: unknown) =>
      app.request(
        path,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
        env
      );
    const { nonce, sign_in_payload: payload } = (await (
      await post('/api/auth/nonce', {})
    ).json()) as { nonce: string; sign_in_payload: SiwsPayload };

    const res = await post('/api/auth/verify', {
      wallet_address: wallet.publicKeyBase58,
      nonce,
      ...signSiws(wallet, payload),
    });

    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: { has_seeker_sgt: number } }).user.has_seeker_sgt).toBe(0);
  });

  it('refuses an oversized signed_message before parsing it', async () => {
    const { env } = createTestEnv();
    const res = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: createTestWallet().publicKeyBase58,
          nonce: 'a1b2c3d4e5f60718',
          signed_message: 'A'.repeat(4097),
          signature: 'c2ln',
        }),
      },
      env
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'signed_message is too long' });
  });

  describe('.skr name at sign-in', () => {
    async function signIn(env: ReturnType<typeof createTestEnv>['env'], wallet: TestWallet) {
      const post = (path: string, body: unknown) =>
        app.request(
          path,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
          env
        );
      const { nonce, sign_in_payload: payload } = (await (
        await post('/api/auth/nonce', {})
      ).json()) as { nonce: string; sign_in_payload: SiwsPayload };
      const res = await post('/api/auth/verify', {
        wallet_address: wallet.publicKeyBase58,
        nonce,
        ...signSiws(wallet, payload),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as { user: { skr_name: string | null } };
    }

    it('stores the .skr name at sign-in and returns it in the profile', async () => {
      const { env } = createTestEnv();
      const wallet = createTestWallet();
      vi.spyOn(seekerClaims, 'resolveSeekerPerk').mockResolvedValue(false);
      vi.spyOn(skrNameService, 'lookupSkrName').mockResolvedValue('captain.skr');

      expect((await signIn(env, wallet)).user.skr_name).toBe('captain.skr');
      const row = await env.DB.prepare('SELECT skr_name FROM users WHERE wallet_address = ?')
        .bind(wallet.publicKeyBase58)
        .first<{ skr_name: string | null }>();
      expect(row?.skr_name).toBe('captain.skr');
    });

    it('keeps the stored name when the lookup fails', async () => {
      const { env } = createTestEnv();
      const wallet = createTestWallet();
      vi.spyOn(seekerClaims, 'resolveSeekerPerk').mockResolvedValue(false);
      const lookup = vi.spyOn(skrNameService, 'lookupSkrName');

      lookup.mockResolvedValueOnce('captain.skr');
      await signIn(env, wallet);

      lookup.mockResolvedValueOnce(undefined);
      expect((await signIn(env, wallet)).user.skr_name).toBe('captain.skr');
    });

    it('clears the name when the wallet no longer has one', async () => {
      const { env } = createTestEnv();
      const wallet = createTestWallet();
      vi.spyOn(seekerClaims, 'resolveSeekerPerk').mockResolvedValue(false);
      const lookup = vi.spyOn(skrNameService, 'lookupSkrName');

      lookup.mockResolvedValueOnce('captain.skr');
      await signIn(env, wallet);

      lookup.mockResolvedValueOnce(null);
      expect((await signIn(env, wallet)).user.skr_name).toBeNull();
    });

    it('signs in with no name when the lookup itself throws', async () => {
      const { env } = createTestEnv();
      vi.spyOn(seekerClaims, 'resolveSeekerPerk').mockResolvedValue(false);
      vi.spyOn(skrNameService, 'lookupSkrName').mockRejectedValue(new Error('boom'));

      expect((await signIn(env, createTestWallet())).user.skr_name).toBeNull();
    });
  });

  it('rejects forged signature with 401', async () => {
    const { env } = createTestEnv();
    const wallet = createTestWallet();
    const attacker = createTestWallet();

    const nonceRes = await app.request(
      '/api/auth/nonce',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet_address: wallet.publicKeyBase58 }),
      },
      env
    );
    const { nonce, sign_in_payload: payload } = (await nonceRes.json()) as {
      nonce: string;
      sign_in_payload: SiwsPayload;
    };

    const verifyRes = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          nonce,
          ...forgeSiws(wallet, attacker, payload),
        }),
      },
      env
    );
    expect(verifyRes.status).toBe(401);
  });

  it('registers push token and syncs debug-sgt only in development', async () => {
    const { env, kv } = createTestEnv();
    const wallet = createTestWallet();
    vi.spyOn(seekerClaims, 'resolveSeekerPerk').mockResolvedValue(false);

    const nonceRes = await app.request(
      '/api/auth/nonce',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet_address: wallet.publicKeyBase58 }),
      },
      env
    );
    const { nonce, sign_in_payload: payload } = (await nonceRes.json()) as {
      nonce: string;
      sign_in_payload: SiwsPayload;
    };
    const verifyRes = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          nonce,
          ...signSiws(wallet, payload),
        }),
      },
      env
    );
    const { token } = (await verifyRes.json()) as { token: string };

    // Push token requires JWT
    const unauthPush = await app.request(
      '/api/auth/push-token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expo_push_token: 'ExpoPushToken[abc]' }),
      },
      env
    );
    expect(unauthPush.status).toBe(401);

    // Valid push token persisted
    const okPush = await app.request(
      '/api/auth/push-token',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ expo_push_token: 'ExponentPushToken[test-device]' }),
      },
      env
    );
    expect(okPush.status).toBe(200);

    // Seed leaderboard cache and toggle debug-sgt on -> purges cache
    await kv.put('leaderboard:top50', JSON.stringify({ updated_at: Date.now(), entries: [] }), {
      expirationTtl: 60,
    });
    const debugOnRes = await app.request(
      '/api/auth/debug-sgt',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ enabled: true }),
      },
      env
    );
    expect(debugOnRes.status).toBe(200);
    const debugBody = (await debugOnRes.json()) as { user: { has_seeker_sgt: number } };
    expect(debugBody.user.has_seeker_sgt).toBe(1);
    expect(await kv.get('leaderboard:top50')).toBeNull();

    // Production rejects /debug-sgt with 403
    const prodEnv = { ...env, ENVIRONMENT: 'production' as const };
    const prodDebugRes = await app.request(
      '/api/auth/debug-sgt',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ enabled: true }),
      },
      prodEnv
    );
    expect(prodDebugRes.status).toBe(403);
  });

  describe('DELETE /api/auth/account', () => {
    const NOW = 1_700_000_000_000;

    async function seedPlayer(env: ReturnType<typeof createTestEnv>['env'], wallet: string) {
      await env.DB.prepare(
        `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at, skr_name)
         VALUES (?, 1, 2, 4, 900, 5, 3, ?, ?, 'captain.skr')`
      )
        .bind(wallet, NOW, NOW)
        .run();
      await env.DB.prepare(
        `INSERT INTO arcade_rounds (id, wallet_address, token_address, token_symbol, token_name, entry_close_price, next_close_price, user_guess, is_correct, credited, created_at, resolved_at)
         VALUES (?, ?, 'Tok', 'T', 'Token', 1.0, 1.2, 'PUMP', 1, 1, ?, ?)`
      )
        .bind(`round-${wallet}`, wallet, NOW, NOW + 5)
        .run();
      await env.DB.prepare(
        'INSERT INTO sgt_claims (mint, wallet_address, claimed_at) VALUES (?, ?, ?)'
      )
        .bind(`mint-${wallet}`, wallet, NOW)
        .run();
    }

    async function seedBet(
      env: ReturnType<typeof createTestEnv>['env'],
      wallet: string,
      sig: string,
      status: 'ACTIVE' | 'WON' | 'LOST',
      payoutState: 'SENT' | 'CONFIRMED' | null = null
    ) {
      await env.DB.prepare(
        `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at, payout_state)
         VALUES (?, ?, 'Tok', 'T', 'PUMP', 50000000, 1.0, ?, ?, 0, ?, ?, ?)`
      )
        .bind(`bet-${sig}`, wallet, sig, status, NOW, NOW + 60_000, payoutState)
        .run();
    }

    async function rowsFor(env: ReturnType<typeof createTestEnv>['env'], wallet: string) {
      const counts: Record<string, number> = {};
      for (const table of ['users', 'arcade_rounds', 'blitz_bets', 'sgt_claims']) {
        counts[table] = Number(
          await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE wallet_address = ?`)
            .bind(wallet)
            .first('n')
        );
      }
      return counts;
    }

    function deleteAccount(env: ReturnType<typeof createTestEnv>['env'], token?: string) {
      return app.request(
        '/api/auth/account',
        { method: 'DELETE', headers: token ? { Authorization: `Bearer ${token}` } : {} },
        env
      );
    }

    it('removes the player from every table and from the leaderboard', async () => {
      const { env, kv } = createTestEnv();
      const wallet = createTestWallet().publicKeyBase58;
      const other = createTestWallet().publicKeyBase58;
      await seedPlayer(env, wallet);
      await seedPlayer(env, other);
      await seedBet(env, wallet, 'sig-settled', 'WON', 'CONFIRMED');
      await seedBet(env, other, 'sig-other', 'LOST');
      await kv.put(`skr:${wallet}`, 'captain.skr');

      // The board is cached with the player on it
      const before = (await (await app.request('/api/leaderboard', {}, env)).json()) as {
        entries: Array<{ wallet_address: string }>;
      };
      expect(before.entries.map((e) => e.wallet_address)).toContain(wallet);

      const token = await signAuthJwt(env.JWT_SECRET, wallet, true);
      const res = await deleteAccount(env, token);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ deleted: true });

      expect(await rowsFor(env, wallet)).toEqual({
        users: 0,
        arcade_rounds: 0,
        blitz_bets: 0,
        sgt_claims: 0,
      });
      expect(await kv.get(`skr:${wallet}`)).toBeNull();

      const after = (await (await app.request('/api/leaderboard', {}, env)).json()) as {
        entries: Array<{ wallet_address: string }>;
      };
      expect(after.entries.map((e) => e.wallet_address)).toEqual([other]);
      // Nobody else's data is touched
      expect(await rowsFor(env, other)).toEqual({
        users: 1,
        arcade_rounds: 1,
        blitz_bets: 1,
        sgt_claims: 1,
      });
    });

    it.each([
      ['an ACTIVE bet', 'ACTIVE', null],
      ['a payout still in flight', 'WON', 'SENT'],
    ] as const)('answers 409 with %s and leaves every row', async (_label, status, payoutState) => {
      const { env } = createTestEnv();
      const wallet = createTestWallet().publicKeyBase58;
      await seedPlayer(env, wallet);
      await seedBet(env, wallet, 'sig-old', 'LOST');
      await seedBet(env, wallet, 'sig-open', status, payoutState);

      const token = await signAuthJwt(env.JWT_SECRET, wallet, false);
      const res = await deleteAccount(env, token);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'A round is still being settled' });
      expect(await rowsFor(env, wallet)).toEqual({
        users: 1,
        arcade_rounds: 1,
        blitz_bets: 2,
        sgt_claims: 1,
      });
    });

    it('answers 401 without a token', async () => {
      const { env } = createTestEnv();
      expect((await deleteAccount(env)).status).toBe(401);
    });

    it('is a no-op success for a wallet with nothing stored', async () => {
      const { env } = createTestEnv();
      const token = await signAuthJwt(env.JWT_SECRET, createTestWallet().publicKeyBase58, false);
      const res = await deleteAccount(env, token);
      expect(res.status).toBe(200);
    });

    it('a wager settled before the deletion cannot be registered again afterwards', async () => {
      const { env } = createTestEnv();
      const wallet = createTestWallet().publicKeyBase58;
      await seedPlayer(env, wallet);
      await seedBet(env, wallet, 'sig-already-paid', 'WON', 'CONFIRMED');
      const token = await signAuthJwt(env.JWT_SECRET, wallet, false);
      expect((await deleteAccount(env, token)).status).toBe(200);

      // The transaction is still on-chain and would pass verification on its own
      const verify = vi.spyOn(solanaService, 'verifyBlitzWagerTransaction').mockResolvedValue();
      const res = await app.request(
        '/api/blitz/bet',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            token_address: 'So11111111111111111111111111111111111111112',
            token_symbol: 'SOL',
            direction: 'PUMP',
            bet_tx_sig: 'sig-already-paid',
          }),
        },
        env
      );
      expect(res.status).toBe(409);
      expect(verify).not.toHaveBeenCalled();
      expect(await rowsFor(env, wallet)).toMatchObject({ blitz_bets: 0 });
    });
  });

  it('updates and clears captain_name via POST /api/auth/profile and propagates to leaderboard', async () => {
    const { env, kv } = createTestEnv();
    const wallet = createTestWallet();
    vi.spyOn(seekerClaims, 'resolveSeekerPerk').mockResolvedValue(false);
    vi.spyOn(skrNameService, 'lookupSkrName').mockResolvedValue(undefined);

    const nonceRes = await app.request(
      '/api/auth/nonce',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet_address: wallet.publicKeyBase58 }),
      },
      env
    );
    const { nonce, sign_in_payload: payload } = (await nonceRes.json()) as {
      nonce: string;
      sign_in_payload: SiwsPayload;
    };
    const verifyRes = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          nonce,
          ...signSiws(wallet, payload),
        }),
      },
      env
    );
    expect(verifyRes.status).toBe(200);
    const { token } = (await verifyRes.json()) as { token: string };

    // Reject too-short name
    const badRes = await app.request(
      '/api/auth/profile',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ captain_name: 'X' }),
      },
      env
    );
    expect(badRes.status).toBe(400);

    // Save valid captain name & invalidate leaderboard cache
    await kv.put('leaderboard:top50', JSON.stringify({ updated_at: Date.now(), entries: [] }), {
      expirationTtl: 60,
    });
    const okRes = await app.request(
      '/api/auth/profile',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ captain_name: '  Captain   Luffy.sol  ' }),
      },
      env
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { user: { captain_name: string | null } };
    expect(okBody.user.captain_name).toBe('Captain Luffy.sol');
    expect(await kv.get('leaderboard:top50')).toBeNull();

    // Appears on leaderboard
    const boardRes = await app.request('/api/leaderboard', { method: 'GET' }, env);
    expect(boardRes.status).toBe(200);
    const board = (await boardRes.json()) as { entries: { captain_name: string | null }[] };
    expect(board.entries[0]?.captain_name).toBe('Captain Luffy.sol');

    // Empty string clears back to null
    const clearRes = await app.request(
      '/api/auth/profile',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ captain_name: '   ' }),
      },
      env
    );
    expect(clearRes.status).toBe(200);
    const clearBody = (await clearRes.json()) as { user: { captain_name: string | null } };
    expect(clearBody.user.captain_name).toBeNull();
  });
});
