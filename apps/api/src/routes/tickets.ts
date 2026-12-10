import { Hono } from 'hono';
import { requireAuth } from '../middleware/auth';
import { SolanaServiceError, verifyTicketPurchaseTransaction } from '../services/solana';
import { creditTicketPurchase, findTicketPurchase, getTicketBalance } from '../services/tickets';
import type { AppEnv } from '../types';

/** Mounted at /api/blitz/tickets. */
export const ticketRoutes = new Hono<AppEnv>();

ticketRoutes.get('/', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;
  return c.json({
    tickets: await getTicketBalance(c.env, walletAddress),
    pending_refund: null,
  });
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
