import { PublicKey, SystemProgram } from '@solana/web3.js';
import { Buffer } from 'buffer';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/services/apiClient';
import {
  type TicketPurchaseIntent,
  advancePurchase,
  buildTicketPurchaseTransaction,
  cashOutFailure,
  clampTicketQuantity,
  formatSolAmount,
  maxAffordableTickets,
  parseTicketMemo,
  purchaseRetryDelayMs,
  restoreTicketPurchases,
  ticketPurchaseMemo,
  walletDefinitelyDeclined,
} from '../src/services/blitzTickets';

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => {}),
  deleteItemAsync: vi.fn(async () => {}),
}));

const WALLET = 'Ewp11ko4SQN6YnULwiCoHWq4qZJK8fnnu5S2UYSFzsPD';
const VAULT = 'EiGarMCXxsWa5SVxcskF2ULdw3LP7WDThWLxvUyeK3iV';
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

describe('ticket memo', () => {
  it('names the number of tickets', () => {
    expect(ticketPurchaseMemo(20)).toBe('blitz-tickets:20');
  });

  it('is read back, also in the form the RPC lists it', () => {
    expect(parseTicketMemo('blitz-tickets:20')).toBe(20);
    expect(parseTicketMemo('[16] blitz-tickets:20')).toBe(20);
    expect(parseTicketMemo('[15] blitz-tickets:1')).toBe(1);
  });

  it.each([
    'blitz:So11111111111111111111111111111111111111112:PUMP',
    'blitz-tickets:0',
    'blitz-tickets:1.5',
    'blitz-tickets:1001x',
    'blitz-tickets:',
    '',
    null,
    undefined,
  ])('is not a ticket purchase: %s', (memo) => {
    expect(parseTicketMemo(memo)).toBeNull();
  });
});

describe('buildTicketPurchaseTransaction', () => {
  it('pays the vault 0.0025 SOL per ticket and carries the memo', () => {
    const tx = buildTicketPurchaseTransaction({
      payer: new PublicKey(WALLET),
      vault: new PublicKey(VAULT),
      tickets: 20,
      recentBlockhash: '11111111111111111111111111111111',
    });
    expect(tx.feePayer?.toBase58()).toBe(WALLET);
    expect(tx.instructions).toHaveLength(2);

    const [transfer, memo] = tx.instructions;
    expect(transfer.programId.equals(SystemProgram.programId)).toBe(true);
    expect(transfer.keys[0].pubkey.toBase58()).toBe(WALLET);
    expect(transfer.keys[1].pubkey.toBase58()).toBe(VAULT);
    // System transfer data: u32 instruction index (2) + u64 lamports, little endian
    expect(Number(Buffer.from(transfer.data).readBigUInt64LE(4))).toBe(50_000_000);

    expect(memo.programId.toBase58()).toBe(MEMO_PROGRAM);
    expect(Buffer.from(memo.data).toString('utf8')).toBe('blitz-tickets:20');
  });

  it('refuses a quantity the server would not credit', () => {
    const build = (tickets: number) =>
      buildTicketPurchaseTransaction({
        payer: new PublicKey(WALLET),
        vault: new PublicKey(VAULT),
        tickets,
        recentBlockhash: '11111111111111111111111111111111',
      });
    expect(() => build(0)).toThrow();
    expect(() => build(1001)).toThrow();
    expect(() => build(2.5)).toThrow();
  });
});

describe('ticket quantities and amounts', () => {
  it('limits a purchase to what the wallet can pay, keeping the fee back', () => {
    expect(maxAffordableTickets(null)).toBe(1000);
    expect(maxAffordableTickets(0)).toBe(0);
    expect(maxAffordableTickets(2_500_000)).toBe(0); // nothing left for the fee
    expect(maxAffordableTickets(2_510_000)).toBe(1);
    expect(maxAffordableTickets(50_010_000)).toBe(20);
    expect(maxAffordableTickets(1_000_000_000_000)).toBe(1000);
  });

  it('keeps a chosen quantity inside 1..max', () => {
    expect(clampTicketQuantity(20, 100)).toBe(20);
    expect(clampTicketQuantity(0, 100)).toBe(1);
    expect(clampTicketQuantity(500, 100)).toBe(100);
    expect(clampTicketQuantity(7.9, 100)).toBe(7);
    expect(clampTicketQuantity(Number.NaN, 100)).toBe(1);
    expect(clampTicketQuantity(5, 0)).toBe(1);
  });

  it('writes lamports as SOL without trailing zeros', () => {
    expect(formatSolAmount(2_500_000)).toBe('0.0025');
    expect(formatSolAmount(4_750_000)).toBe('0.00475');
    expect(formatSolAmount(50_000_000)).toBe('0.05');
    expect(formatSolAmount(2_500_000_000)).toBe('2.5');
    expect(formatSolAmount(1_000_000_000)).toBe('1');
    expect(formatSolAmount(0)).toBe('0');
  });
});

const intent = (over: Partial<TicketPurchaseIntent> = {}): TicketPurchaseIntent => ({
  walletAddress: WALLET,
  tickets: 20,
  createdAt: 1_700_000_000_000,
  lastValidBlockHeight: 900,
  txSignature: 'PurchaseSig',
  lastError: null,
  ...over,
});

