import {
  Keypair,
  SendTransactionError,
  SystemProgram,
  Transaction,
  type Connection,
} from '@solana/web3.js';
import bs58 from 'bs58';
import { Buffer } from 'buffer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/services/apiClient';
import { describeError } from '../src/services/errors';
import { WalletAccountMismatchError } from '../src/services/wallet/mwaSession';
import type { SignInPayload } from '../src/types/api';

const mocks = vi.hoisted(() => {
  class SeekerConnectError extends Error {
    readonly code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  }
  return {
    SeekerConnectError,
    seeker: {
      configure: vi.fn(),
      walletAvailability: vi.fn(),
      signIn: vi.fn(),
      signMessages: vi.fn(),
      signTransactions: vi.fn(),
      disconnect: vi.fn(),
    },
    wallet: {
      authorize: vi.fn(),
      deauthorize: vi.fn(),
      signMessages: vi.fn(),
      signAndSendTransactions: vi.fn(),
    },
  };
});

// The API client (reached through the error helpers) stores its token here
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}));

vi.mock('@solana-mobile/seeker-connect-react-native', () => ({
  SeekerConnect: mocks.seeker,
  SeekerConnectError: mocks.SeekerConnectError,
  SeekerConnectButton: 'SeekerConnectButton',
}));

vi.mock('@solana-mobile/mobile-wallet-adapter-protocol-web3js', () => ({
  transact: vi.fn(async (run: (wallet: typeof mocks.wallet) => unknown) => run(mocks.wallet)),
}));

const KEY = Keypair.generate();
const OTHER = Keypair.generate();
const ADDRESS = KEY.publicKey.toBase58();
const ADDRESS_B64 = Buffer.from(KEY.publicKey.toBytes()).toString('base64');
const OTHER_B64 = Buffer.from(OTHER.publicKey.toBytes()).toString('base64');

const PAYLOAD: SignInPayload = {
  domain: 'rugrush.app',
  statement: 'Sign in to RugRush. This does not move any funds.',
  uri: 'https://rugrush.app',
  version: '1',
  chainId: 'solana:devnet',
  nonce: 'a1b2c3d4e5f60718',
  issuedAt: '2026-12-10T12:00:00.000Z',
  expirationTime: '2026-12-10T12:05:00.000Z',
};

/** A fresh copy of the module, so the once-per-launch wallet detection runs again. */
async function loadTransport() {
  vi.resetModules();
  return import('../src/services/wallet/transport');
}

function wagerTx(): Transaction {
  const tx = new Transaction({
    feePayer: KEY.publicKey,
    blockhash: '11111111111111111111111111111111',
    lastValidBlockHeight: 100,
  });
  tx.add(
    SystemProgram.transfer({ fromPubkey: KEY.publicKey, toPubkey: OTHER.publicKey, lamports: 1 }),
  );
  return tx;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.seeker.configure.mockResolvedValue(undefined);
  mocks.seeker.disconnect.mockResolvedValue(undefined);
});

describe('pickWalletTransport', () => {
  it.each([
    ['certified', 'seeker'],
    ['other', 'mwa'],
    ['none', 'mwa'],
  ])('wallet availability %s picks the %s transport', async (availability, kind) => {
    mocks.seeker.walletAvailability.mockResolvedValue(availability);
    const { pickWalletTransport } = await loadTransport();

    expect((await pickWalletTransport()).kind).toBe(kind);
  });

  it('configures Seeker Connect for devnet with the app identity before asking', async () => {
    mocks.seeker.walletAvailability.mockResolvedValue('certified');
    const { pickWalletTransport } = await loadTransport();

    await pickWalletTransport();

    expect(mocks.seeker.configure).toHaveBeenCalledWith({
      identity: { name: 'RugRush', uri: 'https://rugrush.app', icon: 'favicon.ico' },
      chain: 'solana:devnet',
    });
  });

  it('picks MWA when walletAvailability throws', async () => {
    mocks.seeker.walletAvailability.mockRejectedValue(new Error('native module missing'));
    const { pickWalletTransport } = await loadTransport();

    expect((await pickWalletTransport()).kind).toBe('mwa');
  });

  it('picks MWA when Seeker Connect has not answered after 3 seconds', async () => {
    vi.useFakeTimers();
    try {
      mocks.seeker.walletAvailability.mockReturnValue(new Promise(() => {}));
      const { pickWalletTransport } = await loadTransport();

      const pending = pickWalletTransport();
      await vi.advanceTimersByTimeAsync(3000);

      const picked = await Promise.race([pending, Promise.resolve(null)]);
      expect(picked?.kind).toBe('mwa');
    } finally {
      vi.useRealTimers();
    }
  });

  it('picks MWA when Seeker Connect cannot be configured', async () => {
    mocks.seeker.configure.mockRejectedValue(new Error('no activity'));
    mocks.seeker.walletAvailability.mockResolvedValue('certified');
    const { pickWalletTransport } = await loadTransport();

    expect((await pickWalletTransport()).kind).toBe('mwa');
  });
});

