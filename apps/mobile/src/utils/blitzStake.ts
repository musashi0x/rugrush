import { SOLANA_CONSTANTS } from '../config/env';
import { formatSolAmount } from './format';

/**
 * The words the Blitz screen uses for what a round costs and what it paid.
 *
 * A round is normally paid with one prepaid ticket. A round that was paid the old way (a
 * 0.05 SOL transfer per call, from an earlier version of the app) keeps its old amounts, so a
 * player who updates mid-round still reads the numbers that match their wallet.
 */

const LEGACY_STAKE_LABEL = '0.05 SOL';
const LEGACY_WIN_LABEL = '0.095 SOL';

/** True for a round paid with a ticket; false for a 0.05 SOL wager or an unknown stake. */
export function isTicketStake(stakeLamports: number | undefined): boolean {
  return stakeLamports === SOLANA_CONSTANTS.BLITZ_TICKET_LAMPORTS;
}

function countTickets(tickets: number): string {
  return `${tickets} ticket${tickets === 1 ? '' : 's'}`;
}

export function stakeLabel(isTicket: boolean): string {
  return isTicket ? '1 ticket' : LEGACY_STAKE_LABEL;
}

/** The big amount line on the result card. A missing stake means an older server: 0.05 SOL. */
export function settlementAmountLabel(p: {
  status: 'WON' | 'LOST' | 'TIE';
  stakeLamports?: number;
  payoutLamports?: number | null;
}): string {
  if (!isTicketStake(p.stakeLamports)) {
    if (p.status === 'WON') return `+${LEGACY_WIN_LABEL}`;
    if (p.status === 'TIE') return `${LEGACY_STAKE_LABEL} refunded`;
    return `−${LEGACY_STAKE_LABEL}`;
  }
  if (p.status === 'WON') {
    const paid = p.payoutLamports ?? SOLANA_CONSTANTS.BLITZ_TICKET_WIN_PAYOUT_LAMPORTS;
    return `+${formatSolAmount(paid)} SOL`;
  }
  if (p.status === 'TIE') return 'Ticket returned';
  return '−1 ticket';
}

/** The three amount lines of the ticket sheet. */
export function ticketSheetSummary(p: { tickets: number; quantity: number }): {
  holding: string;
  total: string;
  cashOut: string;
} {
  const price = SOLANA_CONSTANTS.BLITZ_TICKET_LAMPORTS;
  const worth = formatSolAmount(p.tickets * price);
  return {
    holding: p.tickets > 0 ? `${countTickets(p.tickets)} · worth ${worth} SOL` : 'No tickets yet',
    total: `${formatSolAmount(p.quantity * price)} SOL + network fee`,
    cashOut:
      p.tickets > 0 ? `Cash out ${countTickets(p.tickets)} → ${worth} SOL` : 'Nothing to cash out',
  };
}