function deps(over: Partial<Parameters<typeof advancePurchase>[1]> = {}) {
  return {
    waitForSignature: vi.fn(async () => 'confirmed' as const),
    purchase: vi.fn(async () => ({ tickets: 20, credited: 20 })),
    restore: vi.fn(async () => null),
    isBlockhashExpired: vi.fn(async () => false),
    ...over,
  };
}

describe('advancePurchase', () => {
  it('credits a confirmed purchase', async () => {
    const d = deps();
    expect(await advancePurchase(intent(), d)).toEqual({
      kind: 'credited',
      tickets: 20,
      credited: 20,
    });
    expect(d.purchase).toHaveBeenCalledWith('PurchaseSig');
  });

  it('still asks the server when the app could not see the confirmation in time', async () => {
    const d = deps({ waitForSignature: vi.fn(async () => 'timeout' as const) });
    expect((await advancePurchase(intent(), d)).kind).toBe('credited');
  });

  it('keeps the purchase pending while the server cannot verify it yet', async () => {
    for (const err of [
      new ApiError(400, 'not indexed', undefined, 'tx_not_indexed'),
      new ApiError(503, 'rpc down', undefined, 'rpc_unavailable'),
      new ApiError(0, 'offline'),
      new Error('network'),
    ]) {
      const d = deps({
        purchase: vi.fn(async () => {
          throw err;
        }),
      });
      const step = await advancePurchase(intent(), d);
      expect(step.kind).toBe('pending');
    }
  });

  it('drops a purchase the server will never credit, and says why', async () => {
    for (const err of [
      new ApiError(400, 'Transaction is not a ticket purchase', undefined, 'tx_invalid'),
      new ApiError(409, 'This transaction was already used', undefined, 'tx_invalid'),
    ]) {
      const d = deps({
        purchase: vi.fn(async () => {
          throw err;
        }),
      });
      const step = await advancePurchase(intent(), d);
      expect(step).toMatchObject({ kind: 'cleared' });
      expect((step as { reason: string }).reason).toContain(err.message);
    }
  });

  it('drops a transaction that expired or failed: nothing left the wallet', async () => {
    for (const outcome of ['expired', 'failed'] as const) {
      const d = deps({ waitForSignature: vi.fn(async () => outcome) });
      const step = await advancePurchase(intent(), d);
      expect(step.kind).toBe('cleared');
      expect((step as { reason: string }).reason).toMatch(/nothing left your wallet/i);
      expect(d.purchase).not.toHaveBeenCalled();
    }
  });

  it('finds a purchase the app never saw the signature of (killed while the wallet was open)', async () => {
    const d = deps({ restore: vi.fn(async () => ({ tickets: 20, credited: 20 })) });
    expect(await advancePurchase(intent({ txSignature: null }), d)).toEqual({
      kind: 'credited',
      tickets: 20,
      credited: 20,
    });
    expect(d.waitForSignature).not.toHaveBeenCalled();
    expect(d.purchase).not.toHaveBeenCalled();
  });

  it('waits when nothing was found yet, and lets go once the transaction can no longer land', async () => {
    const waiting = deps();
    expect((await advancePurchase(intent({ txSignature: null }), waiting)).kind).toBe('pending');

    const expired = deps({ isBlockhashExpired: vi.fn(async () => true) });
    expect((await advancePurchase(intent({ txSignature: null }), expired)).kind).toBe('cleared');

    // A restore that found purchases already credited earlier is not this one arriving
    const old = deps({
      restore: vi.fn(async () => ({ tickets: 20, credited: 0 })),
      isBlockhashExpired: vi.fn(async () => true),
    });
    expect((await advancePurchase(intent({ txSignature: null }), old)).kind).toBe('cleared');
  });

  it('keeps waiting when the wallet history cannot be read', async () => {
    const d = deps({
      restore: vi.fn(async () => {
        throw new Error('RPC 503');
      }),
      isBlockhashExpired: vi.fn(async () => true),
    });
    expect((await advancePurchase(intent({ txSignature: null }), d)).kind).toBe('pending');
  });
});

