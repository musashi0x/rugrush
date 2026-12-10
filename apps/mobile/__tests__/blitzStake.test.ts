import { describe, expect, it } from 'vitest';
import {
  isTicketStake,
  settlementAmountLabel,
  stakeLabel,
  ticketSheetSummary,
} from '../src/utils/blitzStake';

describe('isTicketStake', () => {
  it('is true only for the ticket price', () => {
    expect(isTicketStake(2_500_000)).toBe(true);
    expect(isTicketStake(50_000_000)).toBe(false);
    expect(isTicketStake(undefined)).toBe(false);
  });
});

describe('stakeLabel', () => {
  it('names one ticket for a ticket round', () => {
    expect(stakeLabel(true)).toBe('1 ticket');
  });

  it('keeps the old wager amount for a round paid the old way', () => {
    expect(stakeLabel(false)).toBe('0.05 SOL');
  });
});

describe('settlementAmountLabel', () => {
  const ticket = { stakeLamports: 2_500_000 };

  it('shows the paid amount for a ticket win', () => {
    expect(settlementAmountLabel({ status: 'WON', ...ticket, payoutLamports: 4_750_000 })).toBe(
      '+0.00475 SOL',
    );
  });

  it('falls back to the ticket win amount when the server sent none', () => {
    expect(settlementAmountLabel({ status: 'WON', ...ticket, payoutLamports: null })).toBe(
      '+0.00475 SOL',
    );
  });

  it('says the ticket came back on a tie', () => {
    expect(settlementAmountLabel({ status: 'TIE', ...ticket, payoutLamports: 0 })).toBe(
      'Ticket returned',
    );
  });

  it('shows one ticket spent on a loss', () => {
    expect(settlementAmountLabel({ status: 'LOST', ...ticket, payoutLamports: 0 })).toBe(
      '−1 ticket',
    );
  });

  it('keeps the old amounts for a 0.05 SOL wager', () => {
    const legacy = { stakeLamports: 50_000_000 };
    expect(settlementAmountLabel({ status: 'WON', ...legacy, payoutLamports: 95_000_000 })).toBe(
      '+0.095 SOL',
    );
    expect(settlementAmountLabel({ status: 'TIE', ...legacy })).toBe('0.05 SOL refunded');
    expect(settlementAmountLabel({ status: 'LOST', ...legacy })).toBe('−0.05 SOL');
  });

  it('treats a result with no stake (an older server) as a 0.05 SOL wager', () => {
    expect(settlementAmountLabel({ status: 'WON' })).toBe('+0.095 SOL');
    expect(settlementAmountLabel({ status: 'TIE' })).toBe('0.05 SOL refunded');
    expect(settlementAmountLabel({ status: 'LOST' })).toBe('−0.05 SOL');
  });
});

describe('ticketSheetSummary', () => {
  it('describes a stack and a purchase', () => {
    expect(ticketSheetSummary({ tickets: 12, quantity: 20 })).toEqual({
      holding: '12 tickets · worth 0.03 SOL',
      total: '0.05 SOL + network fee',
      cashOut: 'Cash out 12 tickets → 0.03 SOL',
    });
  });

  it('uses the singular for one ticket', () => {
    expect(ticketSheetSummary({ tickets: 1, quantity: 1 })).toEqual({
      holding: '1 ticket · worth 0.0025 SOL',
      total: '0.0025 SOL + network fee',
      cashOut: 'Cash out 1 ticket → 0.0025 SOL',
    });
  });

  it('says so when the stack is empty', () => {
    expect(ticketSheetSummary({ tickets: 0, quantity: 1000 })).toEqual({
      holding: 'No tickets yet',
      total: '2.5 SOL + network fee',
      cashOut: 'Nothing to cash out',
    });
  });
});