describe('Seeker transport', () => {
  it('signIn returns base64 of the SDK bytes and the base58 address', async () => {
    mocks.seeker.signIn.mockResolvedValue({
      address: ADDRESS,
      publicKey: KEY.publicKey.toBytes(),
      signedMessage: new Uint8Array([109, 115, 103]),
      signature: new Uint8Array([115, 105, 103]),
    });
    const { getWalletTransport } = await loadTransport();

    const result = await getWalletTransport('seeker').signIn(PAYLOAD, null);

    expect(mocks.seeker.signIn).toHaveBeenCalledWith(PAYLOAD);
    expect(result).toEqual({
      kind: 'seeker',
      walletAddress: ADDRESS,
      authToken: null,
      accountAddressB64: ADDRESS_B64,
      signedMessageB64: 'bXNn',
      signatureB64: 'c2ln',
    });
  });

  const seekerSession = {
    kind: 'seeker' as const,
    walletAddress: ADDRESS,
    authToken: null,
    accountAddressB64: ADDRESS_B64,
  };

  /** The wager as the player's wallet hands it back: signed by the player. */
  function signedWager() {
    const tx = wagerTx();
    tx.sign(KEY);
    return { bytes: new Uint8Array(tx.serialize()), signature: bs58.encode(tx.signature!) };
  }

  it('sendTransaction has the wallet sign only, then submits through the app connection', async () => {
    const signed = signedWager();
    mocks.seeker.signTransactions.mockResolvedValue([signed.bytes]);
    const connection = { sendRawTransaction: vi.fn().mockResolvedValue(signed.signature) };
    const { getWalletTransport } = await loadTransport();

    const sent = await getWalletTransport('seeker').sendTransaction(wagerTx(), {
      session: seekerSession,
      minContextSlot: 42,
      connection: connection as unknown as Connection,
    });

    expect(mocks.seeker.signTransactions).toHaveBeenCalledTimes(1);
    expect(connection.sendRawTransaction).toHaveBeenCalledWith(
      signed.bytes,
      expect.objectContaining({ minContextSlot: 42 }),
    );
    expect(sent).toEqual({ signature: signed.signature, session: seekerSession });
  });

  it('sendTransaction refuses before sending when the wallet did not sign as the player', async () => {
    const unsigned = wagerTx().serialize({ requireAllSignatures: false, verifySignatures: false });
    mocks.seeker.signTransactions.mockResolvedValue([new Uint8Array(unsigned)]);
    const connection = { sendRawTransaction: vi.fn() };
    const { getWalletTransport } = await loadTransport();

    await expect(
      getWalletTransport('seeker').sendTransaction(wagerTx(), {
        session: seekerSession,
        minContextSlot: 42,
        connection: connection as unknown as Connection,
      }),
    ).rejects.toThrow('different account');
    expect(connection.sendRawTransaction).not.toHaveBeenCalled();
  });

  it('sendTransaction still reports the signature when the send call dies without an answer', async () => {
    const signed = signedWager();
    mocks.seeker.signTransactions.mockResolvedValue([signed.bytes]);
    const connection = {
      sendRawTransaction: vi.fn().mockRejectedValue(new TypeError('Network request failed')),
    };
    const { getWalletTransport } = await loadTransport();

    // The node may have taken the wager before the connection dropped: the caller must get the
    // signature so it can watch the chain instead of telling the player nothing was sent
    const sent = await getWalletTransport('seeker').sendTransaction(wagerTx(), {
      session: seekerSession,
      minContextSlot: 42,
      connection: connection as unknown as Connection,
    });

    expect(sent.signature).toBe(signed.signature);
  });

  it('sendTransaction fails when the node answers that it refused the wager', async () => {
    const signed = signedWager();
    mocks.seeker.signTransactions.mockResolvedValue([signed.bytes]);
    const refused = new SendTransactionError({
      action: 'simulate',
      signature: '',
      transactionMessage: 'Attempt to debit an account but found no record of a prior credit.',
    });
    const connection = { sendRawTransaction: vi.fn().mockRejectedValue(refused) };
    const { getWalletTransport } = await loadTransport();

    await expect(
      getWalletTransport('seeker').sendTransaction(wagerTx(), {
        session: seekerSession,
        minContextSlot: 42,
        connection: connection as unknown as Connection,
      }),
    ).rejects.toBe(refused);
  });

  it('signMessage returns the 64-byte signature from a signed-message blob', async () => {
    const message = new Uint8Array([1, 2, 3]);
    const signature = new Uint8Array(64).fill(7);
    mocks.seeker.signMessages.mockResolvedValue([new Uint8Array([...message, ...signature])]);
    const { getWalletTransport } = await loadTransport();
    const session = {
      kind: 'seeker' as const,
      walletAddress: ADDRESS,
      authToken: null,
      accountAddressB64: ADDRESS_B64,
    };

    const signed = await getWalletTransport('seeker').signMessage(message, session);

    expect(mocks.seeker.signMessages).toHaveBeenCalledWith([ADDRESS], [message]);
    expect(signed.signature).toEqual(signature);
  });

  it('signOut forgets the Seeker authorization and never throws', async () => {
    mocks.seeker.disconnect.mockRejectedValue(new Error('gone'));
    const { getWalletTransport } = await loadTransport();

    await expect(getWalletTransport('seeker').signOut(null)).resolves.toBeUndefined();
    expect(mocks.seeker.disconnect).toHaveBeenCalledTimes(1);
  });
});

