import { SeekerConnect, SeekerConnectError } from '@solana-mobile/seeker-connect-react-native';
import { APP_IDENTITY, SOLANA_CONSTANTS } from '../../config/env';
import type { SignInPayload } from '../../types/api';
import { mwaTransport } from './mwaTransport';
import { seekerTransport } from './seekerTransport';
import type { WalletKind, WalletSession, WalletSignIn, WalletTransport } from './walletTypes';

export { extractEd25519Signature } from './walletTypes';
export type {
  WalletKind,
  WalletSession,
  WalletSignIn,
  WalletTransport,
} from './walletTypes';

export function getWalletTransport(kind: WalletKind): WalletTransport {
  return kind === 'seeker' ? seekerTransport : mwaTransport;
}

let picked: Promise<WalletTransport> | null = null;

async function detectWalletTransport(): Promise<WalletTransport> {
  try {
    await SeekerConnect.configure({
      identity: APP_IDENTITY,
      chain: SOLANA_CONSTANTS.MWA_CHAIN,
    });
    const availability = await SeekerConnect.walletAvailability();
    return availability === 'certified' ? seekerTransport : mwaTransport;
  } catch {
    // Seeker Connect is an extra: without it every wallet is still reachable through MWA
    return mwaTransport;
  }
}

/**
 * The transport for a new sign-in on this device: Seeker Connect when the device has the
 * certified Seeker wallet, Mobile Wallet Adapter otherwise. Detected once per app launch.
 */
export function pickWalletTransport(): Promise<WalletTransport> {
  picked ??= detectWalletTransport();
  return picked;
}

/** Seeker Connect could not reach its wallet at all, as opposed to the player saying no. */
function isSeekerUnreachable(err: unknown): boolean {
  return (
    err instanceof SeekerConnectError &&
    (err.code === 'no-wallet-found' || err.code === 'association-failed')
  );
}

/**
 * Signs the player in through the best transport for the device. If Seeker Connect cannot
 * reach its wallet, the same sign-in is tried once through Mobile Wallet Adapter, so a Seeker
 * owner is never left unable to connect.
 */
export async function signInWithWallet(
  payload: SignInPayload,
  cached: WalletSession | null,
): Promise<WalletSignIn> {
  const transport = await pickWalletTransport();
  const cachedForTransport = cached?.kind === transport.kind ? cached : null;
  try {
    return await transport.signIn(payload, cachedForTransport);
  } catch (err) {
    if (transport.kind !== 'seeker' || !isSeekerUnreachable(err)) throw err;
    return mwaTransport.signIn(payload, cached?.kind === 'mwa' ? cached : null);
  }
}
