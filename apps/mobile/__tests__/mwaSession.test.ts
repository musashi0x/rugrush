import { Keypair } from '@solana/web3.js';
import { Buffer } from 'buffer';
import { describe, expect, it, vi } from 'vitest';
import {
  WalletAccountMismatchError,
  authorizeSession,
  mwaAddressToBase58,
  revokeAuthorization,
} from '../src/services/wallet/mwaSession';

const KEY_A = Keypair.generate().publicKey;
const KEY_B = Keypair.generate().publicKey;
const ADDR_A_B64 = Buffer.from(KEY_A.toBytes()).toString('base64');
const ADDR_B_B64 = Buffer.from(KEY_B.toBytes()).toString('base64');
const ADDR_A_BASE58 = KEY_A.toBase58();

function authResult(addressB64: string, authToken = 'new') {
  return { auth_token: authToken, accounts: [{ address: addressB64 }] };
}

describe('mwaAddressToBase58', () => {
  it('converts the base64 address the wallet returns', () => {
    expect(mwaAddressToBase58(ADDR_A_B64)).toBe(ADDR_A_BASE58);
  });

  it('accepts an address that is already base58', () => {
    expect(mwaAddressToBase58(ADDR_A_BASE58)).toBe(ADDR_A_BASE58);
  });
});

describe('authorizeSession', () => {
  it('reuses the cached token and returns the token the wallet hands back', async () => {
    const wallet = { authorize: vi.fn().mockResolvedValue(authResult(ADDR_A_B64)) };

    const auth = await authorizeSession(wallet, { cachedAuthToken: 'old' });

    expect(wallet.authorize).toHaveBeenCalledTimes(1);
    expect(wallet.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ auth_token: 'old', chain: 'solana:devnet' }),
    );
    expect(auth).toEqual({
      authToken: 'new',
      accountAddressB64: ADDR_A_B64,
      walletAddress: ADDR_A_BASE58,
    });
  });

  it('falls back to a fresh authorization when the cached token is rejected', async () => {
    const wallet = {
      authorize: vi
        .fn()
        .mockRejectedValueOnce(new Error('auth token not valid'))
        .mockResolvedValueOnce(authResult(ADDR_A_B64, 'fresh')),
    };

    const auth = await authorizeSession(wallet, { cachedAuthToken: 'stale' });

    expect(wallet.authorize).toHaveBeenCalledTimes(2);
    expect(wallet.authorize.mock.calls[1][0]).not.toHaveProperty('auth_token');
    expect(auth.authToken).toBe('fresh');
  });

  it('authorizes without a token when none is cached', async () => {
    const wallet = { authorize: vi.fn().mockResolvedValue(authResult(ADDR_A_B64)) };

    await authorizeSession(wallet);

    expect(wallet.authorize).toHaveBeenCalledTimes(1);
    expect(wallet.authorize.mock.calls[0][0]).not.toHaveProperty('auth_token');
  });

  it('refuses a different account than the signed-in wallet', async () => {
    const wallet = { authorize: vi.fn().mockResolvedValue(authResult(ADDR_B_B64)) };

    await expect(
      authorizeSession(wallet, { expectedWalletAddress: ADDR_A_BASE58 }),
    ).rejects.toBeInstanceOf(WalletAccountMismatchError);
  });

  it('accepts the same account as the signed-in wallet', async () => {
    const wallet = { authorize: vi.fn().mockResolvedValue(authResult(ADDR_A_B64)) };

    const auth = await authorizeSession(wallet, { expectedWalletAddress: ADDR_A_BASE58 });

    expect(auth.walletAddress).toBe(ADDR_A_BASE58);
  });

  it('finds the signed-in account when the wallet lists another one first', async () => {
    const wallet = {
      authorize: vi.fn().mockResolvedValue({
        auth_token: 'new',
        accounts: [{ address: ADDR_B_B64 }, { address: ADDR_A_B64 }],
      }),
    };

    const auth = await authorizeSession(wallet, { expectedWalletAddress: ADDR_A_BASE58 });

    expect(auth.walletAddress).toBe(ADDR_A_BASE58);
    expect(auth.accountAddressB64).toBe(ADDR_A_B64);
  });

  it('throws when the wallet returns no account', async () => {
    const wallet = { authorize: vi.fn().mockResolvedValue({ auth_token: 't', accounts: [] }) };

    await expect(authorizeSession(wallet)).rejects.toThrow('No wallet account');
  });
});