describe('MWA transport', () => {
  const session = {
    kind: 'mwa' as const,
    walletAddress: ADDRESS,
    authToken: 'old',
    accountAddressB64: ADDRESS_B64,
  };

  it('sendTransaction returns the signature and the session with the new token', async () => {
    mocks.wallet.authorize.mockResolvedValue({ auth_token: 'new', accounts: [{ address: ADDRESS_B64 }] });
    mocks.wallet.signAndSendTransactions.mockResolvedValue(['sig-abc']);
    const { getWalletTransport } = await loadTransport();

    const sent = await getWalletTransport('mwa').sendTransaction(wagerTx(), {
      session,
      minContextSlot: 7,
      connection: {} as Connection,
    });

    expect(mocks.wallet.authorize).toHaveBeenCalledWith(expect.objectContaining({ auth_token: 'old' }));
    expect(mocks.wallet.signAndSendTransactions).toHaveBeenCalledWith(
      expect.objectContaining({ minContextSlot: 7 }),
    );
    expect(sent).toEqual({ signature: 'sig-abc', session: { ...session, authToken: 'new' } });
  });

  it('sendTransaction hands over the new token as soon as the wallet authorizes, even if signing is declined', async () => {
    mocks.wallet.authorize.mockResolvedValue({ auth_token: 'new', accounts: [{ address: ADDRESS_B64 }] });
    mocks.wallet.signAndSendTransactions.mockRejectedValue(new Error('declined'));
    const onAuthorized = vi.fn();
    const { getWalletTransport } = await loadTransport();

    await expect(
      getWalletTransport('mwa').sendTransaction(wagerTx(), {
        session,
        minContextSlot: 7,
        connection: {} as Connection,
        onAuthorized,
      }),
    ).rejects.toThrow('declined');

    // The wallet has already replaced the old token: losing the new one strands the session
    expect(onAuthorized).toHaveBeenCalledWith({ ...session, authToken: 'new' });
  });

  it('sendTransaction refuses before signing when the wallet switched account', async () => {
    mocks.wallet.authorize.mockResolvedValue({ auth_token: 'new', accounts: [{ address: OTHER_B64 }] });
    const { getWalletTransport } = await loadTransport();

    await expect(
      getWalletTransport('mwa').sendTransaction(wagerTx(), {
        session,
        minContextSlot: 7,
        connection: {} as Connection,
      }),
    ).rejects.toThrow('different account');
    expect(mocks.wallet.signAndSendTransactions).not.toHaveBeenCalled();
  });

  it('signOut asks the wallet to forget the token', async () => {
    mocks.wallet.deauthorize.mockResolvedValue({});
    const { getWalletTransport } = await loadTransport();

    await getWalletTransport('mwa').signOut(session);

    expect(mocks.wallet.deauthorize).toHaveBeenCalledWith({ auth_token: 'old' });
  });
});

