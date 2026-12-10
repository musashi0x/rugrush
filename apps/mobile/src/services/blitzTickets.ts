import * as SecureStore from 'expo-secure-store';
import {
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import { Buffer } from 'buffer';
import { SOLANA_CONSTANTS } from '../config/env';
import type { BlitzTicketPurchaseResponse } from '../types/api';
import { ApiError } from './apiClient';

/**
 * Blitz tickets on the device: building the purchase, and never losing one that was paid for.
 *
 * A purchase is saved as an intent BEFORE the wallet opens and gets its signature as soon as the
 * wallet returns one. Whatever happens next (lost response, app killed, slow RPC), the intent is
 * still there on the next launch and `advancePurchase` carries it to "credited" or to a state
 * where it is certain that nothing left the wallet.
 */

const TICKET_MEMO_PREFIX = 'blitz-tickets:';
const TICKET_MEMO_PATTERN = /^(?:\[\d+\] )?blitz-tickets:([1-9]\d{0,3})$/;

export function ticketPurchaseMemo(tickets: number): string {
  return `${TICKET_MEMO_PREFIX}${tickets}`;
}

/**
 * The number of tickets a memo names, or null when it is not a ticket purchase. Accepts the
 * `[length] text` form `getSignaturesForAddress` reports memos in.
 */
export function parseTicketMemo(memo: string | null | undefined): number | null {
  const match = memo?.trim().match(TICKET_MEMO_PATTERN);
  if (!match) return null;
  const tickets = Number(match[1]);
  return tickets <= SOLANA_CONSTANTS.BLITZ_MAX_TICKETS_PER_PURCHASE ? tickets : null;
}

export function buildTicketPurchaseTransaction(params: {
  payer: PublicKey;
  vault: PublicKey;
  tickets: number;
  recentBlockhash: string;
}): Transaction {
  const { tickets } = params;
  if (
    !Number.isInteger(tickets) ||
    tickets < 1 ||
    tickets > SOLANA_CONSTANTS.BLITZ_MAX_TICKETS_PER_PURCHASE
  ) {
    throw new Error(
      `Choose between 1 and ${SOLANA_CONSTANTS.BLITZ_MAX_TICKETS_PER_PURCHASE} tickets.`,
    );
  }

  const tx = new Transaction({
    feePayer: params.payer,
    recentBlockhash: params.recentBlockhash,
  });
  tx.add(
    SystemProgram.transfer({
      fromPubkey: params.payer,
      toPubkey: params.vault,
      lamports: tickets * SOLANA_CONSTANTS.BLITZ_TICKET_LAMPORTS,
    }),
    new TransactionInstruction({
      keys: [{ pubkey: params.payer, isSigner: true, isWritable: false }],
      programId: new PublicKey(SOLANA_CONSTANTS.SPL_MEMO_PROGRAM_ID),
      data: Buffer.from(ticketPurchaseMemo(tickets), 'utf8'),
    }),
  );
  return tx;
}

/** How many tickets a balance can pay for after the network fee. Unknown balance: no limit shown. */
export function maxAffordableTickets(balanceLamports: number | null): number {
  const cap = SOLANA_CONSTANTS.BLITZ_MAX_TICKETS_PER_PURCHASE;
  if (balanceLamports === null) return cap;
  const spendable = balanceLamports - SOLANA_CONSTANTS.BLITZ_PURCHASE_FEE_BUFFER_LAMPORTS;
  if (spendable <= 0) return 0;
  return Math.min(cap, Math.floor(spendable / SOLANA_CONSTANTS.BLITZ_TICKET_LAMPORTS));
}

export function clampTicketQuantity(quantity: number, max: number): number {
  if (!Number.isFinite(quantity)) return 1;
  return Math.max(1, Math.min(Math.floor(quantity), Math.max(1, max)));
}

export { formatSolAmount } from '../utils/format';

// ---------------------------------------------------------------------------------------------
// The saved purchase
// ---------------------------------------------------------------------------------------------

export interface TicketPurchaseIntent {
  walletAddress: string;
  tickets: number;
  createdAt: number;
  lastValidBlockHeight: number | null;
  /** null until the wallet returns: with MWA the wallet may broadcast before the app learns it. */
  txSignature: string | null;
  lastError?: string | null;
}

const PURCHASE_INTENT_KEY = 'rugrush_blitz_ticket_purchase';

function isPurchaseIntent(value: unknown): value is TicketPurchaseIntent {
  const v = value as TicketPurchaseIntent | null;
  return Boolean(
    v &&
      typeof v.walletAddress === 'string' &&
      Number.isInteger(v.tickets) &&
      v.tickets >= 1 &&
      Number.isFinite(v.createdAt) &&
      (v.txSignature === null || typeof v.txSignature === 'string'),
  );
}

export async function loadPurchaseIntent(
  walletAddress: string,
): Promise<TicketPurchaseIntent | null> {
  try {
    const raw = await SecureStore.getItemAsync(PURCHASE_INTENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!isPurchaseIntent(parsed)) return null;
    return parsed.walletAddress === walletAddress ? parsed : null;
  } catch {
    return null;
  }
}

export async function savePurchaseIntent(intent: TicketPurchaseIntent): Promise<void> {
  try {
    await SecureStore.setItemAsync(PURCHASE_INTENT_KEY, JSON.stringify(intent));
  } catch (err) {
    console.warn('[RugRush] could not persist the ticket purchase:', err);
  }
}

export async function clearPurchaseIntent(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(PURCHASE_INTENT_KEY);
  } catch {
    // Nothing stored
  }
}