describe('authorizeSession with a sign-in payload', () => {
  const PAYLOAD = {
    domain: 'rugrush.app',
    statement: 'Sign in to RugRush. This does not move any funds.',
    uri: 'https://rugrush.app',
    version: '1',
    chainId: 'solana:devnet',
    nonce: 'a1b2c3d4e5f60718',
    issuedAt: '2026-12-10T12:00:00.000Z',
    expirationTime: '2026-12-10T12:05:00.000Z',
  } as const;

  it('sends the payload with the authorization and returns what the wallet signed', async () => {
    const wallet = {
      authorize: vi.fn().mockResolvedValue({
        ...authResult(ADDR_A_B64),
        sign_in_result: { address: ADDR_A_B64, signed_message: 'bXNn', signature: 'c2ln' },
      }),
    };

    const auth = await authorizeSession(wallet, { cachedAuthToken: 'old', signInPayload: PAYLOAD });

    expect(wallet.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ auth_token: 'old', sign_in_payload: PAYLOAD }),
    );
    expect(auth.signIn).toEqual({ signedMessageB64: 'bXNn', signatureB64: 'c2ln' });
    expect(auth.walletAddress).toBe(ADDR_A_BASE58);
  });

  it('keeps the payload when it has to fall back to a fresh authorization', async () => {
    const wallet = {
      authorize: vi
        .fn()
        .mockRejectedValueOnce(new Error('auth token not valid'))
        .mockResolvedValueOnce({
          ...authResult(ADDR_A_B64),
          sign_in_result: { address: ADDR_A_B64, signed_message: 'bXNn', signature: 'c2ln' },
        }),
    };

    await authorizeSession(wallet, { cachedAuthToken: 'stale', signInPayload: PAYLOAD });

    expect(wallet.authorize.mock.calls[1][0]).toEqual(
      expect.objectContaining({ sign_in_payload: PAYLOAD }),
    );
  });

  it('fails when the wallet returns no sign-in signature', async () => {
    const wallet = { authorize: vi.fn().mockResolvedValue(authResult(ADDR_A_B64)) };

    await expect(authorizeSession(wallet, { signInPayload: PAYLOAD })).rejects.toThrow(
      'did not return a sign-in signature',
    );
  });

  it('signs in as the account that signed when the wallet authorized several', async () => {
    const wallet = {
      authorize: vi.fn().mockResolvedValue({
        auth_token: 'new',
        accounts: [{ address: ADDR_A_B64 }, { address: ADDR_B_B64 }],
        sign_in_result: { address: ADDR_B_B64, signed_message: 'bXNn', signature: 'c2ln' },
      }),
    };

    const auth = await authorizeSession(wallet, { signInPayload: PAYLOAD });

    expect(auth.accountAddressB64).toBe(ADDR_B_B64);
    expect(auth.walletAddress).toBe(KEY_B.toBase58());
  });

  it('has no sign-in result when no payload was sent', async () => {
    const wallet = { authorize: vi.fn().mockResolvedValue(authResult(ADDR_A_B64)) };

    expect((await authorizeSession(wallet)).signIn).toBeUndefined();
  });
});

describe('revokeAuthorization', () => {
  it('asks the wallet to forget the token', async () => {
    const wallet = { deauthorize: vi.fn().mockResolvedValue({}) };

    expect(await revokeAuthorization(wallet, 'tok')).toBe(true);
    expect(wallet.deauthorize).toHaveBeenCalledWith({ auth_token: 'tok' });
  });

  it('returns false instead of throwing', async () => {
    const wallet = { deauthorize: vi.fn().mockRejectedValue(new Error('wallet closed')) };

    expect(await revokeAuthorization(wallet, 'tok')).toBe(false);
  });
});
