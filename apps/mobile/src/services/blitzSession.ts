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
  /** What the round cost. Absent: a 0.05 SOL wager signed with an earlier version of the app. */
  stakeLamports?: number;
}

/**
 * A bet paid with a ticket whose answer has not arrived yet. Saved before the request, so a lost
 * response can be recovered by asking again with the same `clientBetId`: the server then hands
 * back the round it already started instead of spending a second ticket.
 */
export interface PendingTicketBet {
  clientBetId: string;
  walletAddress: string;
  direction: Direction;
  token: BlitzToken;
  durationSeconds?: BlitzDurationSeconds;
  createdAt: number;
}

const PENDING_WAGER_KEY = 'rugrush_blitz_pending_wager';
const PENDING_TICKET_BET_KEY = 'rugrush_blitz_pending_ticket_bet';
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

function isPendingTicketBet(value: unknown): value is PendingTicketBet {
  const v = value as PendingTicketBet | null;
  return Boolean(
    v &&
      typeof v.clientBetId === 'string' &&
      typeof v.walletAddress === 'string' &&
      (v.direction === 'PUMP' || v.direction === 'DUMP') &&
      Number.isFinite(v.createdAt) &&
      v.token &&
      typeof v.token.token_address === 'string',
  );
}

export async function loadPendingTicketBet(
  walletAddress: string,
): Promise<PendingTicketBet | null> {
  const stored = await readJson<unknown>(PENDING_TICKET_BET_KEY);
  if (!isPendingTicketBet(stored)) return null;
  return stored.walletAddress === walletAddress ? stored : null;
}

export function savePendingTicketBet(bet: PendingTicketBet): Promise<void> {
  return writeJson(PENDING_TICKET_BET_KEY, bet);
}

export function clearPendingTicketBet(): Promise<void> {
  return remove(PENDING_TICKET_BET_KEY);
}

/** A version-4 UUID naming one swipe. It only has to be unique, not secret. */
export function newClientBetId(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => void } })
    .crypto;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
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
