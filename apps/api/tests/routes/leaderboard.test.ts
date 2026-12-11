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
});
