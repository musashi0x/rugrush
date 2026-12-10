import { SystemProgram } from '@solana/web3.js';
import bs58 from 'bs58';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import { signAuthJwt, verifyAuthJwt } from '../src/middleware/auth';
import * as coingeckoService from '../src/services/coingecko';
import * as notificationsService from '../src/services/notifications';
import * as seekerClaims from '../src/services/seekerClaims';
import * as solanaService from '../src/services/solana';
import { createTestEnv, createTestWallet, signSiws, type SiwsPayload } from './helpers/testEnv';

describe('Gate 2 Empirical Challenger Probes', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  async function seedUser(
    env: ReturnType<typeof createTestEnv>['env'],
    options?: { hasSgt?: boolean; points?: number; streak?: number }
  ) {
    const wallet = createTestWallet();
    const now = Date.now();
    const hasSgt = options?.hasSgt ?? false;
    await env.DB.prepare(
      `INSERT INTO users (wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)`
    )
      .bind(
        wallet.publicKeyBase58,
        hasSgt ? 1 : 0,
        options?.streak ?? 0,
        options?.streak ?? 0,
        options?.points ?? 0,
        now,
        now
      )
      .run();
    const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, hasSgt);
    return { wallet, token };
  }

  describe('1. Concurrency & Race Conditions', () => {
    it('executes Vault payout at most ONCE when two POST /api/blitz/settle/:betId requests fire simultaneously via Promise.all', async () => {
      const { env } = createTestEnv();
      const { wallet, token } = await seedUser(env, { hasSgt: false });
      const tokenAddr = createTestWallet().publicKeyBase58;
      const now = Date.now();

      await env.DB.prepare(
        `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at)
         VALUES (?, ?, ?, ?, 'PUMP', 50000000, 1.0, 'sig-race-settle', 'ACTIVE', 0, ?, ?)`
      )
        .bind('bet-race-1', wallet.publicKeyBase58, tokenAddr, 'BONK', now - 70_000, now - 10_000)
        .run();

      vi.spyOn(coingeckoService, 'getSettlementPrice').mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 15));
        return { price_usd: 1.5, updated_at: Date.now() };
      });

      const transferSpy = vi
        .spyOn(solanaService, 'prepareVaultTransfer')
        .mockImplementation(async () => {
          await new Promise((r) => setTimeout(r, 15));
          const signature = `PayoutSig-${Math.random()}`;
          return { signature, rawTxBase64: `raw:${signature}`, lastValidBlockHeight: 1_000 };
        });
      const broadcastSpy = vi
        .spyOn(solanaService, 'broadcastVaultTransfer')
        .mockResolvedValue(true);
      vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('pending');

      vi.spyOn(notificationsService, 'sendBlitzSettlementNotification').mockResolvedValue({
        ok: true,
        sent: 1,
      });

      const [res1, res2] = await Promise.all([
        app.request(
          '/api/blitz/settle/bet-race-1',
          { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
          env
        ),
        app.request(
          '/api/blitz/settle/bet-race-1',
          { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
          env
        ),
      ]);

      const statuses = [res1.status, res2.status].sort();
      expect(statuses.every((s) => s === 200 || s === 409)).toBe(true);
      expect(statuses).toContain(200);

      // Critical invariant: exactly one payout is signed and exactly one is put on the wire
      expect(transferSpy).toHaveBeenCalledTimes(1);
      expect(broadcastSpy).toHaveBeenCalledTimes(1);

      const userRow = await env.DB.prepare(
        'SELECT total_points, wins FROM users WHERE wallet_address = ?'
      )
        .bind(wallet.publicKeyBase58)
        .first<{ total_points: number; wins: number }>();
      expect(userRow?.total_points).toBe(100);
      expect(userRow?.wins).toBe(1);
    });

    it('executes Vault payout at most ONCE under realistic async KV latency when two POST /api/blitz/settle/:betId requests fire concurrently', async () => {
      const { env, kv } = createTestEnv();
      const { wallet, token } = await seedUser(env, { hasSgt: false });
      const tokenAddr = createTestWallet().publicKeyBase58;
      const now = Date.now();

      // Simulate real Cloudflare KV async network I/O on get/put
      const origGet = kv.get.bind(kv);
      const origPut = kv.put.bind(kv);
      vi.spyOn(kv, 'get').mockImplementation(async (key: string) => {
        await new Promise((r) => setTimeout(r, 10));
        return origGet(key);
      });
      vi.spyOn(kv, 'put').mockImplementation(async (key: string, val: string, opts?: any) => {
        await new Promise((r) => setTimeout(r, 10));
        return origPut(key, val, opts);
      });

      await env.DB.prepare(
        `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction, amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at)
         VALUES (?, ?, ?, ?, 'PUMP', 50000000, 1.0, 'sig-race-kv-io', 'ACTIVE', 0, ?, ?)`
      )
        .bind('bet-race-kv', wallet.publicKeyBase58, tokenAddr, 'BONK', now - 70_000, now - 10_000)
        .run();

      vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValue({
        price_usd: 1.5,
        updated_at: Date.now(),
      });

      const transferSpy = vi
        .spyOn(solanaService, 'prepareVaultTransfer')
        .mockImplementation(async () => {
          await new Promise((r) => setTimeout(r, 15));
          const signature = `PayoutSig-${Math.random()}`;
          return { signature, rawTxBase64: `raw:${signature}`, lastValidBlockHeight: 1_000 };
        });
      const broadcastSpy = vi
        .spyOn(solanaService, 'broadcastVaultTransfer')
        .mockResolvedValue(true);
      vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('pending');

      vi.spyOn(notificationsService, 'sendBlitzSettlementNotification').mockResolvedValue({
        ok: true,
        sent: 1,
      });

      const [res1, res2] = await Promise.all([
        app.request(
          '/api/blitz/settle/bet-race-kv',
          { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
          env
        ),
        app.request(
          '/api/blitz/settle/bet-race-kv',
          { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
          env
        ),
      ]);

      const statuses = [res1.status, res2.status].sort();
      expect(statuses.every((s) => s === 200 || s === 409)).toBe(true);
      expect(statuses).toContain(200);

      // Critical invariant: exactly one payout is signed and exactly one is put on the wire
      expect(transferSpy).toHaveBeenCalledTimes(1);
      expect(broadcastSpy).toHaveBeenCalledTimes(1);
    });

    it('resolves and credits at most ONCE when POST /api/arcade/guess fires concurrently twice for the same round_id', async () => {
      const { env } = createTestEnv();
      const { wallet, token } = await seedUser(env, { hasSgt: false });
      const now = Date.now();

      await env.DB.prepare(
        `INSERT INTO arcade_rounds (id, wallet_address, token_address, token_symbol, token_name, entry_close_price, next_close_price, credited, created_at)
         VALUES ('round-race-1', ?, 'TokAddr', 'BONK', 'Bonk', 1.0, 1.25, 0, ?)`
      )
        .bind(wallet.publicKeyBase58, now)
        .run();

      const [res1, res2] = await Promise.all([
        app.request(
          '/api/arcade/guess',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ round_id: 'round-race-1', direction: 'PUMP' }),
          },
          env
        ),
        app.request(
          '/api/arcade/guess',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ round_id: 'round-race-1', direction: 'PUMP' }),
          },
          env
        ),
      ]);

      // The loser is turned away by the atomic claim (409) or by the cooldown (429), whichever it meets first
      const submitStatuses = [res1.status, res2.status].sort();
      expect(submitStatuses[0]).toBe(200);
      expect([409, 429]).toContain(submitStatuses[1]);

      const userRow = await env.DB.prepare(
        'SELECT total_points, wins, current_streak FROM users WHERE wallet_address = ?'
      )
        .bind(wallet.publicKeyBase58)
        .first<{ total_points: number; wins: number; current_streak: number }>();
      expect(userRow?.total_points).toBe(63); // 50 * 1x * 1.25 (Snap Call within 3s)
      expect(userRow?.wins).toBe(1);
      expect(userRow?.current_streak).toBe(1);
    });

    it('allows single-use SIWS nonce at most ONCE when POST /api/auth/verify fires concurrently twice', async () => {
      const { env } = createTestEnv();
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
      const { nonce, sign_in_payload: signInPayload } = (await nonceRes.json()) as {
        nonce: string;
        sign_in_payload: SiwsPayload;
      };

      const payload = JSON.stringify({
        wallet_address: wallet.publicKeyBase58,
        nonce,
        ...signSiws(wallet, signInPayload),
      });

      const [res1, res2] = await Promise.all([
        app.request(
          '/api/auth/verify',
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload },
          env
        ),
        app.request(
          '/api/auth/verify',
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload },
          env
        ),
      ]);

      expect([res1.status, res2.status].sort()).toEqual([200, 401]);
    });

    it('credits a guest session at most ONCE when POST /api/leaderboard/submit fires concurrently twice', async () => {
      const { env, kv } = createTestEnv();
      const { wallet, token } = await seedUser(env, { hasSgt: false });
      const now = Date.now();
      const sessionId = 'aaaaaaaa-1111-4222-8333-444444444444';

      // Realistic async KV latency, so both requests pass the cooldown check before either sets it
      const origGet = kv.get.bind(kv);
      vi.spyOn(kv, 'get').mockImplementation(async (key: string) => {
        await new Promise((r) => setTimeout(r, 10));
        return origGet(key);
      });

      await env.DB.prepare(
        `INSERT INTO arcade_rounds (id, wallet_address, token_address, token_symbol, token_name, entry_close_price, next_close_price, user_guess, is_correct, credited, created_at, resolved_at, session_id)
         VALUES
           ('r-conc-1', NULL, 'Tok1', 'T1', 'Token 1', 1.0, 1.5, 'PUMP', 1, 0, ?, ?, ?),
           ('r-conc-2', NULL, 'Tok1', 'T1', 'Token 1', 1.0, 1.5, 'PUMP', 1, 0, ?, ?, ?),
           ('r-conc-3', NULL, 'Tok1', 'T1', 'Token 1', 1.0, 0.5, 'PUMP', 0, 0, ?, ?, ?)`
      )
        .bind(now, now + 100, sessionId, now + 1, now + 101, sessionId, now + 2, now + 102, sessionId)
        .run();

      const msg = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:${sessionId}`;
      const body = JSON.stringify({
        session_id: sessionId,
        message: msg,
        signature: wallet.signMessage(msg),
      });

      const [res1, res2] = await Promise.all([
        app.request(
          '/api/leaderboard/submit',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body,
          },
          env
        ),
        app.request(
          '/api/leaderboard/submit',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body,
          },
          env
        ),
      ]);

      const bodies = await Promise.all([res1.json(), res2.json()]) as { points_credited?: number }[];
      const totalCredited = bodies.reduce((sum, b) => sum + Number(b.points_credited ?? 0), 0);
      expect(totalCredited).toBe(100);
      // The loser is turned away by the atomic claim (409) or by the cooldown (429), whichever it meets first
      const submitStatuses = [res1.status, res2.status].sort();
      expect(submitStatuses[0]).toBe(200);
      expect([409, 429]).toContain(submitStatuses[1]);

      const userRow = await env.DB.prepare(
        'SELECT total_points, wins, losses, current_streak, best_streak FROM users WHERE wallet_address = ?'
      )
        .bind(wallet.publicKeyBase58)
        .first<Record<string, number>>();
      // The whole session lands in one request, so the streak is replayed in order: W, W, L
      expect(userRow).toEqual({
        total_points: 100,
        wins: 2,
        losses: 1,
        current_streak: 0,
        best_streak: 2,
      });
    });
  });

  describe('2. Boundary & Adversarial Inputs on POST /api/blitz/bet', () => {
    it('rejects ComputeBudgetProgram + SystemProgram.transfer to a non-Vault address', async () => {
      const { env } = createTestEnv();
      const { wallet, token } = await seedUser(env);
      const tokenAddr = createTestWallet().publicKeyBase58;
      const nonVaultAddr = createTestWallet().publicKeyBase58;

      const mockConn = {
        getParsedTransaction: vi.fn(async () => ({
          meta: { err: null },
          transaction: {
            message: {
              instructions: [
                { programId: 'ComputeBudget111111111111111111111111111111', data: '3Bxs4' },
                {
                  program: 'system',
                  programId: SystemProgram.programId.toBase58(),
                  parsed: {
                    type: 'transfer',
                    info: {
                      source: wallet.publicKeyBase58,
                      destination: nonVaultAddr,
                      lamports: 50_000_000,
                    },
                  },
                },
                {
                  program: 'spl-memo',
                  programId: solanaService.SPL_MEMO_PROGRAM_ID,
                  parsed: `blitz:${tokenAddr}:PUMP`,
                },
              ],
            },
          },
        })),
      };

      await expect(
        solanaService.verifyBlitzWagerTransaction(
          env,
          {
            signature: 'NonVaultSig',
            expectedSender: wallet.publicKeyBase58,
            tokenAddress: tokenAddr,
            direction: 'PUMP',
          },
          { connection: mockConn as any, maxAttempts: 1, retryDelayMs: 1 }
        )
      ).rejects.toThrow('0.05 SOL transfer');

      vi.spyOn(solanaService, 'verifyBlitzWagerTransaction').mockRejectedValueOnce(
        new solanaService.SolanaServiceError(
          'Transaction missing valid 0.05 SOL transfer from sender to Vault',
          400
        )
      );
      const res = await app.request(
        '/api/blitz/bet',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            token_address: tokenAddr,
            token_symbol: 'BONK',
            direction: 'PUMP',
            bet_tx_sig: 'NonVaultSig',
          }),
        },
        env
      );
      expect(res.status).toBe(400);
    });

    it('rejects 49,999,999 lamports and 50,000,001 lamports boundary wagers', async () => {
      const { env } = createTestEnv();
      const sender = createTestWallet().publicKeyBase58;
      const tokenAddr = createTestWallet().publicKeyBase58;

      for (const lamports of [49_999_999, 50_000_001]) {
        const mockConn = {
          getParsedTransaction: vi.fn(async () => ({
            meta: { err: null },
            transaction: {
              message: {
                instructions: [
                  { programId: 'ComputeBudget111111111111111111111111111111', data: '3Bxs4' },
                  {
                    program: 'system',
                    programId: SystemProgram.programId.toBase58(),
                    parsed: {
                      type: 'transfer',
                      info: {
                        source: sender,
                        destination: env.VAULT_PUBLIC_KEY,
                        lamports,
                      },
                    },
                  },
                  {
                    program: 'spl-memo',
                    programId: solanaService.SPL_MEMO_PROGRAM_ID,
                    parsed: `blitz:${tokenAddr}:PUMP`,
                  },
                ],
              },
            },
          })),
        };

        await expect(
          solanaService.verifyBlitzWagerTransaction(
            env,
            {
              signature: `BoundaryAmt-${lamports}`,
              expectedSender: sender,
              tokenAddress: tokenAddr,
              direction: 'PUMP',
            },
            { connection: mockConn as any, maxAttempts: 1, retryDelayMs: 1 }
          )
        ).rejects.toBeInstanceOf(solanaService.SolanaServiceError);
      }
    });

    it('rejects Memo with wrong direction or wrong token address', async () => {
      const { env } = createTestEnv();
      const sender = createTestWallet().publicKeyBase58;
      const tokenAddr = createTestWallet().publicKeyBase58;
      const otherToken = createTestWallet().publicKeyBase58;

      for (const badMemo of [
        `blitz:${tokenAddr}:DUMP`, // wrong direction when bet is PUMP
        `blitz:${otherToken}:PUMP`, // wrong token
      ]) {
        const mockConn = {
          getParsedTransaction: vi.fn(async () => ({
            meta: { err: null },
            transaction: {
              message: {
                instructions: [
                  {
                    program: 'system',
                    programId: SystemProgram.programId.toBase58(),
                    parsed: {
                      type: 'transfer',
                      info: {
                        source: sender,
                        destination: env.VAULT_PUBLIC_KEY,
                        lamports: 50_000_000,
                      },
                    },
                  },
                  {
                    program: 'spl-memo',
                    programId: solanaService.SPL_MEMO_PROGRAM_ID,
                    parsed: badMemo,
                  },
                ],
              },
            },
          })),
        };

        await expect(
          solanaService.verifyBlitzWagerTransaction(
            env,
            {
              signature: 'BadMemoSig',
              expectedSender: sender,
              tokenAddress: tokenAddr,
              direction: 'PUMP',
            },
            { connection: mockConn as any, maxAttempts: 1, retryDelayMs: 1 }
          )
        ).rejects.toThrow('SPL Memo');
      }
    });

    it('rejects wrong Memo program ID (Memo4c2p... vs MemoSq4g...)', async () => {
      const { env } = createTestEnv();
      const sender = createTestWallet().publicKeyBase58;
      const tokenAddr = createTestWallet().publicKeyBase58;
      const wrongMemoProgramId = 'Memo4c2p11111111111111111111111111111111111';
      const memoBytes = new TextEncoder().encode(`blitz:${tokenAddr}:PUMP`);

      // Case A: PartiallyDecodedInstruction with wrong programId
      const partialConn = {
        getParsedTransaction: vi.fn(async () => ({
          meta: { err: null },
          transaction: {
            message: {
              instructions: [
                {
                  program: 'system',
                  programId: SystemProgram.programId.toBase58(),
                  parsed: {
                    type: 'transfer',
                    info: {
                      source: sender,
                      destination: env.VAULT_PUBLIC_KEY,
                      lamports: 50_000_000,
                    },
                  },
                },
                {
                  programId: wrongMemoProgramId,
                  data: bs58.encode(memoBytes),
                  accounts: [],
                },
              ],
            },
          },
        })),
      };

      await expect(
        solanaService.verifyBlitzWagerTransaction(
          env,
          {
            signature: 'WrongMemoProgramPartial',
            expectedSender: sender,
            tokenAddress: tokenAddr,
            direction: 'PUMP',
          },
          { connection: partialConn as any, maxAttempts: 1, retryDelayMs: 1 }
        )
      ).rejects.toThrow('SPL Memo');

      // Case B: Instruction with programId = Memo4c2p... even if program = 'spl-memo'
      const spoofedProgramConn = {
        getParsedTransaction: vi.fn(async () => ({
          meta: { err: null },
          transaction: {
            message: {
              instructions: [
                {
                  program: 'system',
                  programId: SystemProgram.programId.toBase58(),
                  parsed: {
                    type: 'transfer',
                    info: {
                      source: sender,
                      destination: env.VAULT_PUBLIC_KEY,
                      lamports: 50_000_000,
                    },
                  },
                },
                {
                  program: 'spl-memo',
                  programId: wrongMemoProgramId,
                  parsed: `blitz:${tokenAddr}:PUMP`,
                },
              ],
            },
          },
        })),
      };

      await expect(
        solanaService.verifyBlitzWagerTransaction(
          env,
          {
            signature: 'WrongMemoProgramSpoofed',
            expectedSender: sender,
            tokenAddress: tokenAddr,
            direction: 'PUMP',
          },
          { connection: spoofedProgramConn as any, maxAttempts: 1, retryDelayMs: 1 }
        )
      ).rejects.toThrow('SPL Memo');
    });

    it('ignores debug_sgt=true on POST /api/blitz/bet when ENVIRONMENT=production', async () => {
      const { env } = createTestEnv({ ENVIRONMENT: 'production' });
      const { token } = await seedUser(env, { hasSgt: false });
      const tokenAddr = createTestWallet().publicKeyBase58;

      vi.spyOn(solanaService, 'verifyBlitzWagerTransaction').mockResolvedValueOnce(undefined);
      vi.spyOn(coingeckoService, 'getLivePrice').mockResolvedValueOnce({
        token_address: tokenAddr,
        price_usd: 1.23,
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
            bet_tx_sig: 'ProdDebugSgtSig',
            debug_sgt: true,
          }),
        },
        env
      );
      expect(res.status).toBe(201);
      const body = (await res.json()) as { seeker_multiplier: number };
      expect(body.seeker_multiplier).toBe(1);
    });
  });

  describe('3. Boundary & Adversarial Inputs on POST /api/leaderboard/submit', () => {
    it('rejects cherry-picked rounds, malformed session ids, credited sessions, and sessions of another wallet', async () => {
      const { env } = createTestEnv();
      const { wallet, token } = await seedUser(env, { hasSgt: false });
      const { wallet: otherWallet } = await seedUser(env, { hasSgt: false });
      const now = Date.now();
      const mixed = 'aaaaaaaa-1111-4222-8333-444444444444';
      const credited = 'bbbbbbbb-1111-4222-8333-444444444444';
      const foreign = 'cccccccc-1111-4222-8333-444444444444';

      await env.DB.prepare(
        `INSERT INTO arcade_rounds (id, wallet_address, token_address, token_symbol, token_name, entry_close_price, next_close_price, user_guess, is_correct, credited, created_at, resolved_at, session_id)
         VALUES
           ('r-win', NULL, 'Tok1', 'T1', 'Token 1', 1.0, 1.2, 'PUMP', 1, 0, ?, ?, ?),
           ('r-loss', NULL, 'Tok1', 'T1', 'Token 1', 1.0, 0.8, 'PUMP', 0, 0, ?, ?, ?),
           ('r-credited', ?, 'Tok2', 'T2', 'Token 2', 1.0, 1.2, 'PUMP', 1, 1, ?, ?, ?),
           ('r-other', ?, 'Tok3', 'T3', 'Token 3', 1.0, 1.2, 'PUMP', 1, 0, ?, ?, ?)`
      )
        .bind(
          now, now + 1, mixed,
          now + 2, now + 3, mixed,
          wallet.publicKeyBase58, now, now + 1, credited,
          otherWallet.publicKeyBase58, now, now + 1, foreign
        )
        .run();

      const post = async (payload: Record<string, unknown>, signedId: string) => {
        const msg = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:${signedId}`;
        return app.request(
          '/api/leaderboard/submit',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ ...payload, message: msg, signature: wallet.signMessage(msg) }),
          },
          env
        );
      };

      // The pre-fix exploit: name only the winning round. The field is no longer honoured.
      expect((await post({ round_ids: ['r-win'] }, 'r-win')).status).toBe(400);
      // Extra round_ids next to a session are ignored: the loss is credited with the win
      expect((await post({ session_id: 'not-a-uuid' }, 'not-a-uuid')).status).toBe(400);
      expect((await post({ session_id: `${mixed}' OR 1=1 --` }, mixed)).status).toBe(400);
      expect((await post({ session_id: credited }, credited)).status).toBe(409);
      expect((await post({ session_id: foreign }, foreign)).status).toBe(400);

      const okRes = await post({ session_id: mixed, round_ids: ['r-win'] }, mixed);
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toMatchObject({
        points_credited: 50,
        rounds_credited: 2,
        wins_credited: 1,
        losses_credited: 1,
        current_streak: 0,
      });
    });

    it('does NOT grant 2x SGT multiplier for debug_sgt=true on POST /api/leaderboard/submit in production', async () => {
      const { env } = createTestEnv({ ENVIRONMENT: 'production' });
      const { wallet, token } = await seedUser(env, { hasSgt: false });
      const prodSession = 'dddddddd-1111-4222-8333-444444444444';
      const now = Date.now();

      await env.DB.prepare(
        `INSERT INTO arcade_rounds (id, wallet_address, token_address, token_symbol, token_name, entry_close_price, next_close_price, user_guess, is_correct, credited, created_at, resolved_at, session_id)
         VALUES ('r-prod-1', NULL, 'Tok1', 'T1', 'Token 1', 1.0, 1.5, 'PUMP', 1, 0, ?, ?, ?)`
      )
        .bind(now, now + 10, prodSession)
        .run();

      const msg = `RugRush Leaderboard Submit: ${wallet.publicKeyBase58}:${prodSession}`;
      const res = await app.request(
        '/api/leaderboard/submit',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            session_id: prodSession,
            message: msg,
            signature: wallet.signMessage(msg),
            debug_sgt: true,
          }),
        },
        env
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { points_credited: number; total_points: number };
      expect(body.points_credited).toBe(50);
      expect(body.total_points).toBe(50);
    });
  });

  describe('4. Arcade Anonymization & Production SGT Auth Hardening', () => {
    it('never leaks token symbol, name, address, pool_address, or real Unix timestamps in GET /api/arcade/round', async () => {
      const { env } = createTestEnv({ COINGECKO_API_KEY: '' });

      for (let i = 0; i < 6; i++) {
        const res = await app.request('/api/arcade/round', {}, env);
        expect(res.status).toBe(200);
        const rawText = await res.text();

        for (const seed of coingeckoService.SEED_POOLS) {
          expect(rawText).not.toContain(seed.symbol);
          expect(rawText).not.toContain(seed.name);
          expect(rawText).not.toContain(seed.token_address);
          expect(rawText).not.toContain(seed.pool_address);
        }
        expect(rawText).not.toContain('1700000000');

        const parsed = JSON.parse(rawText) as {
          round_id: string;
          timeframe: string;
          candles: number[][];
        };
        expect(parsed.candles).toHaveLength(30);
        parsed.candles.forEach((c, idx) => {
          expect(c[0]).toBe(idx * 60);
        });
      }
    });

    it('must NOT grant SGT on POST /api/auth/verify with debug_sgt=true when ENVIRONMENT=production', async () => {
      const { env } = createTestEnv({ ENVIRONMENT: 'production' });
      const wallet = createTestWallet();

      // Mock Solana RPC HTTP JSON-RPC so real checkSeekerSgtOwnership runs without network
      globalThis.fetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: { context: { slot: 100 }, value: [] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      ) as typeof fetch;

      const nonceRes = await app.request(
        '/api/auth/nonce',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ wallet_address: wallet.publicKeyBase58 }),
        },
        env
      );
      const { nonce, sign_in_payload: signInPayload } = (await nonceRes.json()) as {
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
            ...signSiws(wallet, signInPayload),
            nonce,
            debug_sgt: true,
          }),
        },
        env
      );
      expect(verifyRes.status).toBe(200);
      const body = (await verifyRes.json()) as {
        token: string;
        user: { has_seeker_sgt: number };
      };
      expect(body.user.has_seeker_sgt).toBe(0);

      const claims = await verifyAuthJwt(body.token, env.JWT_SECRET);
      expect(claims?.sgt).toBe(false);
    });
  });
});
