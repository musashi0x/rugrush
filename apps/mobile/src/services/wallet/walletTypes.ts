import type { Connection, Transaction } from '@solana/web3.js';
import type { SignInPayload } from '../../types/api';

export type WalletKind = 'mwa' | 'seeker';

/** What the app remembers about the connected wallet between wallet visits. */
export interface WalletSession {
  /** Which SDK reaches this wallet: Mobile Wallet Adapter, or Seeker Connect on a Seeker. */
  kind: WalletKind;
  /** Base58 address of the signed-in account. */
  walletAddress: string;
  /** MWA authorization token; null with Seeker Connect, which keeps its own. */
  authToken: string | null;
  /** The account address as base64. */
  accountAddressB64: string | null;
}

export interface WalletSignIn extends WalletSession {
  /** Base64 of the Sign-In With Solana text the wallet signed. */
  signedMessageB64: string;
  /** Base64 of the 64-byte signature. */
  signatureB64: string;
}

/**
 * Everything the app asks of a wallet. Each call is one visit to the wallet app and returns
 * the session to remember afterwards (the wallet may have issued a new token).
 */
export interface WalletTransport {
  readonly kind: WalletKind;
  signIn(payload: SignInPayload, cached: WalletSession | null): Promise<WalletSignIn>;
  signMessage(
    message: Uint8Array,
    session: WalletSession,
  ): Promise<{ signature: Uint8Array; session: WalletSession }>;
  sendTransaction(
    transaction: Transaction,
    opts: {
      session: WalletSession;
      minContextSlot: number;
      connection: Connection;
      /**
       * Called as soon as the wallet has authorized, before anything is signed. A wallet may
       * replace the token on every authorization, so the new one must be kept even when the
       * player then declines to sign.
       */
      onAuthorized?: (session: WalletSession) => void;
    },
  ): Promise<{ signature: string; session: WalletSession }>;
  /** Makes the wallet forget this app. Never throws. */
  signOut(session: WalletSession | null): Promise<void>;
}

/** Wallets return either the bare 64-byte signature or the message followed by it. */
export function extractEd25519Signature(signedPayload: Uint8Array): Uint8Array {
  return signedPayload.length <= 64 ? signedPayload : signedPayload.slice(-64);
}
