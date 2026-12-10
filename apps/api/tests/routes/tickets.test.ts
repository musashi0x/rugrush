import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/index';
import { signAuthJwt } from '../../src/middleware/auth';
import * as solanaService from '../../src/services/solana';
import { SolanaServiceError } from '../../src/services/solana';
import { createTestEnv, createTestWallet } from '../helpers/testEnv';

type TestEnv = ReturnType<typeof createTestEnv>['env'];

async function seedUser(env: TestEnv, tickets = 0) {
  const wallet = createTestWallet();
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO users (wallet_address, has_seeker_sgt, blitz_tickets, created_at, updated_at)
     VALUES (?, 0, ?, ?, ?)`
  )
    .bind(wallet.publicKeyBase58, tickets, now, now)
    .run();
  const token = await signAuthJwt(env.JWT_SECRET, wallet.publicKeyBase58, false);
  return { wallet, token, address: wallet.publicKeyBase58 };
}

function authed(token: string, method = 'GET', body?: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

async function balanceOf(env: TestEnv, address: string): Promise<number> {
  return Number(
    await env.DB.prepare('SELECT blitz_tickets AS n FROM users WHERE wallet_address = ?')
      .bind(address)
      .first('n')
  );
}

const purchase = (env: TestEnv, token: string, txSig: unknown) =>
  app.request('/api/blitz/tickets/purchase', authed(token, 'POST', { tx_sig: txSig }), env);

describe('Blitz tickets', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('balance and purchase', () => {
    it('needs a signed-in wallet', async () => {
      const { env } = createTestEnv();
      expect((await app.request('/api/blitz/tickets', {}, env)).status).toBe(401);
      expect(
        (
          await app.request(
            '/api/blitz/tickets/purchase',
            { method: 'POST', body: JSON.stringify({ tx_sig: 'x' }) },
            env
          )
        ).status
      ).toBe(401);
    });

    it('starts a new player with no tickets', async () => {
      const { env } = createTestEnv();
      const { token } = await seedUser(env);
      const res = await app.request('/api/blitz/tickets', authed(token), env);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ tickets: 0, pending_refund: null });
    });

    it('credits the tickets a verified transfer paid for, once', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env);
      const verify = vi
        .spyOn(solanaService, 'verifyTicketPurchaseTransaction')
        .mockResolvedValue({ tickets: 20, lamports: 50_000_000 });

      const first = await purchase(env, token, 'PurchaseSig1');
      expect(first.status).toBe(200);
      expect(await first.json()).toEqual({ tickets: 20, credited: 20 });
      expect(verify).toHaveBeenCalledWith(
        env,
        { signature: 'PurchaseSig1', expectedSender: address },
        expect.anything()
      );
      expect(
        await env.DB.prepare('SELECT * FROM ticket_purchases WHERE tx_sig = ?')
          .bind('PurchaseSig1')
          .first()
      ).toMatchObject({ wallet_address: address, tickets: 20, lamports: 50_000_000 });

      // The app retries when a response is lost: the same signature credits nothing more
      const again = await purchase(env, token, 'PurchaseSig1');
      expect(again.status).toBe(200);
      expect(await again.json()).toEqual({ tickets: 20, credited: 0 });
      expect(verify).toHaveBeenCalledTimes(1);
      expect(await balanceOf(env, address)).toBe(20);
    });

    it('credits one signature once when two requests race', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env);
      vi.spyOn(solanaService, 'verifyTicketPurchaseTransaction').mockResolvedValue({
        tickets: 20,
        lamports: 50_000_000,
      });

      const results = await Promise.all([
        purchase(env, token, 'RacedSig'),
        purchase(env, token, 'RacedSig'),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const credited = (await Promise.all(results.map((r) => r.json()))).map(
        (b) => (b as { credited: number }).credited
      );
      expect(credited.sort()).toEqual([0, 20]);
      expect(await balanceOf(env, address)).toBe(20);
    });

    it('adds a second purchase on top of the first', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 3);
      vi.spyOn(solanaService, 'verifyTicketPurchaseTransaction').mockResolvedValue({
        tickets: 5,
        lamports: 12_500_000,
      });
      expect(await (await purchase(env, token, 'SigA')).json()).toEqual({ tickets: 8, credited: 5 });
      expect(await balanceOf(env, address)).toBe(8);
    });

    it("refuses a signature another wallet's purchase already used", async () => {
      const { env } = createTestEnv();
      const owner = await seedUser(env);
      const thief = await seedUser(env);
      vi.spyOn(solanaService, 'verifyTicketPurchaseTransaction').mockResolvedValue({
        tickets: 20,
        lamports: 50_000_000,
      });
      expect((await purchase(env, owner.token, 'SharedSig')).status).toBe(200);
      const res = await purchase(env, thief.token, 'SharedSig');
      expect(res.status).toBe(409);
      expect(await balanceOf(env, thief.address)).toBe(0);
    });

    it('refuses a signature that already paid for a wager', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env);
      const verify = vi
        .spyOn(solanaService, 'verifyTicketPurchaseTransaction')
        .mockResolvedValue({ tickets: 20, lamports: 50_000_000 });
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction,
           amount_lamports, entry_price, bet_tx_sig, status, created_at, expires_at)
         VALUES ('legacy-1', ?, ?, 'BONK', 'PUMP', 50000000, 1, 'WagerSig', 'ACTIVE', ?, ?)`
      )
        .bind(address, createTestWallet().publicKeyBase58, now, now + 60_000)
        .run();
      await env.DB.prepare('INSERT INTO spent_wager_sigs (bet_tx_sig, spent_at) VALUES (?, ?)')
        .bind('SpentSig', now)
        .run();

      for (const sig of ['WagerSig', 'SpentSig']) {
        const res = await purchase(env, token, sig);
        expect(res.status).toBe(409);
      }
      expect(verify).not.toHaveBeenCalled();
      expect(await balanceOf(env, address)).toBe(0);
    });

    it.each([
      ['tx_not_indexed', 400],
      ['rpc_unavailable', 503],
      ['tx_invalid', 400],
    ] as const)('passes on %s so the app knows whether to retry', async (code, status) => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env);
      vi.spyOn(solanaService, 'verifyTicketPurchaseTransaction').mockRejectedValue(
        new SolanaServiceError('nope', status, code)
      );
      const res = await purchase(env, token, 'BadSig');
      expect(res.status).toBe(status);
      expect(await res.json()).toMatchObject({ code });
      expect(await balanceOf(env, address)).toBe(0);
    });

    it('asks for a signature, and for an account that still exists', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env);
      const verify = vi.spyOn(solanaService, 'verifyTicketPurchaseTransaction');
      expect((await purchase(env, token, '')).status).toBe(400);
      expect((await purchase(env, token, 42)).status).toBe(400);

      await env.DB.prepare('DELETE FROM users WHERE wallet_address = ?').bind(address).run();
      const res = await purchase(env, token, 'SigAfterDeletion');
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'Account not found. Sign in again.' });
      expect(verify).not.toHaveBeenCalled();
    });
  });
});
