import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/index';
import { signAuthJwt } from '../../src/middleware/auth';
import * as coingeckoService from '../../src/services/coingecko';
import * as notificationsService from '../../src/services/notifications';
import * as solanaService from '../../src/services/solana';
import { reconcilePayouts } from '../../src/routes/blitz';
import { reconcileTicketRefunds } from '../../src/services/tickets';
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

  describe('betting with a ticket', () => {
    const TOKEN = createTestWallet().publicKeyBase58;
    const uuid = () => crypto.randomUUID();

    function lockPrice(price = 0.5) {
      return vi.spyOn(coingeckoService, 'getLivePrice').mockResolvedValue({
        token_address: TOKEN,
        price_usd: price,
        updated_at: Date.now(),
      });
    }

    const bet = (env: TestEnv, token: string, extra: Record<string, unknown>) =>
      app.request(
        '/api/blitz/bet',
        authed(token, 'POST', {
          token_address: TOKEN,
          token_symbol: 'BONK',
          direction: 'PUMP',
          duration_seconds: 15,
          ...extra,
        }),
        env
      );

    const activeBets = async (env: TestEnv, address: string) =>
      (
        await env.DB.prepare(
          "SELECT * FROM blitz_bets WHERE wallet_address = ? AND status = 'ACTIVE'"
        )
          .bind(address)
          .all<Record<string, unknown>>()
      ).results;

    it('spends one ticket and starts the round without looking at the chain', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 3);
      lockPrice(0.5);
      const verify = vi.spyOn(solanaService, 'verifyBlitzWagerTransaction');
      const id = uuid();

      const before = Date.now();
      const res = await bet(env, token, { client_bet_id: id });
      expect(res.status).toBe(201);
      const body = (await res.json()) as Record<string, any>;
      expect(body).toMatchObject({
        entry_price: 0.5,
        duration_seconds: 15,
        seeker_multiplier: 1,
        tickets_left: 2,
      });
      expect(body.expires_at).toBeGreaterThanOrEqual(before + 15_000);
      expect(verify).not.toHaveBeenCalled();

      const rows = await activeBets(env, address);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: body.bet_id,
        amount_lamports: 2_500_000,
        bet_tx_sig: `ticket:${id}`,
        direction: 'PUMP',
      });
      expect(await balanceOf(env, address)).toBe(2);
    });

    it('gives the same round back when the request is repeated', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 3);
      lockPrice();
      const id = uuid();
      const first = (await (await bet(env, token, { client_bet_id: id })).json()) as any;
      const again = await bet(env, token, { client_bet_id: id });
      expect(again.status).toBe(200);
      expect(await again.json()).toMatchObject({
        bet_id: first.bet_id,
        replayed: true,
        tickets_left: 2,
      });
      expect(await balanceOf(env, address)).toBe(2);
      expect(await activeBets(env, address)).toHaveLength(1);
    });

    it('says so when there is no ticket to spend', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 0);
      lockPrice();
      const res = await bet(env, token, { client_bet_id: uuid() });
      expect(res.status).toBe(402);
      expect(await res.json()).toMatchObject({ code: 'no_tickets' });
      expect(await activeBets(env, address)).toHaveLength(0);
    });

    it('keeps the ticket when the entry price cannot be locked', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 2);
      vi.spyOn(coingeckoService, 'getLivePrice').mockRejectedValue(
        new coingeckoService.CoinGeckoError('down', 503)
      );
      const res = await bet(env, token, { client_bet_id: uuid() });
      expect(res.status).toBe(502);
      expect(await res.json()).toMatchObject({ code: 'price_unavailable' });
      expect(await balanceOf(env, address)).toBe(2);
      expect(await activeBets(env, address)).toHaveLength(0);
    });

    it('never spends the last ticket twice when two swipes race', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 1);
      lockPrice();
      const results = await Promise.all([
        bet(env, token, { client_bet_id: uuid() }),
        bet(env, token, { client_bet_id: uuid() }),
      ]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses[0]).toBe(201);
      expect([402, 409]).toContain(statuses[1]);
      expect(await balanceOf(env, address)).toBe(0);
      expect(await activeBets(env, address)).toHaveLength(1);
    });

    it('answers a swipe that raced its own retry with that swipe\'s round, not "another round"', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 3);
      // A slow price lock lets the timed-out attempt and its retry overlap
      vi.spyOn(coingeckoService, 'getLivePrice').mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        return { price_usd: 0.5 } as any;
      });
      const id = uuid();
      const results = await Promise.all([
        bet(env, token, { client_bet_id: id }),
        bet(env, token, { client_bet_id: id }),
      ]);
      const bodies = (await Promise.all(results.map((r) => r.json()))) as any[];

      // Both answers are the one round this swipe opened; neither says "no ticket was spent"
      expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
      expect(bodies[0].bet_id).toBe(bodies[1].bet_id);
      expect(await balanceOf(env, address)).toBe(2);
      expect(await activeBets(env, address)).toHaveLength(1);
    });

    it('allows one live ticket round per wallet and hands that round back', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 5);
      lockPrice();
      const first = (await (await bet(env, token, { client_bet_id: uuid() })).json()) as any;

      const second = await bet(env, token, { client_bet_id: uuid(), direction: 'DUMP' });
      expect(second.status).toBe(409);
      expect(await second.json()).toMatchObject({
        code: 'round_in_progress',
        bet: { bet_id: first.bet_id, entry_price: 0.5, status: 'ACTIVE' },
      });
      expect(await balanceOf(env, address)).toBe(4);

      // A round whose clock ran out no longer blocks, even while it waits to be settled
      await env.DB.prepare('UPDATE blitz_bets SET expires_at = ? WHERE id = ?')
        .bind(Date.now() - 1, first.bet_id)
        .run();
      const third = await bet(env, token, { client_bet_id: uuid() });
      expect(third.status).toBe(201);
      expect(await balanceOf(env, address)).toBe(3);
    });

    it('only looks a bet up when asked to recover', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 2);
      lockPrice();

      const missing = await bet(env, token, { client_bet_id: uuid(), recover_only: true });
      expect(missing.status).toBe(404);
      expect(await missing.json()).toMatchObject({ code: 'bet_not_found' });
      expect(await balanceOf(env, address)).toBe(2);
      expect(await activeBets(env, address)).toHaveLength(0);

      const id = uuid();
      const placed = (await (await bet(env, token, { client_bet_id: id })).json()) as any;
      const found = await bet(env, token, { client_bet_id: id, recover_only: true });
      expect(found.status).toBe(200);
      expect(await found.json()).toMatchObject({ bet_id: placed.bet_id, replayed: true });
    });

    it('wants exactly one way to pay, and a real UUID', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 2);
      lockPrice();
      expect((await bet(env, token, { client_bet_id: uuid(), bet_tx_sig: 'Sig' })).status).toBe(400);
      expect((await bet(env, token, { client_bet_id: 'not-a-uuid' })).status).toBe(400);
      expect((await bet(env, token, {})).status).toBe(400);
      expect(await balanceOf(env, address)).toBe(2);
    });

    it("cannot be recovered or replayed by another wallet's request", async () => {
      const { env } = createTestEnv();
      const owner = await seedUser(env, 2);
      const other = await seedUser(env, 2);
      lockPrice();
      const id = uuid();
      expect((await bet(env, owner.token, { client_bet_id: id })).status).toBe(201);
      const res = await bet(env, other.token, { client_bet_id: id });
      expect(res.status).toBe(409);
      expect(await balanceOf(env, other.address)).toBe(2);
    });

    it('refuses a ticket purchase transaction offered as a wager', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 0);
      lockPrice();
      await env.DB.prepare(
        `INSERT INTO ticket_purchases (tx_sig, wallet_address, tickets, lamports, created_at)
         VALUES ('BothSig', ?, 20, 50000000, ?)`
      )
        .bind(address, Date.now())
        .run();
      const verify = vi
        .spyOn(solanaService, 'verifyBlitzWagerTransaction')
        .mockResolvedValue(undefined);
      const res = await bet(env, token, { bet_tx_sig: 'BothSig' });
      expect(res.status).toBe(409);
      expect(verify).not.toHaveBeenCalled();
      expect(await activeBets(env, address)).toHaveLength(0);
    });
  });

  describe('settling a ticket bet', () => {
    const TOKEN = createTestWallet().publicKeyBase58;
    const prepared = (signature: string) => ({
      signature,
      rawTxBase64: `raw-${signature}`,
      lastValidBlockHeight: 500,
    });

    async function insertExpiredBet(
      env: TestEnv,
      address: string,
      opts: { id: string; ticket: boolean; direction?: 'PUMP' | 'DUMP'; entry?: number }
    ) {
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO blitz_bets (id, wallet_address, token_address, token_symbol, direction,
           amount_lamports, entry_price, bet_tx_sig, status, created_at, expires_at, duration_seconds)
         VALUES (?, ?, ?, 'BONK', ?, ?, ?, ?, 'ACTIVE', ?, ?, 15)`
      )
        .bind(
          opts.id,
          address,
          TOKEN,
          opts.direction ?? 'PUMP',
          opts.ticket ? 2_500_000 : 50_000_000,
          opts.entry ?? 1,
          opts.ticket ? `ticket:${crypto.randomUUID()}` : `legacy-sig-${opts.id}`,
          now - 20_000,
          now - 5_000
        )
        .run();
    }

    function mockChain(exitPrice: number) {
      vi.spyOn(coingeckoService, 'getSettlementPrice').mockResolvedValue({
        price_usd: exitPrice,
        updated_at: Date.now(),
      });
      vi.spyOn(solanaService, 'broadcastVaultTransfer').mockResolvedValue(true);
      vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('pending');
      const notify = vi
        .spyOn(notificationsService, 'sendBlitzSettlementNotification')
        .mockResolvedValue({ ok: true, sent: 0 });
      const prepare = vi
        .spyOn(solanaService, 'prepareVaultTransfer')
        .mockResolvedValue(prepared('PayoutSig'));
      return { prepare, notify };
    }

    const settle = (env: TestEnv, token: string, betId: string) =>
      app.request(`/api/blitz/settle/${betId}`, authed(token, 'POST', {}), env);

    const betRow = (env: TestEnv, id: string) =>
      env.DB.prepare('SELECT * FROM blitz_bets WHERE id = ?').bind(id).first<Record<string, any>>();

    it('pays a win of 0.00475 SOL on-chain, named after the bet', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 4);
      await insertExpiredBet(env, address, { id: 'tb-win', ticket: true });
      const { prepare, notify } = mockChain(1.2);

      const res = await settle(env, token, 'tb-win');
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        status: 'WON',
        payout_tx_sig: 'PayoutSig',
        payout_state: 'SENT',
        payout_lamports: 4_750_000,
        stake_lamports: 2_500_000,
        tickets: 4,
      });
      expect(prepare).toHaveBeenCalledWith(env, address, 4_750_000, undefined, 'blitz-win:tb-win');
      expect(await betRow(env, 'tb-win')).toMatchObject({
        payout_lamports: 4_750_000,
        payout_state: 'SENT',
      });
      expect(notify).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ payoutLamports: 4_750_000, ticketReturned: false })
      );
      expect(await balanceOf(env, address)).toBe(4);
    });

    it('gives the ticket back on a tie instead of sending SOL', async () => {
      const { env } = createTestEnv();
      // The player cashed out while the round ran: the balance is 0 and must end at 1
      const { token, address } = await seedUser(env, 0);
      await insertExpiredBet(env, address, { id: 'tb-tie', ticket: true, entry: 1 });
      const { prepare, notify } = mockChain(1);

      const res = await settle(env, token, 'tb-tie');
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        status: 'TIE',
        payout_tx_sig: null,
        payout_state: null,
        payout_lamports: null,
        stake_lamports: 2_500_000,
        tickets: 1,
      });
      expect(prepare).not.toHaveBeenCalled();
      expect(await balanceOf(env, address)).toBe(1);
      expect(notify).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ payoutLamports: null, ticketReturned: true })
      );

      // Asking again changes nothing
      const again = await settle(env, token, 'tb-tie');
      expect(await again.json()).toMatchObject({ status: 'TIE', tickets: 1 });
      expect(await balanceOf(env, address)).toBe(1);
    });

    it('keeps the ticket spent on a loss', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 2);
      await insertExpiredBet(env, address, { id: 'tb-loss', ticket: true });
      const { prepare } = mockChain(0.8);

      const res = await settle(env, token, 'tb-loss');
      expect(await res.json()).toMatchObject({
        status: 'LOST',
        payout_state: null,
        payout_lamports: null,
        tickets: 2,
      });
      expect(prepare).not.toHaveBeenCalled();
      expect(await balanceOf(env, address)).toBe(2);
    });

    it('still pays a signed wager from the first release in full', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 3);
      await insertExpiredBet(env, address, { id: 'lg-win', ticket: false });
      await insertExpiredBet(env, address, { id: 'lg-tie', ticket: false, entry: 1.2 });
      const { prepare } = mockChain(1.2);

      expect(await (await settle(env, token, 'lg-win')).json()).toMatchObject({
        status: 'WON',
        payout_lamports: 95_000_000,
        stake_lamports: 50_000_000,
        tickets: null,
      });
      expect(prepare).toHaveBeenLastCalledWith(env, address, 95_000_000);

      expect(await (await settle(env, token, 'lg-tie')).json()).toMatchObject({
        status: 'TIE',
        payout_lamports: 50_000_000,
        payout_state: 'SENT',
        tickets: null,
      });
      expect(prepare).toHaveBeenLastCalledWith(env, address, 50_000_000);
      expect(await balanceOf(env, address)).toBe(3);
    });

    it('re-signs an expired ticket payout for the same amount and memo', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 1);
      await insertExpiredBet(env, address, { id: 'tb-resign', ticket: true });
      const { prepare } = mockChain(1.2);
      await settle(env, token, 'tb-resign');

      vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('expired');
      prepare.mockResolvedValue(prepared('PayoutSig2'));
      const summary = await reconcilePayouts(env, { betId: 'tb-resign' });
      expect(summary.resigned).toBe(1);
      expect(prepare).toHaveBeenLastCalledWith(
        env,
        address,
        4_750_000,
        undefined,
        'blitz-win:tb-resign'
      );
      expect((await betRow(env, 'tb-resign'))?.payout_tx_sig).toBe('PayoutSig2');
    });
  });

  describe('cashing out', () => {
    const prepared = (signature: string) => ({
      signature,
      rawTxBase64: `raw-${signature}`,
      lastValidBlockHeight: 500,
    });
    const refund = (env: TestEnv, token: string) =>
      app.request('/api/blitz/tickets/refund', authed(token, 'POST', {}), env);
    const refundRows = async (env: TestEnv, address: string) =>
      (
        await env.DB.prepare('SELECT * FROM ticket_refunds WHERE wallet_address = ?')
          .bind(address)
          .all<Record<string, any>>()
      ).results;

    function mockVault(signature = 'RefundSig') {
      const prepare = vi
        .spyOn(solanaService, 'prepareVaultTransfer')
        .mockResolvedValue(prepared(signature));
      const broadcast = vi.spyOn(solanaService, 'broadcastVaultTransfer').mockResolvedValue(true);
      const status = vi.spyOn(solanaService, 'getPayoutChainStatus').mockResolvedValue('pending');
      return { prepare, broadcast, status };
    }

    it('sends every unspent ticket back at full price, named after the cash-out', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 7);
      const { prepare, broadcast } = mockVault();

      const res = await refund(env, token);
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, any>;
      expect(body).toMatchObject({
        tickets: 7,
        lamports: 17_500_000,
        payout_tx_sig: 'RefundSig',
        payout_state: 'SENT',
      });
      expect(prepare).toHaveBeenCalledWith(
        env,
        address,
        17_500_000,
        undefined,
        `blitz-refund:${body.refund_id}`
      );
      expect(broadcast).toHaveBeenCalledWith(env, 'raw-RefundSig');
      expect(await balanceOf(env, address)).toBe(0);
      expect(await refundRows(env, address)).toHaveLength(1);

      const balance = await app.request('/api/blitz/tickets', authed(token), env);
      expect(await balance.json()).toEqual({
        tickets: 0,
        pending_refund: {
          refund_id: body.refund_id,
          tickets: 7,
          lamports: 17_500_000,
          payout_tx_sig: 'RefundSig',
          payout_state: 'SENT',
        },
      });
    });

    it('has nothing to send back without tickets, and never pays the same tickets twice', async () => {
      const { env } = createTestEnv();
      const empty = await seedUser(env, 0);
      mockVault();
      const none = await refund(env, empty.token);
      expect(none.status).toBe(400);
      expect(await none.json()).toMatchObject({ code: 'no_tickets' });

      const { token, address } = await seedUser(env, 4);
      const results = await Promise.all([refund(env, token), refund(env, token)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
      const rows = await refundRows(env, address);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ tickets: 4, lamports: 10_000_000 });
      expect(await balanceOf(env, address)).toBe(0);
    });

    it('records the cash-out even when the vault cannot sign yet, and signs it later', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 2);
      const { prepare, broadcast } = mockVault();
      prepare.mockRejectedValueOnce(new SolanaServiceError('Vault has insufficient Devnet SOL', 503));

      const res = await refund(env, token);
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, any>;
      expect(body).toMatchObject({ tickets: 2, payout_tx_sig: null, payout_state: 'SENT' });
      expect(broadcast).not.toHaveBeenCalled();
      expect(await balanceOf(env, address)).toBe(0);

      const summary = await reconcileTicketRefunds(env);
      expect(summary).toEqual({ confirmed: 0, resent: 0, resigned: 1 });
      expect(prepare).toHaveBeenLastCalledWith(
        env,
        address,
        5_000_000,
        undefined,
        `blitz-refund:${body.refund_id}`
      );
      expect(broadcast).toHaveBeenCalledWith(env, 'raw-RefundSig');
      expect((await refundRows(env, address))[0]).toMatchObject({
        payout_tx_sig: 'RefundSig',
        payout_state: 'SENT',
      });
    });

    it('drives a cash-out to confirmed: re-send while valid, re-sign once expired', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 3);
      const { prepare, broadcast, status } = mockVault('RefundSigA');
      const body = (await (await refund(env, token)).json()) as Record<string, any>;
      broadcast.mockClear();

      // Still inside its blockhash window: the same bytes go out again
      expect(await reconcileTicketRefunds(env)).toEqual({ confirmed: 0, resent: 1, resigned: 0 });
      expect(broadcast).toHaveBeenCalledWith(env, 'raw-RefundSigA');
      expect(prepare).toHaveBeenCalledTimes(1);

      // It can no longer land: a new transaction, same amount and memo
      status.mockResolvedValue('expired');
      prepare.mockResolvedValue(prepared('RefundSigB'));
      expect(await reconcileTicketRefunds(env, { refundId: body.refund_id })).toEqual({
        confirmed: 0,
        resent: 0,
        resigned: 1,
      });
      expect(prepare).toHaveBeenLastCalledWith(
        env,
        address,
        7_500_000,
        undefined,
        `blitz-refund:${body.refund_id}`
      );

      status.mockResolvedValue('confirmed');
      expect(await reconcileTicketRefunds(env)).toEqual({ confirmed: 1, resent: 0, resigned: 0 });
      expect((await refundRows(env, address))[0]).toMatchObject({
        payout_tx_sig: 'RefundSigB',
        payout_state: 'CONFIRMED',
        payout_raw_tx: null,
      });
      const balance = await app.request('/api/blitz/tickets', authed(token), env);
      expect(await balance.json()).toEqual({ tickets: 0, pending_refund: null });

      // Nothing left to do
      expect(await reconcileTicketRefunds(env)).toEqual({ confirmed: 0, resent: 0, resigned: 0 });
    });

    it('leaves a cash-out alone when the RPC cannot say where it is', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 3);
      const { prepare, broadcast, status } = mockVault();
      await refund(env, token);
      broadcast.mockClear();
      status.mockRejectedValue(new Error('RPC 503'));
      expect(await reconcileTicketRefunds(env)).toEqual({ confirmed: 0, resent: 0, resigned: 0 });
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(broadcast).not.toHaveBeenCalled();
      expect((await refundRows(env, address))[0].payout_state).toBe('SENT');
    });
  });

  describe('deleting the account', () => {
    const del = (env: TestEnv, token: string) =>
      app.request('/api/auth/account', authed(token, 'DELETE'), env);
    const userExists = async (env: TestEnv, address: string) =>
      Boolean(
        await env.DB.prepare('SELECT 1 AS n FROM users WHERE wallet_address = ?')
          .bind(address)
          .first('n')
      );
    async function seedPurchase(env: TestEnv, address: string, sig: string) {
      await env.DB.prepare(
        `INSERT INTO ticket_purchases (tx_sig, wallet_address, tickets, lamports, created_at)
         VALUES (?, ?, 20, 50000000, ?)`
      )
        .bind(sig, address, Date.now())
        .run();
    }
    async function seedRefund(env: TestEnv, address: string, state: 'SENT' | 'CONFIRMED') {
      await env.DB.prepare(
        `INSERT INTO ticket_refunds (id, wallet_address, tickets, lamports, created_at, payout_state)
         VALUES (?, ?, 3, 7500000, ?, ?)`
      )
        .bind(crypto.randomUUID(), address, Date.now(), state)
        .run();
    }

    it('is refused while the player still holds tickets', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 5);
      await seedPurchase(env, address, 'KeptSig');
      const res = await del(env, token);
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({
        code: 'tickets_held',
        error: expect.stringContaining('Cash out'),
      });
      expect(await userExists(env, address)).toBe(true);
      expect(await balanceOf(env, address)).toBe(5);
      expect(
        await env.DB.prepare('SELECT 1 AS n FROM ticket_purchases WHERE tx_sig = ?')
          .bind('KeptSig')
          .first('n')
      ).toBe(1);
    });

    it('is refused while a cash-out is still on its way', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 0);
      await seedRefund(env, address, 'SENT');
      const res = await del(env, token);
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'refund_pending' });
      expect(await userExists(env, address)).toBe(true);
    });

    it('removes ticket records once nothing is owed, but keeps the purchase signatures', async () => {
      const { env } = createTestEnv();
      const { token, address } = await seedUser(env, 0);
      const bystander = await seedUser(env, 2);
      await seedPurchase(env, address, 'OldPurchaseSig');
      await seedPurchase(env, bystander.address, 'BystanderSig');
      await seedRefund(env, address, 'CONFIRMED');

      const res = await del(env, token);
      expect(res.status).toBe(200);
      expect(await userExists(env, address)).toBe(false);
      const count = async (table: string, who: string) =>
        Number(
          await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE wallet_address = ?`)
            .bind(who)
            .first('n')
        );
      expect(await count('ticket_purchases', address)).toBe(0);
      expect(await count('ticket_refunds', address)).toBe(0);
      expect(await count('ticket_purchases', bystander.address)).toBe(1);
      expect(await balanceOf(env, bystander.address)).toBe(2);

      const spent = (
        await env.DB.prepare('SELECT bet_tx_sig FROM spent_wager_sigs').all<{ bet_tx_sig: string }>()
      ).results.map((r) => r.bet_tx_sig);
      expect(spent).toEqual(['OldPurchaseSig']);

      // The same wallet signs in again: that transaction cannot buy tickets a second time
      const again = await seedUser(env, 0);
      const verify = vi.spyOn(solanaService, 'verifyTicketPurchaseTransaction');
      expect((await purchase(env, again.token, 'OldPurchaseSig')).status).toBe(409);
      expect(verify).not.toHaveBeenCalled();
    });
  });

  describe('public pages', () => {
    const html = async (path: string) => {
      const { env } = createTestEnv();
      return (await app.request(path, {}, env)).text();
    };

    it('explain Blitz in tickets, with the real amounts', async () => {
      for (const path of ['/', '/terms']) {
        const page = await html(path);
        expect(page).toContain('ticket');
        expect(page).toContain('0.0025');
        expect(page).toContain('0.00475');
        expect(page).not.toContain('0.05 Devnet SOL');
        expect(page).not.toContain('0.095');
      }
    });

    it('say that tickets must be cashed out before data is deleted', async () => {
      const page = await html('/privacy');
      expect(page).toContain('tickets');
      expect(page).toContain('cash out');
      expect(page).toContain('ticket purchases');
    });
  });
});
