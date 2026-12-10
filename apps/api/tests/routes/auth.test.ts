import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/index';
import * as solanaService from '../../src/services/solana';
import { createTestEnv, createTestWallet } from '../helpers/testEnv';

describe('Auth Routes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('issues a single-use nonce and authenticates valid Ed25519 SIWS signature with SGT persistence', async () => {
    const { env, kv } = createTestEnv();
    const wallet = createTestWallet();
    vi.spyOn(solanaService, 'checkSeekerSgtOwnership').mockResolvedValueOnce(true);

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
    };
    expect(nonceBody.nonce).toBeTruthy();
    expect(nonceBody.statement).toContain('Sign in to RugRush Arcade');

    // 3. Verify valid signature
    const sig = wallet.signMessage(`Sign in to RugRush Arcade: ${nonceBody.nonce}`);
    const verifyRes = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          signature: sig,
          nonce: nonceBody.nonce,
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
          signature: sig,
          nonce: nonceBody.nonce,
        }),
      },
      env
    );
    expect(replayRes.status).toBe(401);

    // 5. Expired nonce rejected with 401
    await kv.put(
      `nonce:${wallet.publicKeyBase58}:expired123`,
      JSON.stringify({ issued_at: Date.now() - 350_000, statement: nonceBody.statement }),
      { expirationTtl: 300 }
    );
    const expiredRes = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          signature: wallet.signMessage('Sign in to RugRush Arcade: expired123'),
          nonce: 'expired123',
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
    vi.spyOn(solanaService, 'checkSeekerSgtOwnership').mockResolvedValue(false);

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
    const { nonce } = (await nonceRes.json()) as { nonce: string };
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);

    const message = `Sign in to RugRush Arcade: ${nonce}`;

    // Claiming to be `wallet` with someone else's signature fails and does not burn the nonce
    const forged = await post('/api/auth/verify', {
      wallet_address: wallet.publicKeyBase58,
      signature: attacker.signMessage(message),
      nonce,
    });
    expect(forged.status).toBe(401);

    const ok = await post('/api/auth/verify', {
      wallet_address: wallet.publicKeyBase58,
      signature: wallet.signMessage(message),
      nonce,
    });
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as { token: string; user: { wallet_address: string } };
    expect(okBody.token).toBeTruthy();
    expect(okBody.user.wallet_address).toBe(wallet.publicKeyBase58);

    // Single use: neither the same wallet nor another one can redeem it again
    const replay = await post('/api/auth/verify', {
      wallet_address: wallet.publicKeyBase58,
      signature: wallet.signMessage(message),
      nonce,
    });
    expect(replay.status).toBe(401);
    const hijack = await post('/api/auth/verify', {
      wallet_address: attacker.publicKeyBase58,
      signature: attacker.signMessage(message),
      nonce,
    });
    expect(hijack.status).toBe(401);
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
    const { nonce } = (await nonceRes.json()) as { nonce: string };
    const forgedSig = attacker.signMessage(`Sign in to RugRush Arcade: ${nonce}`);

    const verifyRes = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          signature: forgedSig,
          nonce,
        }),
      },
      env
    );
    expect(verifyRes.status).toBe(401);
  });

  it('registers push token and syncs debug-sgt only in development', async () => {
    const { env, kv } = createTestEnv();
    const wallet = createTestWallet();
    vi.spyOn(solanaService, 'checkSeekerSgtOwnership').mockResolvedValue(false);

    const nonceRes = await app.request(
      '/api/auth/nonce',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet_address: wallet.publicKeyBase58 }),
      },
      env
    );
    const { nonce } = (await nonceRes.json()) as { nonce: string };
    const verifyRes = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          signature: wallet.signMessage(`Sign in to RugRush Arcade: ${nonce}`),
          nonce,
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

  it('updates and clears captain_name via POST /api/auth/profile and propagates to leaderboard', async () => {
    const { env, kv } = createTestEnv();
    const wallet = createTestWallet();
    vi.spyOn(solanaService, 'checkSeekerSgtOwnership').mockResolvedValue(false);

    const nonceRes = await app.request(
      '/api/auth/nonce',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet_address: wallet.publicKeyBase58 }),
      },
      env
    );
    const { nonce } = (await nonceRes.json()) as { nonce: string };
    const verifyRes = await app.request(
      '/api/auth/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet_address: wallet.publicKeyBase58,
          signature: wallet.signMessage(`Sign in to RugRush Arcade: ${nonce}`),
          nonce,
        }),
      },
      env
    );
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
