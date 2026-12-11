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

  it('returns skr_name on leaderboard entries and the caller row', async () => {
    const { env } = createTestEnv();
    const now = Date.now();
    const named = createTestWallet().publicKeyBase58;
    const plain = createTestWallet().publicKeyBase58;
    const outsider = createTestWallet().publicKeyBase58;
    const insert = (addr: string, points: number, skrName: string | null, createdAt: number) =>
      env.DB.prepare(
        `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at, skr_name)
         VALUES (?, 0, 0, 0, ?, 0, 0, ?, ?, ?)`
      )
        .bind(addr, points, createdAt, now, skrName)
        .run();
    await insert(named, 900, 'captain.skr', now);
    await insert(plain, 800, null, now + 1);
    // 49 more players push `outsider` out of the cached top 50
    for (let i = 0; i < 49; i++) {
      await insert(createTestWallet().publicKeyBase58, 700 - i, null, now + 2 + i);
    }
    await insert(outsider, 1, 'deckhand.skr', now + 100);

    const token = await signAuthJwt(env.JWT_SECRET, outsider, false);
    const res = await app.request(
      '/api/leaderboard',
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    const body = (await res.json()) as any;

    expect(body.entries[0]).toMatchObject({ wallet_address: named, skr_name: 'captain.skr' });
    expect(body.entries[1]).toMatchObject({ wallet_address: plain, skr_name: null });
    expect(body.caller_rank).toMatchObject({ wallet_address: outsider, skr_name: 'deckhand.skr' });
  });

  describe('streak board', () => {
    const insertUser = (
      env: ReturnType<typeof createTestEnv>['env'],
      addr: string,
      row: { best: number; current: number; points: number; createdAt: number }
    ) =>
      env.DB.prepare(
        `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at)
         VALUES (?, 0, ?, ?, ?, 0, 0, ?, ?)`
      )
        .bind(addr, row.current, row.best, row.points, row.createdAt, row.createdAt)
        .run();

    it('ranks captains by best streak, then the streak they are on, then bounty, and leaves out those with none', async () => {
      const { env } = createTestEnv();
      const now = Date.now();
      const [rich, longest, onARun, tiedPoorer, never] = Array.from(
        { length: 5 },
        () => createTestWallet().publicKeyBase58
      );
      await insertUser(env, rich, { best: 2, current: 0, points: 9000, createdAt: now });
      await insertUser(env, longest, { best: 9, current: 0, points: 100, createdAt: now + 1 });
      await insertUser(env, onARun, { best: 5, current: 5, points: 300, createdAt: now + 2 });
      await insertUser(env, tiedPoorer, { best: 5, current: 0, points: 800, createdAt: now + 3 });
      await insertUser(env, never, { best: 0, current: 0, points: 50, createdAt: now + 4 });

      const res = await app.request('/api/leaderboard', {}, env);
      const body = (await res.json()) as any;

      expect(body.entries[0].wallet_address).toBe(rich);
      expect(
        body.streak_entries.map((e: any) => [e.rank, e.wallet_address, e.best_streak])
      ).toEqual([
        [1, longest, 9],
        [2, onARun, 5],
        [3, tiedPoorer, 5],
        [4, rich, 2],
      ]);
      expect(body.caller_streak_rank).toBeNull();
    });

    it("gives the caller's place on the streak board, inside or outside its top 50", async () => {
      const { env } = createTestEnv();
      const now = Date.now();
      const wallets: string[] = [];
      for (let i = 0; i < 55; i++) {
        const addr = createTestWallet().publicKeyBase58;
        wallets.push(addr);
        // The longer the streak, the smaller the bounty: the two boards run in opposite orders
        await insertUser(env, addr, { best: 60 - i, current: 0, points: i * 10, createdAt: now + i });
      }
      const fresh = createTestWallet().publicKeyBase58;
      await insertUser(env, fresh, { best: 0, current: 0, points: 5, createdAt: now + 99 });

      const rankFor = async (wallet: string) => {
        const token = await signAuthJwt(env.JWT_SECRET, wallet, false);
        const res = await app.request(
          '/api/leaderboard',
          { headers: { Authorization: `Bearer ${token}` } },
          env
        );
        return ((await res.json()) as any).caller_streak_rank;
      };

      const publicBody = (await (await app.request('/api/leaderboard', {}, env)).json()) as any;
      expect(publicBody.streak_entries).toHaveLength(50);
      expect(await rankFor(wallets[2])).toBe(3);
      expect(await rankFor(wallets[52])).toBe(53);
      // No streak yet, no place on this board
      expect(await rankFor(fresh)).toBeNull();
    });

    it('rebuilds a cached board that was saved before streaks were added', async () => {
      const { env, kv } = createTestEnv();
      const now = Date.now();
      const captain = createTestWallet().publicKeyBase58;
      await insertUser(env, captain, { best: 4, current: 1, points: 10, createdAt: now });
      await kv.put('leaderboard:top50', JSON.stringify({ updated_at: now, entries: [] }));

      const body = (await (await app.request('/api/leaderboard', {}, env)).json()) as any;
      expect(body.streak_entries).toHaveLength(1);
      expect(body.entries).toHaveLength(1);
    });
  });

  describe('POST /api/leaderboard/submit (guest session credit)', () => {
    const SESSION = '11111111-2222-4333-8444-555555555555';
    const OTHER_SESSION = '99999999-2222-4333-8444-555555555555';

    async function seedSubmitUser(env: ReturnType<typeof createTestEnv>['env'], hasSgt: boolean) {
      const wallet = createTestWallet();
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at)
         VALUES (?, ?, 0, 1, 100, 1, 0, ?, ?)`
      )
        .bind(wallet.publicKeyBase58, hasSgt ? 1 : 0, now, now)
        .run();
      const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, hasSgt);
      return { wallet, token };
    }

    async function seedRound(
      env: ReturnType<typeof createTestEnv>['env'],
      id: string,
      sessionId: string,
      opts: { correct: boolean; at: number; guessed?: boolean; wallet?: string | null }
    ) {
      const guessed = opts.guessed ?? true;
      await env.DB.prepare(
        `INSERT INTO arcade_rounds (id, wallet_address, token_address, token_symbol, token_name, entry_close_price, next_close_price, user_guess, is_correct, credited, created_at, resolved_at, session_id)
         VALUES (?, ?, 'Tok', 'T', 'Token', 1.0, 1.2, ?, ?, 0, ?, ?, ?)`
      )
        .bind(
          id,
          opts.wallet ?? null,
          guessed ? 'PUMP' : null,
          guessed ? (opts.correct ? 1 : 0) : null,
          opts.at,
          guessed ? opts.at + 5 : null,
          sessionId
        )
        .run();
    }

    function submit(
      env: ReturnType<typeof createTestEnv>['env'],
      token: string,
      body: Record<string, unknown>
    ) {
      return app.request(
        '/api/leaderboard/submit',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
        },
        env
      );
    }

    it('credits every played round of the session, wins and losses, in play order', async () => {
      const { env, kv } = createTestEnv();
      const { wallet, token } = await seedSubmitUser(env, true);
      const otherWallet = createTestWallet();
      const now = Date.now();

      // win, win, loss, plus one round the guest never answered (must be ignored)
      await seedRound(env, 'r1', SESSION, { correct: true, at: now + 1 });
      await seedRound(env, 'r2', SESSION, { correct: true, at: now + 2 });
      await seedRound(env, 'r3', SESSION, { correct: false, at: now + 3 });
      await seedRound(env, 'r4', SESSION, { correct: false, at: now + 4, guessed: false });

      const message = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:${SESSION}`;

      // A signature from another key is rejected
      const forged = await submit(env, token, {
        session_id: SESSION,
        message,
        signature: otherWallet.signMessage(message),
      });
      expect(forged.status).toBe(401);

      // A message that names a different session is rejected
      const tampered = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:${OTHER_SESSION}`;
      const mismatch = await submit(env, token, {
        session_id: SESSION,
        message: tampered,
        signature: wallet.signMessage(tampered),
      });
      expect(mismatch.status).toBe(400);

      await kv.put('leaderboard:top50', JSON.stringify({ updated_at: now, entries: [] }), {
        expirationTtl: 60,
      });

      const ok = await submit(env, token, {
        session_id: SESSION,
        message,
        signature: wallet.signMessage(message),
      });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({
        points_credited: 200, // 2 wins x 50 x 2 (SGT)
        rounds_credited: 3,
        wins_credited: 2,
        losses_credited: 1,
        total_points: 300,
        current_streak: 0, // the loss came last
        best_streak: 2,
        rank: 1,
      });
      expect(await kv.get('leaderboard:top50')).toBeNull();

      const user = await env.DB.prepare('SELECT wins, losses FROM users WHERE wallet_address = ?')
        .bind(wallet.publicKeyBase58)
        .first<{ wins: number; losses: number }>();
      expect(user).toEqual({ wins: 3, losses: 1 });

      const unanswered = await env.DB.prepare('SELECT credited FROM arcade_rounds WHERE id = ?')
        .bind('r4')
        .first<{ credited: number }>();
      expect(unanswered?.credited).toBe(0);

      // The same session cannot be credited twice
      const again = await submit(env, token, {
        session_id: SESSION,
        message,
        signature: wallet.signMessage(message),
      });
      expect(again.status).toBe(409);
    });

    it('rejects the old round_ids payload, unknown sessions and sessions owned by another wallet', async () => {
      const { env } = createTestEnv();
      const { wallet, token } = await seedSubmitUser(env, false);
      const stranger = createTestWallet();
      const now = Date.now();

      await seedRound(env, 'mine', SESSION, { correct: true, at: now });
      await seedRound(env, 'theirs', OTHER_SESSION, {
        correct: true,
        at: now,
        wallet: stranger.publicKeyBase58,
      });

      const legacyMsg = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:mine`;
      const legacy = await submit(env, token, {
        round_ids: ['mine'],
        message: legacyMsg,
        signature: wallet.signMessage(legacyMsg),
      });
      expect(legacy.status).toBe(400);

      const emptySession = '00000000-2222-4333-8444-555555555555';
      const emptyMsg = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:${emptySession}`;
      const empty = await submit(env, token, {
        session_id: emptySession,
        message: emptyMsg,
        signature: wallet.signMessage(emptyMsg),
      });
      expect(empty.status).toBe(400);

      const otherMsg = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:${OTHER_SESSION}`;
      const other = await submit(env, token, {
        session_id: OTHER_SESSION,
        message: otherMsg,
        signature: wallet.signMessage(otherMsg),
      });
      expect(other.status).toBe(400);

      const user = await env.DB.prepare('SELECT total_points FROM users WHERE wallet_address = ?')
        .bind(wallet.publicKeyBase58)
        .first<{ total_points: number }>();
      expect(user?.total_points).toBe(100);
    });

    it('lets a wallet claim only one guest session per cooldown window', async () => {
      const { env } = createTestEnv();
      const { wallet, token } = await seedSubmitUser(env, false);
      const now = Date.now();

      await seedRound(env, 'a1', SESSION, { correct: true, at: now });
      await seedRound(env, 'b1', OTHER_SESSION, { correct: true, at: now + 1 });

      const firstMsg = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:${SESSION}`;
      const first = await submit(env, token, {
        session_id: SESSION,
        message: firstMsg,
        signature: wallet.signMessage(firstMsg),
      });
      expect(first.status).toBe(200);

      const secondMsg = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:${OTHER_SESSION}`;
      const second = await submit(env, token, {
        session_id: OTHER_SESSION,
        message: secondMsg,
        signature: wallet.signMessage(secondMsg),
      });
      expect(second.status).toBe(429);

      const user = await env.DB.prepare('SELECT total_points FROM users WHERE wallet_address = ?')
        .bind(wallet.publicKeyBase58)
        .first<{ total_points: number }>();
      expect(user?.total_points).toBe(150);
    });
  });
});
