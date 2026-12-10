import type { Web3MobileWallet } from '@solana-mobile/mobile-wallet-adapter-protocol-web3js';
import type { SignInPayload } from '../../types/api';
import { PublicKey } from '@solana/web3.js';
import { Buffer } from 'buffer';
import { APP_IDENTITY, SOLANA_CONSTANTS } from '../../config/env';

/** What the app keeps from a wallet authorization. Always store the latest one. */
export interface MwaAuthorization {
  authToken: string;
  /** The account address exactly as the wallet returned it (base64). */
  accountAddressB64: string;
  /** The same account as a base58 Solana address. */
  walletAddress: string;
  /** Present when a sign-in payload was sent: the message the wallet signed and its signature. */
  signIn?: { signedMessageB64: string; signatureB64: string };
}

/** The wallet authorized an account other than the one signed in to RugRush. */
export class WalletAccountMismatchError extends Error {
  constructor() {
    super(
      'Your wallet returned a different account than the one signed in. Sign out and connect again.',
    );
    this.name = 'WalletAccountMismatchError';
    Object.setPrototypeOf(this, WalletAccountMismatchError.prototype);
  }
}

export interface AuthorizeSessionOptions {
  cachedAuthToken?: string | null;
  /** Base58 address of the signed-in wallet; a different authorized account is refused. */
  expectedWalletAddress?: string | null;
  /**
   * Sign-In With Solana: the wallet shows this payload and signs it in the same approval as the
   * authorization. For wallets without that feature the adapter library signs the same text
   * with a regular message signature, so a result always comes back.
   */
  signInPayload?: SignInPayload;
}

/** Wallets return the account address as base64; older ones may return base58. */
export function mwaAddressToBase58(address: string): string {
  try {
    const raw = Buffer.from(address, 'base64');
    if (raw.length === 32 && raw.toString('base64') === address) {
      return new PublicKey(raw).toBase58();
    }
  } catch {
    // Fall through to Base58 validation
  }
  return new PublicKey(address).toBase58();
}

/**
 * Authorizes this app inside an open wallet session. A cached token skips the approval prompt;
 * if the wallet no longer accepts it, the player is asked again. The result carries the token
 * the wallet issued this time, which replaces the cached one.
 */
export async function authorizeSession(
  wallet: Pick<Web3MobileWallet, 'authorize'>,
  opts: AuthorizeSessionOptions = {},
): Promise<MwaAuthorization> {
  const request = {
    chain: SOLANA_CONSTANTS.MWA_CHAIN,
    identity: APP_IDENTITY,
    ...(opts.signInPayload ? { sign_in_payload: opts.signInPayload } : {}),
  };

  let result: Awaited<ReturnType<Web3MobileWallet['authorize']>> | null = null;
  if (opts.cachedAuthToken) {
    try {
      result = await wallet.authorize({ ...request, auth_token: opts.cachedAuthToken });
    } catch {
      // The cached token expired or was revoked in the wallet: ask for a fresh authorization
    }
  }
  if (!result) {
    result = await wallet.authorize(request);
  }

  const signInResult = result.sign_in_result;
  if (opts.signInPayload && !signInResult) {
    throw new Error('The wallet did not return a sign-in signature. Try connecting again.');
  }

  // With several authorized accounts, the one that signed the sign-in message is the player
  let accountAddress = signInResult?.address ?? result.accounts[0]?.address;
  // A wallet with several authorized accounts need not list the player's first
  const expected = opts.expectedWalletAddress;
  if (expected) {
    const match = result.accounts.find((account) => mwaAddressToBase58(account.address) === expected);
    if (match) accountAddress = match.address;
  }
  if (!accountAddress) {
    throw new Error('No wallet account returned by Mobile Wallet Adapter.');
  }

  const walletAddress = mwaAddressToBase58(accountAddress);
  if (opts.expectedWalletAddress && walletAddress !== opts.expectedWalletAddress) {
    throw new WalletAccountMismatchError();
  }

  return {
    authToken: result.auth_token,
    accountAddressB64: accountAddress,
    walletAddress,
    ...(signInResult
      ? {
          signIn: {
            signedMessageB64: signInResult.signed_message,
            signatureB64: signInResult.signature,
          },
        }
      : {}),
  };
}

/** Asks the wallet to forget this app's authorization. Never throws. */
export async function revokeAuthorization(
  wallet: Pick<Web3MobileWallet, 'deauthorize'>,
  authToken: string,
): Promise<boolean> {
  try {
    await wallet.deauthorize({ auth_token: authToken });
    return true;
  } catch {
    return false;
  }
}