// ---------------------------------------------------------------------------------------------
// Carrying a purchase to its end
// ---------------------------------------------------------------------------------------------

/** Codes a wallet answers with when it (or the player in it) refused: nothing was signed. */
const WALLET_DECLINE_CODES: ReadonlySet<unknown> = new Set([
  // Mobile Wallet Adapter protocol
  'ERROR_AUTHORIZATION_FAILED',
  'ERROR_NOT_SIGNED',
  -1,
  -3,
  // No wallet app to open
  'ERROR_WALLET_NOT_FOUND',
  // Seeker Connect
  'cancelled',
  'authorization-declined',
  'request-declined',
]);

/**
 * True only when it is certain the wallet sent nothing: it answered with a refusal, there is no
 * wallet, or it offered another account (checked before anything is signed).
 *
 * Everything else — a session that closed, timed out or broke — proves nothing: the wallet may
 * have broadcast the purchase before the session failed. Those keep the saved purchase.
 */
export function walletDefinitelyDeclined(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { code, name } = err as { code?: unknown; name?: unknown };
  return name === 'WalletAccountMismatchError' || WALLET_DECLINE_CODES.has(code);
}

const PURCHASE_RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 30_000];

/** How long to wait before automatic check number `attempt` (0-based) of an unfinished purchase. */
export function purchaseRetryDelayMs(attempt: number): number {
  return PURCHASE_RETRY_DELAYS_MS[Math.min(Math.max(0, attempt), PURCHASE_RETRY_DELAYS_MS.length - 1)];
}

/**
 * What to tell the player when a cash-out request failed. Only a refusal from the server means
 * the stack is unchanged; a lost answer may hide a cash-out that went through.
 */
export function cashOutFailure(err: unknown): { stackUnknown: boolean; message: string } {
  if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
    return {
      stackUnknown: false,
      message: 'The cash-out could not be started. Your tickets are unchanged.',
    };
  }
  return {
    stackUnknown: true,
    message:
      'The server did not answer. If the cash-out went through, your stack shows 0 and the SOL is on its way.',
  };
}

export type PurchaseStep =
  | { kind: 'credited'; tickets: number; credited: number }
  /** Certain that nothing more will be credited for this purchase; `reason` is shown once. */
  | { kind: 'cleared'; reason: string }
  /** Not settled yet: keep the intent and try again later. */
  | { kind: 'pending'; reason: string };

/** The server will never credit this transaction, so retrying is pointless. */
function isTerminalPurchaseError(err: unknown): err is ApiError {
  return err instanceof ApiError && (err.status === 409 || err.code === 'tx_invalid');
}

