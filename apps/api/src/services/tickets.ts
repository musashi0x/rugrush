import type { Bindings, Direction, TicketRefundRow } from '../types';
import { ARCADE_ON_THE_CLOCK_SQL, hasChartOnTheClock } from './arcadeRuns';
import {
  TICKET_LAMPORTS,
  broadcastVaultTransfer,
  getPayoutChainStatus,
  prepareVaultTransfer,
} from './solana';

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

/** How a ticket bet is stored in `blitz_bets.bet_tx_sig` (UNIQUE): no transaction, one id per swipe. */
export const TICKET_BET_PREFIX = 'ticket:';
export const ticketBetKey = (clientBetId: string): string => `${TICKET_BET_PREFIX}${clientBetId}`;
export const isTicketBetKey = (betTxSig: string): boolean => betTxSig.startsWith(TICKET_BET_PREFIX);

/** The wallet's ticket round whose clock is still running, if any. */
const LIVE_TICKET_ROUND = `SELECT 1 FROM blitz_bets
  WHERE wallet_address = ? AND status = 'ACTIVE' AND expires_at > ?
    AND bet_tx_sig LIKE '${TICKET_BET_PREFIX}%'`;

export interface TicketBetInput {
  betId: string;
  clientBetId: string;
  walletAddress: string;
  tokenAddress: string;
  tokenSymbol: string;
  direction: Direction;
  entryPrice: number;
  createdAt: number;
  expiresAt: number;
  durationSeconds: number;
  rugHunterBonus: boolean;
}

/**
 * Creates the bet and takes its ticket in one transaction. The bet row is only inserted when
 * the wallet holds a ticket, has no live ticket round, and has no scored Arcade chart on the
 * clock; the debit only happens when that row exists. So a ticket is never taken without a bet,
 * and never spent twice.
 */
export async function placeTicketBet(
  env: Bindings,
  bet: TicketBetInput
): Promise<'placed' | 'no_tickets' | 'round_in_progress' | 'arcade_in_progress' | 'duplicate'> {
  let inserted = 0;
  try {
    const [insertRes] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO blitz_bets (
           id, wallet_address, token_address, token_symbol, direction,
           amount_lamports, entry_price, bet_tx_sig, status, points_awarded,
           created_at, expires_at, duration_seconds, rug_hunter_bonus
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 0, ?, ?, ?, ?
         WHERE (SELECT blitz_tickets FROM users WHERE wallet_address = ?) >= 1
           AND NOT EXISTS (${LIVE_TICKET_ROUND})
           AND NOT EXISTS (
             SELECT 1 FROM arcade_rounds
             WHERE wallet_address = ? AND ${ARCADE_ON_THE_CLOCK_SQL}
           )`
      ).bind(
        bet.betId,
        bet.walletAddress,
        bet.tokenAddress,
        bet.tokenSymbol,
        bet.direction,
        TICKET_LAMPORTS,
        bet.entryPrice,
        ticketBetKey(bet.clientBetId),
        bet.createdAt,
        bet.expiresAt,
        bet.durationSeconds,
        bet.rugHunterBonus ? 1 : 0,
        bet.walletAddress,
        bet.walletAddress,
        bet.createdAt,
        bet.walletAddress
      ),
      env.DB.prepare(
        `UPDATE users SET blitz_tickets = blitz_tickets - 1, updated_at = ?
         WHERE wallet_address = ? AND blitz_tickets >= 1
           AND EXISTS (SELECT 1 FROM blitz_bets WHERE id = ?)`
      ).bind(bet.createdAt, bet.walletAddress, bet.betId),
    ]);
    inserted = Number(insertRes?.meta?.changes ?? 0);
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('unique')) return 'duplicate';
    throw err;
  }
  if (inserted === 1) return 'placed';
  if (await hasLiveTicketRound(env, bet.walletAddress, bet.createdAt)) return 'round_in_progress';
  if (await hasChartOnTheClock(env.DB, bet.walletAddress)) return 'arcade_in_progress';
  return 'no_tickets';
}

export async function hasLiveTicketRound(
  env: Bindings,
  walletAddress: string,
  now: number
): Promise<boolean> {
  return Boolean(
    await env.DB.prepare(`${LIVE_TICKET_ROUND} LIMIT 1`).bind(walletAddress, now).first()
  );
}

/** What the app is told about a cash-out. */
export interface TicketRefundView {
  refund_id: string;
  tickets: number;
  lamports: number;
  payout_tx_sig: string | null;
  payout_state: 'SENT' | 'CONFIRMED';
}

function refundView(row: TicketRefundRow): TicketRefundView {
  return {
    refund_id: row.id,
    tickets: Number(row.tickets),
    lamports: Number(row.lamports),
    payout_tx_sig: row.payout_tx_sig,
    payout_state: row.payout_state === 'CONFIRMED' ? 'CONFIRMED' : 'SENT',
  };
}

async function readRefund(env: Bindings, refundId: string): Promise<TicketRefundRow | null> {
  return env.DB.prepare('SELECT * FROM ticket_refunds WHERE id = ?')
    .bind(refundId)
    .first<TicketRefundRow>();
}

/** The wallet's newest cash-out that has not confirmed on-chain yet. */
export async function getPendingRefund(
  env: Bindings,
  walletAddress: string
): Promise<TicketRefundView | null> {
  const row = await env.DB.prepare(
    `SELECT * FROM ticket_refunds
     WHERE wallet_address = ? AND payout_state = 'SENT'
     ORDER BY created_at DESC LIMIT 1`
  )
    .bind(walletAddress)
    .first<TicketRefundRow>();
  return row ? refundView(row) : null;
}

/**
 * Signs a (new) transfer for a cash-out and persists it BEFORE broadcasting, guarded on the
 * signature we believe is current so two reconcilers can never both replace it.
 */
async function signAndPersistRefund(
  env: Bindings,
  refund: TicketRefundRow,
  previousSig: string | null
): Promise<boolean> {
  const prepared = await prepareVaultTransfer(
    env,
    refund.wallet_address,
    Number(refund.lamports),
    undefined,
    `blitz-refund:${refund.id}`
  );
  const res = await env.DB.prepare(
    `UPDATE ticket_refunds
     SET payout_tx_sig = ?, payout_raw_tx = ?, payout_last_valid_block_height = ?
     WHERE id = ? AND payout_state = 'SENT' AND payout_tx_sig IS ?`
  )
    .bind(
      prepared.signature,
      prepared.rawTxBase64,
      prepared.lastValidBlockHeight,
      refund.id,
      previousSig
    )
    .run();
  if (Number(res.meta?.changes ?? 0) !== 1) return false;
  await broadcastVaultTransfer(env, prepared.rawTxBase64);
  return true;
}

/**
 * Takes every unspent ticket off the wallet and owes it their full price, in one transaction.
 * The transfer is signed afterwards; if that fails the cash-out stays recorded as 'SENT' with
 * no transaction and `reconcileTicketRefunds` signs it later. Resolves null with no tickets.
 */
export async function requestTicketRefund(
  env: Bindings,
  walletAddress: string
): Promise<TicketRefundView | null> {
  const refundId = crypto.randomUUID();
  const now = Date.now();
  const [insertRes] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO ticket_refunds (id, wallet_address, tickets, lamports, created_at, payout_state)
       SELECT ?, wallet_address, blitz_tickets, blitz_tickets * ?, ?, 'SENT'
       FROM users WHERE wallet_address = ? AND blitz_tickets >= 1`
    ).bind(refundId, TICKET_LAMPORTS, now, walletAddress),
    env.DB.prepare(
      `UPDATE users SET blitz_tickets = 0, updated_at = ?
       WHERE wallet_address = ? AND EXISTS (SELECT 1 FROM ticket_refunds WHERE id = ?)`
    ).bind(now, walletAddress, refundId),
  ]);
  if (Number(insertRes?.meta?.changes ?? 0) !== 1) return null;

  const row = await readRefund(env, refundId);
  if (!row) return null;
  try {
    await signAndPersistRefund(env, row, null);
  } catch (err) {
    console.warn(
      `[Refund] cash-out ${refundId} deferred to reconciler:`,
      err instanceof Error ? err.message : err
    );
  }
  return refundView((await readRefund(env, refundId)) ?? row);
}

