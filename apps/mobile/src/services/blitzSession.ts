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

/**
 * In-memory set of Blitz token addresses already skipped or played during this app session.
 * Lives at module scope so switching tabs (which unmounts BlitzScreen) does not reset the deck
 * back to the same top-1 card.
 */
const seenBlitzTokens = new Set<string>();

export function markBlitzTokenSeen(tokenAddress: string | null | undefined): void {
  const addr = tokenAddress?.trim();
  if (addr) {
    seenBlitzTokens.add(addr);
  }
}

export function getSeenBlitzTokens(): ReadonlySet<string> {
  return seenBlitzTokens;
}

export function clearSeenBlitzTokens(): void {
  seenBlitzTokens.clear();
}

/**
 * Deduplicates feed tokens by `token_address` (keeping highest liquidity while preserving
 * first-seen trending rank) and orders unseen tokens before previously seen ones.
 */
export function orderBlitzFeedTokens(
  rawTokens: readonly BlitzToken[],
  seen: ReadonlySet<string> = seenBlitzTokens,
): { tokens: BlitzToken[]; allSeen: boolean } {
  const deduped = new Map<string, { rank: number; token: BlitzToken }>();
  for (const token of rawTokens) {
    const addr = token.token_address?.trim();
    if (!addr) continue;
    const existing = deduped.get(addr);
    if (!existing) {
      deduped.set(addr, { rank: deduped.size, token });
    } else if (token.liquidity_usd > existing.token.liquidity_usd) {
      existing.token = {
        ...token,
        image_url: token.image_url ?? existing.token.image_url,
      };
    }
  }

  const ordered = [...deduped.values()]
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.token);

  if (ordered.length === 0) {
    return { tokens: [], allSeen: false };
  }

  const unseen: BlitzToken[] = [];
  const alreadySeen: BlitzToken[] = [];
  for (const token of ordered) {
    if (seen.has(token.token_address)) {
      alreadySeen.push(token);
    } else {
      unseen.push(token);
    }
  }

  if (unseen.length === 0) {
    return { tokens: alreadySeen, allSeen: true };
  }

  return { tokens: [...unseen, ...alreadySeen], allSeen: false };
}

/**
 * Prepares a fresh feed for display on BlitzScreen: unseen tokens come first in trending order,
 * and once every token in the feed has been seen this session, the seen set rolls over cleanly.
 */
export function prepareBlitzDeck(rawTokens: readonly BlitzToken[]): BlitzToken[] {
  const { tokens, allSeen } = orderBlitzFeedTokens(rawTokens, seenBlitzTokens);
  if (allSeen) {
    seenBlitzTokens.clear();
  }
  return tokens;
}
