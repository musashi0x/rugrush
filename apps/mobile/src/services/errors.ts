import { ApiError } from './apiClient';

export const FAUCET_URL = 'https://faucet.solana.com';

/** Thrown when an operation is abandoned because it took too long. */
export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
    Object.setPrototypeOf(this, TimeoutError.prototype);
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  }) as Promise<T>;
}

function rawMessage(err: unknown): string {
  if (err instanceof Error) return err.message ?? '';
  if (typeof err === 'string') return err;
  return '';
}

/** True when the player backed out of the wallet prompt themselves. */
export function isUserCancellation(err: unknown): boolean {
  const msg = rawMessage(err).toLowerCase();
  const code = (err as { code?: unknown } | null)?.code;
  return (
    code === 'ERROR_AUTHORIZATION_FAILED' ||
    code === 'ERROR_NOT_SIGNED' ||
    code === -1 ||
    code === -3 ||
    // Seeker Connect
    code === 'cancelled' ||
    code === 'authorization-declined' ||
    code === 'request-declined' ||
    msg.includes('cancel') ||
    msg.includes('declined') ||
    msg.includes('rejected') ||
    msg.includes('not signed') ||
    msg.includes('authorization request failed')
  );
}

/**
 * Turns any thrown value into a sentence a player can act on. Server and wallet error strings
 * are written for developers ("Transaction missing valid SPL Memo ...") and are never shown raw;
 * the original is logged for debugging instead.
 */
export function describeError(err: unknown, fallback: string): string {
  const raw = rawMessage(err);
  const lower = raw.toLowerCase();

  if (err instanceof TimeoutError) {
    return raw || fallback;
  }

  // Written for the player already, and the only message that says how to get out of it
  if (err instanceof Error && err.name === 'WalletAccountMismatchError') {
    return raw;
  }

  if (err instanceof ApiError) {
    if (err.status === 0) {
      return lower.includes('timed out')
        ? 'The RugRush server took too long to answer. Check your connection and try again.'
        : "Can't reach the RugRush server. Check your connection and try again.";
    }
    if (err.status === 401) {
      // A failed sign-in is a 401 too, and "session expired" would be the wrong thing to say
      if (lower.includes('nonce')) return 'The sign-in request expired. Tap connect to try again.';
      if (lower.includes('sign-in signature')) {
        return 'The wallet signature could not be verified. Try again.';
      }
      if (lower.includes('sign-in message')) {
        return 'The sign-in could not be verified. Tap connect to try again.';
      }
      return 'Your session expired. Reconnect your wallet on the Crew tab.';
    }
    if (err.status === 429) return 'Easy, captain — too many requests. Try again in a moment.';

    if (lower.includes('not found or not confirmed')) {
      return "Your wager hasn't been confirmed on Devnet yet. We'll keep checking.";
    }
    if (lower.includes('insufficient')) {
      return 'The prize vault is short on Devnet SOL. Your result is saved and the payout will be sent once it is refilled.';
    }
    if (lower.includes('solana rpc') || lower.includes('devnet rpc')) {
      return 'Solana Devnet is slow right now. Try again in a few seconds.';
    }
    if (lower.includes('settlement in progress')) return 'Settlement is already in progress…';
    if (lower.includes('still being settled')) {
      return 'A round is still being settled. Wait for it to finish, then try again.';
    }
    if (lower.includes('has not expired')) return 'The round is still running.';
    if (lower.includes('coingecko') || lower.includes('price')) {
      return 'Live prices are unavailable right now. Try again in a moment.';
    }
    if (lower.includes('already credited')) return 'These rounds were already added to your bounty.';
    if (lower.includes('another wallet')) return 'These rounds belong to a different wallet.';
    if (lower.includes('no played rounds')) return 'There are no finished guest rounds to claim yet.';
    if (lower.includes('nonce')) return 'The sign-in request expired. Tap connect to try again.';
    if (lower.includes('signature')) return 'The wallet signature could not be verified. Try again.';

    if (err.status >= 500) return 'The RugRush server hit a snag. Try again in a moment.';
    console.warn('[RugRush] unmapped API error:', err.status, raw);
    return fallback;
  }

  if (isUserCancellation(err)) return 'Cancelled in the wallet. Nothing was signed.';

  if (
    (err as { code?: unknown } | null)?.code === 'no-wallet-found' ||
    lower.includes('no installed wallet') ||
    lower.includes('wallet_not_found') ||
    lower.includes('found no installed wallet')
  ) {
    return 'No Solana wallet app was found on this device. Install one that supports Mobile Wallet Adapter and try again.';
  }
  if (
    lower.includes('insufficient funds') ||
    lower.includes('insufficient lamports') ||
    lower.includes('attempt to debit')
  ) {
    return 'Not enough Devnet SOL in your wallet. Top it up at faucet.solana.com and try again.';
  }
  if (lower.includes('blockhash') || lower.includes('block height exceeded')) {
    return 'The transaction expired before it was signed. Nothing was sent — try again.';
  }
  if (lower.includes('network request failed') || lower.includes('failed to fetch')) {
    return "Can't reach Solana Devnet. Check your connection and try again.";
  }

  if (raw) console.warn('[RugRush] unmapped error:', raw);
  return fallback;
}