describe('signInWithWallet', () => {
  const mwaSignIn = {
    auth_token: 'tok',
    accounts: [{ address: ADDRESS_B64 }],
    sign_in_result: { address: ADDRESS_B64, signed_message: 'bXNn', signature: 'c2ln' },
  };

  it.each([
    'no-wallet-found',
    'association-failed',
    'wallet-error',
    'session-closed',
    'no-activity',
    'not-configured',
  ])(
    'falls back to MWA sign-in when Seeker Connect reports %s',
    async (code) => {
      mocks.seeker.walletAvailability.mockResolvedValue('certified');
      mocks.seeker.signIn.mockRejectedValue(new mocks.SeekerConnectError(code, 'could not reach it'));
      mocks.wallet.authorize.mockResolvedValue(mwaSignIn);
      const { signInWithWallet } = await loadTransport();

      const result = await signInWithWallet(PAYLOAD, null);

      expect(result.kind).toBe('mwa');
      expect(result.walletAddress).toBe(ADDRESS);
      expect(result.authToken).toBe('tok');
    },
  );

  it('falls back to MWA sign-in when the Seeker Connect module itself breaks', async () => {
    mocks.seeker.walletAvailability.mockResolvedValue('certified');
    mocks.seeker.signIn.mockRejectedValue(new TypeError('native module threw'));
    mocks.wallet.authorize.mockResolvedValue(mwaSignIn);
    const { signInWithWallet } = await loadTransport();

    expect((await signInWithWallet(PAYLOAD, null)).kind).toBe('mwa');
  });

  it.each(['cancelled', 'authorization-declined', 'request-declined'])(
    'does not retry through MWA when the player said no in the Seeker wallet (%s)',
    async (code) => {
      mocks.seeker.walletAvailability.mockResolvedValue('certified');
      mocks.seeker.signIn.mockRejectedValue(new mocks.SeekerConnectError(code, 'nope'));
      const { signInWithWallet } = await loadTransport();

      await expect(signInWithWallet(PAYLOAD, null)).rejects.toMatchObject({ code });
      expect(mocks.wallet.authorize).not.toHaveBeenCalled();
    },
  );

  it('goes straight to MWA on a Seeker when the player asks for another wallet', async () => {
    mocks.seeker.walletAvailability.mockResolvedValue('certified');
    mocks.wallet.authorize.mockResolvedValue(mwaSignIn);
    const { signInWithWallet } = await loadTransport();

    const result = await signInWithWallet(PAYLOAD, null, 'mwa');

    expect(result.kind).toBe('mwa');
    expect(mocks.seeker.signIn).not.toHaveBeenCalled();
  });

  it('uses MWA directly when the device has no certified wallet', async () => {
    mocks.seeker.walletAvailability.mockResolvedValue('other');
    mocks.wallet.authorize.mockResolvedValue(mwaSignIn);
    const { signInWithWallet } = await loadTransport();

    const result = await signInWithWallet(PAYLOAD, null);

    expect(result.kind).toBe('mwa');
    expect(mocks.seeker.signIn).not.toHaveBeenCalled();
  });
});

describe('Seeker Connect errors shown to the player', () => {
  it.each(['cancelled', 'authorization-declined', 'request-declined'])(
    'maps %s to the cancelled message',
    (code) => {
      const err = new mocks.SeekerConnectError(code, 'x');
      expect(describeError(err, 'fallback')).toBe('Cancelled in the wallet. Nothing was signed.');
    },
  );

  it('tells the player to reconnect when the wallet came back as another account', () => {
    expect(describeError(new WalletAccountMismatchError(), 'fallback')).toContain(
      'Sign out and connect again',
    );
  });

  it.each([
    ['Missing, expired, or replayed nonce', 'The sign-in request expired. Tap connect to try again.'],
    ['Nonce already used', 'The sign-in request expired. Tap connect to try again.'],
    ['Invalid sign-in signature', 'The wallet signature could not be verified. Try again.'],
    ['Malformed sign-in message', 'The sign-in could not be verified. Tap connect to try again.'],
    ['Invalid or expired token', 'Your session expired. Reconnect your wallet on the Crew tab.'],
  ])('a 401 saying "%s" is explained as what it is', (serverMessage, shown) => {
    expect(describeError(new ApiError(401, serverMessage), 'fallback')).toBe(shown);
  });

  it('maps no-wallet-found to the install-a-wallet message', () => {
    const err = new mocks.SeekerConnectError('no-wallet-found', 'x');
    expect(describeError(err, 'fallback')).toContain('No Solana wallet app was found');
  });
});
