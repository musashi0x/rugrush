import * as SecureStore from 'expo-secure-store';
import type { BlitzDurationSeconds, BlitzToken, Direction } from '../types/api';

/**
 * Survives app restarts, tab switches and lost responses during a Blitz round.
 *
 *  - PendingWager: the wallet has signed and sent 0.05 SOL but the server has not confirmed the
 *    bet yet. Saved the instant the wallet returns the signature, so the app can always retry
 *    `POST /api/blitz/bet` (idempotent on the signature) instead of losing the stake.
 *  - StoredRound: the bet is registered and the 60s round is running or awaiting settlement.
 */
export interface PendingWager {
  txSignature: string;
  walletAddress: string;
  direction: Direction;
  token: BlitzToken;
  durationSeconds?: BlitzDurationSeconds;
  lastValidBlockHeight: number | null;
  createdAt: number;
  /** Last reason the server refused it, if any (shown in the recovery banner). */
  lastError?: string | null;
}

export interface StoredRound {
  betId: string;
  walletAddress: string;
  entryPrice: number;
  expiresAt: number;
  durationSeconds?: BlitzDurationSeconds;
  rugHunterBonus?: boolean;
  seekerMultiplier: 1 | 2;
  direction: Direction;
  token: BlitzToken;
}

const PENDING_WAGER_KEY = 'rugrush_blitz_pending_wager';
const ACTIVE_ROUND_KEY = 'rugrush_blitz_active_round';

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await SecureStore.getItemAsync(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, JSON.stringify(value));
  } catch (err) {
    console.warn('[RugRush] could not persist Blitz state:', err);
  }
}

async function remove(key: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Nothing stored
  }
}

function isPendingWager(value: unknown): value is PendingWager {
  const v = value as PendingWager | null;
  return Boolean(
    v &&
      typeof v.txSignature === 'string' &&
      typeof v.walletAddress === 'string' &&
      (v.direction === 'PUMP' || v.direction === 'DUMP') &&
      v.token &&
      typeof v.token.token_address === 'string',
  );
}

function isStoredRound(value: unknown): value is StoredRound {
  const v = value as StoredRound | null;
  return Boolean(
    v &&
      typeof v.betId === 'string' &&
      typeof v.walletAddress === 'string' &&
      Number.isFinite(v.expiresAt) &&
      Number.isFinite(v.entryPrice) &&
      v.token &&
      typeof v.token.token_address === 'string',
  );
}

export async function loadPendingWager(walletAddress: string): Promise<PendingWager | null> {
  const stored = await readJson<unknown>(PENDING_WAGER_KEY);
  if (!isPendingWager(stored)) return null;
  return stored.walletAddress === walletAddress ? stored : null;
}

export function savePendingWager(wager: PendingWager): Promise<void> {
  return writeJson(PENDING_WAGER_KEY, wager);
}

export function clearPendingWager(): Promise<void> {
  return remove(PENDING_WAGER_KEY);
}

export async function loadStoredRound(walletAddress: string): Promise<StoredRound | null> {
  const stored = await readJson<unknown>(ACTIVE_ROUND_KEY);
  if (!isStoredRound(stored)) return null;
  return stored.walletAddress === walletAddress ? stored : null;
}

export function saveStoredRound(round: StoredRound): Promise<void> {
  return writeJson(ACTIVE_ROUND_KEY, round);
}

export function clearStoredRound(): Promise<void> {
  return remove(ACTIVE_ROUND_KEY);
}
