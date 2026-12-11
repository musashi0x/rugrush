import { Linking } from 'react-native';
import { ENV } from '../config/env';

export type SolscanCluster = 'devnet' | 'testnet' | null;

const SOLSCAN_BASE_URL = 'https://solscan.io';
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SOLANA_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

/** Infers the Solscan cluster query param from the configured Solana RPC URL. */
export function solscanClusterFromRpc(rpcUrl: string = ENV.solanaRpcUrl): SolscanCluster {
  const lower = rpcUrl.toLowerCase();
  if (lower.includes('devnet')) return 'devnet';
  if (lower.includes('testnet')) return 'testnet';
  if (lower.includes('mainnet')) return null;
  return 'devnet';
}

function withCluster(path: string, cluster: SolscanCluster): string {
  return cluster ? `${SOLSCAN_BASE_URL}${path}?cluster=${cluster}` : `${SOLSCAN_BASE_URL}${path}`;
}

/** Solscan transaction link for a valid base58 Solana signature, or null when invalid. */
export function solscanTxUrl(
  signature: string | null | undefined,
  cluster: SolscanCluster = solscanClusterFromRpc(),
): string | null {
  if (typeof signature !== 'string') return null;
  const trimmed = signature.trim();
  if (!SOLANA_SIGNATURE.test(trimmed)) return null;
  return withCluster(`/tx/${trimmed}`, cluster);
}

/** Solscan account link for a valid Solana public key, or null when invalid. */
export function solscanAccountUrl(
  address: string | null | undefined,
  cluster: SolscanCluster = solscanClusterFromRpc(),
): string | null {
  if (typeof address !== 'string') return null;
  const trimmed = address.trim();
  if (!SOLANA_ADDRESS.test(trimmed)) return null;
  return withCluster(`/account/${trimmed}`, cluster);
}

export async function openSolscanUrl(
  url: string | null | undefined,
  openUrl: (target: string) => Promise<unknown> = (target) => Linking.openURL(target),
): Promise<void> {
  if (!url) return;
  try {
    await openUrl(url);
  } catch {
    // No browser available (restricted emulator, test environment)
  }
}