/**
 * Drives every cash-out in state 'SENT' to 'CONFIRMED', exactly like bet payouts:
 * confirmed -> mark it; still within its blockhash -> re-broadcast the same bytes;
 * expired, failed or never signed -> sign a fresh transaction.
 */
export async function reconcileTicketRefunds(
  env: Bindings,
  options?: { refundId?: string; limit?: number }
): Promise<{ confirmed: number; resent: number; resigned: number }> {
  const rows = options?.refundId
    ? await env.DB.prepare(`SELECT * FROM ticket_refunds WHERE id = ? AND payout_state = 'SENT'`)
        .bind(options.refundId)
        .all<TicketRefundRow>()
    : await env.DB.prepare(
        `SELECT * FROM ticket_refunds WHERE payout_state = 'SENT'
         ORDER BY created_at ASC LIMIT ?`
      )
        .bind(options?.limit ?? 25)
        .all<TicketRefundRow>();

  const summary = { confirmed: 0, resent: 0, resigned: 0 };

  for (const refund of rows.results ?? []) {
    try {
      if (
        !refund.payout_tx_sig ||
        !refund.payout_raw_tx ||
        refund.payout_last_valid_block_height == null
      ) {
        if (await signAndPersistRefund(env, refund, refund.payout_tx_sig ?? null)) {
          summary.resigned += 1;
        }
        continue;
      }

      const chain = await getPayoutChainStatus(
        env,
        refund.payout_tx_sig,
        Number(refund.payout_last_valid_block_height)
      );

      if (chain === 'confirmed') {
        const res = await env.DB.prepare(
          `UPDATE ticket_refunds SET payout_state = 'CONFIRMED', payout_raw_tx = NULL
           WHERE id = ? AND payout_state = 'SENT' AND payout_tx_sig = ?`
        )
          .bind(refund.id, refund.payout_tx_sig)
          .run();
        if (Number(res.meta?.changes ?? 0) === 1) summary.confirmed += 1;
      } else if (chain === 'pending') {
        if (await broadcastVaultTransfer(env, refund.payout_raw_tx)) summary.resent += 1;
      } else {
        if (await signAndPersistRefund(env, refund, refund.payout_tx_sig)) summary.resigned += 1;
      }
    } catch (err) {
      console.warn(
        `[Reconcile] cash-out ${refund.id} not reconciled:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return summary;
}

/** Polls one cash-out a few times right after it is requested, so it confirms without waiting for cron. */
export async function confirmRefundSoon(
  env: Bindings,
  refundId: string,
  attempts = 5,
  delayMs = 2_000
): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    const row = await readRefund(env, refundId);
    if (row?.payout_state !== 'SENT') return;
    await reconcileTicketRefunds(env, { refundId });
  }
}
