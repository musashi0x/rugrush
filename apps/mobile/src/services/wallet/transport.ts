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

/** How long the app waits for Seeker Connect to say what wallet the device has. */
const DETECTION_BUDGET_MS = 3_000;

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
 * certified Seeker wallet, Mobile Wallet Adapter otherwise. Detected once per app launch; a
 * native call that never answers counts as "no certified wallet".
 */
export function pickWalletTransport(): Promise<WalletTransport> {
  picked ??= new Promise<WalletTransport>((resolve) => {
    const giveUp = setTimeout(() => resolve(mwaTransport), DETECTION_BUDGET_MS);
    void detectWalletTransport().then((transport) => {
      clearTimeout(giveUp);
      resolve(transport);
    });
  });
  return picked;
}

const SEEKER_DECLINE_CODES: readonly string[] = [
  'cancelled',
  'authorization-declined',
  'request-declined',
];

/** The player said no in the Seeker wallet, as opposed to Seeker Connect failing them. */
function isSeekerDecline(err: unknown): boolean {
  return err instanceof SeekerConnectError && SEEKER_DECLINE_CODES.includes(err.code);
}

/**
 * Signs the player in through the best transport for the device. If Seeker Connect fails for
 * any reason other than the player saying no, the same sign-in is tried once through Mobile
 * Wallet Adapter, so a Seeker owner is never left unable to connect. `via: 'mwa'` skips Seeker
 * Connect altogether, for a player who wants to use another wallet on a Seeker.
 */
export async function signInWithWallet(
  payload: SignInPayload,
  cached: WalletSession | null,
  via?: WalletKind,
): Promise<WalletSignIn> {
  const transport = via ? getWalletTransport(via) : await pickWalletTransport();
  const cachedForTransport = cached?.kind === transport.kind ? cached : null;
  try {
    return await transport.signIn(payload, cachedForTransport);
  } catch (err) {
    if (transport.kind !== 'seeker' || isSeekerDecline(err)) throw err;
    return mwaTransport.signIn(payload, cached?.kind === 'mwa' ? cached : null);
  }
}