export interface AdvancePurchaseDeps {
  waitForSignature: (
    signature: string,
    lastValidBlockHeight: number | null,
  ) => Promise<'confirmed' | 'expired' | 'failed' | 'timeout' | 'aborted'>;
  purchase: (signature: string) => Promise<BlitzTicketPurchaseResponse>;
  /** Looks for purchases in the wallet's own history; see `restoreTicketPurchases`. */
  restore: () => Promise<{ tickets: number; credited: number } | null>;
  isBlockhashExpired: (lastValidBlockHeight: number | null) => Promise<boolean>;
}

const NOTHING_LEFT = 'The purchase never reached Solana. Nothing left your wallet.';

/** Takes one saved purchase as far as it can go right now. */
export async function advancePurchase(
  intent: TicketPurchaseIntent,
  deps: AdvancePurchaseDeps,
): Promise<PurchaseStep> {
  if (!intent.txSignature) {
    // The app never learned the signature (killed or frozen while the wallet was open, or the
    // wallet session broke). If the wallet did send the transaction, it is in the wallet's
    // history with our memo.
    //
    // Expiry is read BEFORE the history: only a transaction that could no longer land when the
    // history was read, and is not in it, is certain never to arrive.
    let expiredBeforeLooking = false;
    try {
      expiredBeforeLooking = await deps.isBlockhashExpired(intent.lastValidBlockHeight);
    } catch {
      expiredBeforeLooking = false;
    }
    let found: { tickets: number; credited: number } | null;
    try {
      found = await deps.restore();
    } catch {
      return { kind: 'pending', reason: 'Checking your wallet for the ticket purchase…' };
    }
    if (found && found.credited > 0) {
      return { kind: 'credited', tickets: found.tickets, credited: found.credited };
    }
    return expiredBeforeLooking
      ? { kind: 'cleared', reason: NOTHING_LEFT }
      : { kind: 'pending', reason: 'Waiting for your wallet to send the ticket purchase…' };
  }

  const outcome = await deps.waitForSignature(intent.txSignature, intent.lastValidBlockHeight);
  if (outcome === 'expired') return { kind: 'cleared', reason: NOTHING_LEFT };
  if (outcome === 'failed') {
    return {
      kind: 'cleared',
      reason: 'The purchase failed on Solana. Nothing left your wallet.',
    };
  }
  if (outcome === 'aborted') {
    return { kind: 'pending', reason: 'Paused. Tap Retry now to check your purchase.' };
  }

  // confirmed, or still unknown to this device: the server decides
  try {
    const res = await deps.purchase(intent.txSignature);
    return { kind: 'credited', tickets: res.tickets, credited: res.credited };
  } catch (err) {
    if (isTerminalPurchaseError(err)) {
      return {
        kind: 'cleared',
        reason: `The server did not accept this purchase: ${err.message}`,
      };
    }
    return {
      kind: 'pending',
      reason:
        err instanceof ApiError && err.code === 'tx_not_indexed'
          ? 'Waiting for Devnet to index your purchase…'
          : 'Could not reach the server to credit your tickets. They are safe — retrying.',
    };
  }
}

/**
 * Finds ticket purchases in the wallet's recent transactions and hands each to the server, which
 * credits a transaction at most once. Resolves the balance and how many tickets this call added,
 * or null when the history holds no purchase. Throws when the server cannot be reached, so the
 * caller never mistakes "could not ask" for "nothing to restore".
 */
export async function restoreTicketPurchases(deps: {
  listSignatures: () => Promise<{ signature: string; memo: string | null; err: unknown }[]>;
  purchase: (signature: string) => Promise<BlitzTicketPurchaseResponse>;
}): Promise<{ tickets: number; credited: number } | null> {
  const candidates = (await deps.listSignatures()).filter(
    (entry) => !entry.err && parseTicketMemo(entry.memo) !== null,
  );

  // Each answer carries the balance after that call, so the last one is the final balance
  let tickets: number | null = null;
  let credited = 0;
  for (const entry of candidates) {
    try {
      const res = await deps.purchase(entry.signature);
      tickets = res.tickets;
      credited += res.credited;
    } catch (err) {
      if (isTerminalPurchaseError(err)) continue; // not ours, or already used elsewhere
      throw err;
    }
  }
  return tickets === null ? null : { tickets, credited };
}
