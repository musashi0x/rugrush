import { Hono } from 'hono';
import { requireAuth } from '../middleware/auth';
import { SolanaServiceError, verifyTicketPurchaseTransaction } from '../services/solana';
import { hasChartOnTheClock, settleAbandonedRuns } from '../services/arcadeRuns';
import {
  confirmRefundSoon,
  creditTicketPurchase,
  findTicketPurchase,
  getPendingRefund,
  getTicketBalance,
  requestTicketRefund,
} from '../services/tickets';
import type { AppEnv } from '../types';

/** Mounted at /api/blitz/tickets. */
export const ticketRoutes = new Hono<AppEnv>();

ticketRoutes.get('/', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;
  // An Arcade chart left unanswered already cost its ticket: the balance says so
  await settleAbandonedRuns(c.env.DB, walletAddress, Date.now());
  const [tickets, pendingRefund] = await Promise.all([
    getTicketBalance(c.env, walletAddress),
    getPendingRefund(c.env, walletAddress),
  ]);
  return c.json({ tickets, pending_refund: pendingRefund });
});

/**
 * Credits the tickets paid for by a confirmed transfer to the Vault. Idempotent on `tx_sig`:
 * the app repeats this call when a response is lost, and gets the balance back with nothing
 * credited twice.
 */
ticketRoutes.post('/purchase', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;

  let body: { tx_sig?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }
  const txSig = typeof body?.tx_sig === 'string' ? body.tx_sig.trim() : '';
  if (!txSig) {
    return c.json({ error: 'tx_sig is required' }, 400);
  }

  const duplicate = () =>
    c.json({ error: 'This transaction was already used', code: 'tx_invalid' }, 409);

  const already = await findTicketPurchase(c.env, txSig);
  if (already) {
    if (already.wallet_address !== walletAddress) return duplicate();
    return c.json({ tickets: await getTicketBalance(c.env, walletAddress), credited: 0 });
  }

  // A transaction registered as a wager can never also buy tickets
  const [wager, spent, user] = await Promise.all([
    c.env.DB.prepare('SELECT 1 AS used FROM blitz_bets WHERE bet_tx_sig = ?')
      .bind(txSig)
      .first('used'),
    c.env.DB.prepare('SELECT 1 AS used FROM spent_wager_sigs WHERE bet_tx_sig = ?')
      .bind(txSig)
      .first('used'),
    c.env.DB.prepare('SELECT 1 AS present FROM users WHERE wallet_address = ?')
      .bind(walletAddress)
      .first('present'),
  ]);
  if (wager || spent) return duplicate();
  if (!user) {
    return c.json({ error: 'Account not found. Sign in again.' }, 401);
  }

  let verified: { tickets: number; lamports: number };
  try {
    verified = await verifyTicketPurchaseTransaction(
      c.env,
      { signature: txSig, expectedSender: walletAddress },
      {}
    );
  } catch (err) {
    if (err instanceof SolanaServiceError) {
      return c.json(
        {
          error: err.message,
          code: err.code ?? (err.status === 503 ? 'rpc_unavailable' : 'tx_invalid'),
        },
        err.status
      );
    }
    return c.json({ error: 'On-chain transaction verification failed', code: 'tx_invalid' }, 400);
  }

  const result = await creditTicketPurchase(c.env, {
    txSig,
    walletAddress,
    tickets: verified.tickets,
    lamports: verified.lamports,
  });
  if ('conflict' in result) return duplicate();
  return c.json(result);
});

/**
 * Cashes out every unspent ticket at full price with one on-chain transfer to the player's
 * wallet. The balance drops to zero at once; the transfer is confirmed in the background.
 */
ticketRoutes.post('/refund', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;
  // The ticket an Arcade run rides on cannot be cashed out from under it: a chart that ran out
  // is charged first, and one still on the clock has to end
  await settleAbandonedRuns(c.env.DB, walletAddress, Date.now());
  if (await hasChartOnTheClock(c.env.DB, walletAddress)) {
    return c.json(
      { error: 'Finish your Arcade chart before cashing out', code: 'arcade_in_progress' },
      409
    );
  }
  const refund = await requestTicketRefund(c.env, walletAddress);
  if (!refund) {
    return c.json({ error: 'You have no tickets to cash out', code: 'no_tickets' }, 400);
  }
  if (refund.payout_state === 'SENT') {
    const confirming = confirmRefundSoon(c.env, refund.refund_id);
    try {
      c.executionCtx.waitUntil(confirming);
    } catch {
      // No ExecutionContext (tests): the cron reconciler confirms it instead
      void confirming.catch(() => undefined);
    }
  }
  return c.json(refund);
});