describe('restoreTicketPurchases', () => {
  it('submits every ticket purchase in the wallet history and nothing else', async () => {
    let balance = 0;
    const purchase = vi.fn(async (sig: string) => {
      if (sig === 'AlreadyCredited') return { tickets: balance, credited: 0 };
      balance += 20;
      return { tickets: balance, credited: 20 };
    });
    const result = await restoreTicketPurchases({
      listSignatures: async () => [
        { signature: 'Missed', memo: '[16] blitz-tickets:20', err: null },
        { signature: 'AlreadyCredited', memo: '[16] blitz-tickets:20', err: null },
        { signature: 'FailedOnChain', memo: '[16] blitz-tickets:20', err: { Custom: 1 } },
        { signature: 'Wager', memo: '[52] blitz:Tok:PUMP', err: null },
        { signature: 'Plain', memo: null, err: null },
      ],
      purchase,
    });
    expect(purchase.mock.calls.map((c) => c[0])).toEqual(['Missed', 'AlreadyCredited']);
    expect(result).toEqual({ tickets: 20, credited: 20 });
  });

  it('finds nothing in a history without purchases', async () => {
    const purchase = vi.fn();
    expect(
      await restoreTicketPurchases({
        listSignatures: async () => [{ signature: 'Plain', memo: null, err: null }],
        purchase,
      }),
    ).toBeNull();
    expect(purchase).not.toHaveBeenCalled();
  });

  it("skips a transaction the server refuses, and still credits the others", async () => {
    const purchase = vi.fn(async (sig: string) => {
      if (sig === 'NotMine') throw new ApiError(409, 'already used', undefined, 'tx_invalid');
      return { tickets: 5, credited: 5 };
    });
    expect(
      await restoreTicketPurchases({
        listSignatures: async () => [
          { signature: 'NotMine', memo: 'blitz-tickets:5', err: null },
          { signature: 'Mine', memo: 'blitz-tickets:5', err: null },
        ],
        purchase,
      }),
    ).toEqual({ tickets: 5, credited: 5 });
  });

  it('gives up for now when the server cannot be reached, so nothing is assumed lost', async () => {
    await expect(
      restoreTicketPurchases({
        listSignatures: async () => [{ signature: 'S', memo: 'blitz-tickets:5', err: null }],
        purchase: async () => {
          throw new ApiError(0, 'offline');
        },
      }),
    ).rejects.toBeInstanceOf(ApiError);
  });
});

describe('walletDefinitelyDeclined', () => {
  it('is sure only when the wallet itself said no', () => {
    for (const err of [
      Object.assign(new Error('declined'), { code: 'ERROR_NOT_SIGNED' }),
      Object.assign(new Error('authorization failed'), { code: 'ERROR_AUTHORIZATION_FAILED' }),
      Object.assign(new Error('x'), { code: -1 }),
      Object.assign(new Error('x'), { code: -3 }),
      Object.assign(new Error('x'), { code: 'request-declined' }),
      Object.assign(new Error('x'), { code: 'authorization-declined' }),
      Object.assign(new Error('x'), { code: 'cancelled' }),
      Object.assign(new Error('no wallet'), { code: 'ERROR_WALLET_NOT_FOUND' }),
      Object.assign(new Error('other account'), { name: 'WalletAccountMismatchError' }),
    ]) {
      expect(walletDefinitelyDeclined(err)).toBe(true);
    }
  });

  it('does not take a broken or slow wallet session for a refusal: the wallet may have sent it', () => {
    for (const err of [
      new Error('Local association cancelled by user'),
      Object.assign(new Error('session closed'), { code: 'ERROR_SESSION_CLOSED' }),
      Object.assign(new Error('timed out'), { code: 'ERROR_SESSION_TIMEOUT' }),
      new Error('Wallet returned no transaction signature.'),
      new Error('The wallet did not answer in time.'),
      'cancelled',
      null,
    ]) {
      expect(walletDefinitelyDeclined(err)).toBe(false);
    }
  });
});

describe('advancePurchase without a signature', () => {
  it('never declares a purchase dead on a block height read AFTER the wallet history', async () => {
    // The transaction lands in the last valid blocks while the history is being read
    let historyRead = false;
    const d = deps({
      restore: vi.fn(async () => {
        historyRead = true;
        return null;
      }),
      isBlockhashExpired: vi.fn(async () => historyRead),
    });
    const step = await advancePurchase(intent({ txSignature: null }), d);
    expect(step.kind).toBe('pending');
  });

  it('declares it dead only when it had expired before the history was read and is not there', async () => {
    const isBlockhashExpired = vi.fn(async () => true);
    const restore = vi.fn(async () => null);
    const step = await advancePurchase(
      intent({ txSignature: null }),
      deps({ isBlockhashExpired, restore }),
    );
    expect(step.kind).toBe('cleared');
    expect(isBlockhashExpired.mock.invocationCallOrder[0]).toBeLessThan(
      restore.mock.invocationCallOrder[0],
    );
  });
});

describe('purchaseRetryDelayMs', () => {
  it('backs off from 5 seconds to a steady 30 seconds', () => {
    expect([0, 1, 2, 3, 10].map(purchaseRetryDelayMs)).toEqual([
      5_000, 10_000, 20_000, 30_000, 30_000,
    ]);
  });
});

describe('cashOutFailure', () => {
  it('says the stack is unchanged only when the server refused', () => {
    expect(cashOutFailure(new ApiError(400, 'no tickets', undefined, 'no_tickets'))).toEqual({
      stackUnknown: false,
      message: 'The cash-out could not be started. Your tickets are unchanged.',
    });
  });

  it('does not claim anything when the answer was lost', () => {
    for (const err of [new ApiError(0, 'offline'), new ApiError(502, 'bad gateway'), new Error('timeout')]) {
      const failure = cashOutFailure(err);
      expect(failure.stackUnknown).toBe(true);
      expect(failure.message).not.toMatch(/unchanged/i);
    }
  });
});
