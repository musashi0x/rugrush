import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Keypair, Transaction } from '@solana/web3.js';
import { mwaTransport } from '../src/services/wallet/mwaTransport';

const transact = vi.hoisted(() => vi.fn());
vi.mock('@solana-mobile/mobile-wallet-adapter-protocol-web3js', () => ({ transact }));

const WALLET = Keypair.generate().publicKey.toBase58();
vi.mock('../src/services/wallet/mwaSession', () => ({
  authorizeSession: vi.fn(async () => ({
    walletAddress: WALLET,
    authToken: 'auth',
    accountAddressB64: 'b64',
  })),
  revokeAuthorization: vi.fn(),
}));

const session = { kind: 'mwa' as const, walletAddress: WALLET, authToken: 'auth', accountAddressB64: 'b64' };
const options = { session, minContextSlot: 1, connection: {} as never };

describe('mwaTransport.sendTransaction', () => {
  beforeEach(() => {
    // Braces matter: a function returned from beforeEach is run as a teardown
    transact.mockReset();
  });

  it('keeps the signature when closing the wallet session fails after the wallet sent', async () => {
    transact.mockImplementation(async (callback: (wallet: unknown) => Promise<unknown>) => {
      await callback({ signAndSendTransactions: async () => ['SentSig'] });
      // The library closes the session in a finally: a failure there replaces the result
      throw new Error('Local association cancelled by user');
    });
    const sent = await mwaTransport.sendTransaction(new Transaction(), options);
    expect(sent.signature).toBe('SentSig');
    expect(sent.session.walletAddress).toBe(WALLET);
  });

  it('still fails when the wallet never returned a signature', async () => {
    transact.mockImplementation(async () => {
      throw new Error('Local association cancelled by user');
    });
    await expect(mwaTransport.sendTransaction(new Transaction(), options)).rejects.toThrow(
      'Local association cancelled by user',
    );
  });
});
