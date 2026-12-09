import { describe, expect, it } from 'vitest';
import { app } from '../../src/index';
import { signAuthJwt } from '../../src/middleware/auth';
import { createTestEnv, createTestWallet } from '../helpers/testEnv';

describe('Leaderboard Routes', () => {
  it('returns top 50 leaderboard with 60s KV cache and accurate caller_rank', async () => {
    const { env, kv } = createTestEnv();
    const now = Date.now();

    const wallets: string[] = [];
    for (let i = 0; i < 55; i++) {
      const addr = createTestWallet().publicKeyBase58;
      wallets.push(addr);
      const pts = (55 - i) * 100;
      await env.DB.prepare(
        `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(addr, i % 2, 1, 3, pts, 5, 2, now + i, now)
        .run();
    }

    // Unauthenticated request -> caller_rank is null, max 50 entries
    const pubRes = await app.request('/api/leaderboard', {}, env);
    expect(pubRes.status).toBe(200);
    const pubBody = (await pubRes.json()) as any;
    expect(pubBody.entries).toHaveLength(50);
    expect(pubBody.entries[0].rank).toBe(1);
    expect(pubBody.entries[0].total_points).toBe(5500);
    expect(pubBody.caller_rank).toBeNull();
    expect(await kv.get('leaderboard:top50')).not.toBeNull();

    // Authenticated user outside top 50 (rank 53)
    const token53 = await signAuthJwt(env.JWT_SECRET, wallets[52], false);
    const authRes = await app.request(
      '/api/leaderboard',
      { headers: { Authorization: `Bearer ${token53}` } },
      env
    );
    expect(authRes.status).toBe(200);
    const authBody = (await authRes.json()) as any;
    expect(authBody.caller_rank).not.toBeNull();
    expect(authBody.caller_rank.wallet_address).toBe(wallets[52]);
    expect(authBody.caller_rank.rank).toBe(53);
  });

  it('reconciles MWA-signed guest arcade rounds chronologically and rejects duplicate/tampered submissions', async () => {
    const { env, kv } = createTestEnv();
    const wallet = createTestWallet();
    const otherWallet = createTestWallet();
    const now = Date.now();

    await env.DB.prepare(
      `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at)
       VALUES (?, 1, 0, 1, 100, 1, 0, ?, ?)`
    )
      .bind(wallet.publicKeyBase58, now, now)
      .run();

    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, true);

    // Seed 3 resolved guest rounds: win (t+1), win (t+2), loss (t+3) -> max streak 2, then 0; 2 wins * 100 = 200 pts
    await env.DB.prepare(
      `INSERT INTO arcade_rounds (id, wallet_address, token_address, token_symbol, token_name, entry_close_price, next_close_price, user_guess, is_correct, credited, created_at, resolved_at)
       VALUES
         ('r1', NULL, 'Tok1', 'T1', 'Token 1', 1.0, 1.2, 'PUMP', 1, 0, ?, ?),
         ('r2', NULL, 'Tok2', 'T2', 'Token 2', 1.0, 1.3, 'PUMP', 1, 0, ?, ?),
         ('r3', NULL, 'Tok3', 'T3', 'Token 3', 1.0, 1.4, 'DUMP', 0, 0, ?, ?)`
    )
      .bind(now + 1, now + 10, now + 2, now + 20, now + 3, now + 30)
      .run();

    // 1. Duplicate round_ids rejected with 400
    const dupMsg = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:r1,r1`;
    const dupRes = await app.request(
      '/api/leaderboard/submit',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          round_ids: ['r1', 'r1'],
          message: dupMsg,
          signature: wallet.signMessage(dupMsg),
        }),
      },
      env
    );
    expect(dupRes.status).toBe(400);

    // 2. Invalid signature rejected with 401
    const validRoundIds = ['r1', 'r2', 'r3'];
    const expectedMsg = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:${validRoundIds.join(',')}`;
    const forgedRes = await app.request(
      '/api/leaderboard/submit',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          round_ids: validRoundIds,
          message: expectedMsg,
          signature: otherWallet.signMessage(expectedMsg),
        }),
      },
      env
    );
    expect(forgedRes.status).toBe(401);

    // 3. Valid MWA-signed submission succeeds and purges leaderboard:top50
    await kv.put('leaderboard:top50', JSON.stringify({ updated_at: now, entries: [] }), {
      expirationTtl: 60,
    });
    const okRes = await app.request(
      '/api/leaderboard/submit',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          round_ids: validRoundIds,
          message: expectedMsg,
          signature: wallet.signMessage(expectedMsg),
        }),
      },
      env
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as any;
    expect(okBody).toEqual({
      points_credited: 200,
      rounds_credited: 3,
      total_points: 300,
      best_streak: 2,
      rank: 1,
    });
    expect(await kv.get('leaderboard:top50')).toBeNull();

    // 4. Resubmitting already-credited round_ids rejected with 400
    const resubmitRes = await app.request(
      '/api/leaderboard/submit',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          round_ids: validRoundIds,
          message: expectedMsg,
          signature: wallet.signMessage(expectedMsg),
        }),
      },
      env
    );
    expect(resubmitRes.status).toBe(400);
  });
});
