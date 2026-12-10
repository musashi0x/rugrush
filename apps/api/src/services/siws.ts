import { parseSignInMessage, verifySignIn } from '@solana/wallet-standard-util';
import bs58 from 'bs58';

/** The Sign-In With Solana fields RugRush issues; the wallet adds the account address. */
export interface SignInPayload {
  domain: string;
  statement: string;
  uri: string;
  version: '1';
  chainId: 'solana:devnet';
  nonce: string;
  issuedAt: string;
  expirationTime: string;
}

export const SIWS_STATEMENT = 'Sign in to RugRush. This does not move any funds.';
export const DEFAULT_SIWS_DOMAIN = 'rugrush.app';

export function buildSignInPayload(input: {
  domain: string;
  nonce: string;
  nowMs: number;
  ttlSeconds: number;
}): SignInPayload {
  return {
    domain: input.domain,
    statement: SIWS_STATEMENT,
    uri: `https://${input.domain}`,
    version: '1',
    chainId: 'solana:devnet',
    nonce: input.nonce,
    issuedAt: new Date(input.nowMs).toISOString(),
    expirationTime: new Date(input.nowMs + input.ttlSeconds * 1000).toISOString(),
  };
}

export type SiwsVerification =
  | { ok: true }
  | { ok: false; reason: 'signature' | 'domain' | 'expired' | 'malformed' };

/** Strict base64 decode that also accepts the URL-safe alphabet and missing padding. */
function decodeBase64(input: string): Uint8Array | null {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (normalized === '' || !/^[A-Za-z0-9+/]+$/.test(normalized) || normalized.length % 4 === 1) {
    return null;
  }
  try {
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Checks a wallet's answer to a sign-in payload this server issued: the signed text must be a
 * Sign-In With Solana message for our domain and this wallet, carry every field we issued
 * (nonce included), still be inside its validity window, and be signed by the wallet's key.
 */
export function verifySiws(input: {
  payload: SignInPayload;
  walletAddress: string;
  signedMessageB64: string;
  signatureB64: string;
  expectedDomain: string;
  nowMs: number;
}): SiwsVerification {
  const signedMessage = decodeBase64(input.signedMessageB64);
  const signature = decodeBase64(input.signatureB64);
  if (!signedMessage || !signature || signature.length !== 64) {
    return { ok: false, reason: 'malformed' };
  }

  let publicKey: Uint8Array;
  try {
    publicKey = bs58.decode(input.walletAddress);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (publicKey.length !== 32) {
    return { ok: false, reason: 'malformed' };
  }

  const parsed = parseSignInMessage(signedMessage);
  if (!parsed) {
    return { ok: false, reason: 'malformed' };
  }
  if (parsed.domain !== input.expectedDomain || input.payload.domain !== input.expectedDomain) {
    return { ok: false, reason: 'domain' };
  }

  const expiresAtMs = Date.parse(input.payload.expirationTime);
  if (!Number.isFinite(expiresAtMs) || input.nowMs > expiresAtMs) {
    return { ok: false, reason: 'expired' };
  }

  const verified = verifySignIn(
    { ...input.payload, address: input.walletAddress },
    {
      account: {
        address: input.walletAddress,
        publicKey,
        chains: [],
        features: [],
      },
      signedMessage,
      signature,
    }
  );
  return verified ? { ok: true } : { ok: false, reason: 'signature' };
}
