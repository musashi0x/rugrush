import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import { signAuthJwt } from '../src/middleware/auth';
import * as coingeckoService from '../src/services/coingecko';
import { createTestEnv, createTestWallet } from './helpers/testEnv';

describe('Black-box Acceptance Checks (SPEC.md Contracts)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('serves /health status payload', async () => {
    const { env } = createTestEnv();
    const res = await app.request('/health', {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: 'rugrush-api' });
  });

  it('validates /api/blitz/price/:address (200 on valid Solana mint, 400 on invalid address)', async () => {
    const { env } = createTestEnv();
    const tokenAddr = createTestWallet().publicKeyBase58;

    const badRes = await app.request('/api/blitz/price/not-a-solana-address', {}, env);
    expect(badRes.status).toBe(400);

    vi.spyOn(coingeckoService, 'getLivePrice').mockResolvedValueOnce({
      token_address: tokenAddr,
      price_usd: 0.0042,
      updated_at: 1_700_000_000_000,
    });

    const okRes = await app.request(`/api/blitz/price/${tokenAddr}`, {}, env);
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      token_address: tokenAddr,
      price_usd: 0.0042,
      updated_at: 1_700_000_000_000,
    });
  });

  it('enforces /api/blitz/settle/:betId ownership (403) and unknown bet (404)', async () => {
    const { env } = createTestEnv();
    const owner = createTestWallet();
    const intruder = createTestWallet();
    const tokenAddr = createTestWallet().publicKeyBase58;
    const now = Date.now();

    await env.DB.prepare(
      `INSERT INTO users (wallet_address, created_at, updated_at) VALUES (?, ?, ?), (?, ?, ?)`
    )
      .bind(owner.publicKeyBase58, now, now, intruder.publicKeyBase58, now, now)
      .run();

    await env.DB.prepare(
      `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at)
       VALUES (?, ?, ?, 'BONK', 'PUMP', 50000000, 1.0, 'sig-owner-only', 'ACTIVE', 0, ?, ?)`
    )
      .bind('bet-owned', owner.publicKeyBase58, tokenAddr, now - 70_000, now - 10_000)
      .run();

    const intruderToken = await signAuthJwt(env.JWT_SECRET, intruder.publicKeyBase58, false);

    const notFoundRes = await app.request(
      '/api/blitz/settle/nonexistent-bet',
      { method: 'POST', headers: { Authorization: `Bearer ${intruderToken}` } },
      env
    );
    expect(notFoundRes.status).toBe(404);

    const forbiddenRes = await app.request(
      '/api/blitz/settle/bet-owned',
      { method: 'POST', headers: { Authorization: `Bearer ${intruderToken}` } },
      env
    );
    expect(forbiddenRes.status).toBe(403);
  });

  it('rejects malformed push token (400), unknown arcade round (404), and a guest-round claim (410)', async () => {
    const { env } = createTestEnv();
    const wallet = createTestWallet();
    const now = Date.now();

    await env.DB.prepare(
      `INSERT INTO users (wallet_address, created_at, updated_at) VALUES (?, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, now, now)
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, false);

    const badPushRes = await app.request(
      '/api/auth/push-token',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ expo_push_token: 'not-an-expo-token' }),
      },
      env
    );
    expect(badPushRes.status).toBe(400);

    const unknownRoundRes = await app.request(
      '/api/arcade/guess',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ round_id: 'missing-round-id', direction: 'PUMP' }),
      },
      env
    );
    expect(unknownRoundRes.status).toBe(404);

    const sessionId = '11111111-2222-4333-8444-555555555555';
    const tamperedMessage = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:99999999-2222-4333-8444-555555555555`;
    const tamperedSubmitRes = await app.request(
      '/api/leaderboard/submit',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          session_id: sessionId,
          message: tamperedMessage,
          signature: wallet.signMessage(tamperedMessage),
        }),
      },
      env
    );
    // Guest rounds are practice now: there is nothing left to claim, signed correctly or not
    expect(tamperedSubmitRes.status).toBe(410);
  });
});
