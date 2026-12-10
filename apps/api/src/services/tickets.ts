import type { Bindings } from '../types';

/**
 * Blitz tickets. The balance is `users.blitz_tickets`; every change to it shares one D1 batch
 * (a transaction) with the row that justifies it, so no path can credit or debit a ticket
 * without that row existing.
 */

export async function getTicketBalance(env: Bindings, walletAddress: string): Promise<number> {
  const n = await env.DB.prepare('SELECT blitz_tickets AS n FROM users WHERE wallet_address = ?')
    .bind(walletAddress)
    .first<number>('n');
  return Number(n ?? 0);
}

export async function findTicketPurchase(
  env: Bindings,
  txSig: string
): Promise<{ wallet_address: string; tickets: number } | null> {
  return env.DB.prepare('SELECT wallet_address, tickets FROM ticket_purchases WHERE tx_sig = ?')
    .bind(txSig)
    .first<{ wallet_address: string; tickets: number }>();
}

/**
 * Records a verified purchase and credits its tickets, atomically and once per signature.
 * A signature that is already recorded credits nothing: `credited` is 0 for its owner, and
 * another wallet gets `conflict`.
 */
export async function creditTicketPurchase(
  env: Bindings,
  p: { txSig: string; walletAddress: string; tickets: number; lamports: number }
): Promise<{ credited: number; tickets: number } | { conflict: 'other_wallet' }> {
  const now = Date.now();
  let credited = p.tickets;
  try {
    await env.DB.batch([
      // Fails on a repeated signature, which rolls the credit back with it
      env.DB.prepare(
        `INSERT INTO ticket_purchases (tx_sig, wallet_address, tickets, lamports, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(p.txSig, p.walletAddress, p.tickets, p.lamports, now),
      env.DB.prepare(
        `UPDATE users SET blitz_tickets = blitz_tickets + ?, updated_at = ?
         WHERE wallet_address = ?`
      ).bind(p.tickets, now, p.walletAddress),
    ]);
  } catch (err) {
    const existing = await findTicketPurchase(env, p.txSig);
    if (!existing) throw err;
    if (existing.wallet_address !== p.walletAddress) return { conflict: 'other_wallet' };
    credited = 0;
  }
  return { credited, tickets: await getTicketBalance(env, p.walletAddress) };
}
