import { useCallback, useRef, useState } from 'react';
import {
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import { Buffer } from 'buffer';
import { SOLANA_CONSTANTS } from '../config/env';
import { ApiError, RequestAbortedError, apiClient } from '../services/apiClient';
import {
  clearPendingTicketBet,
  clearPendingWager,
  loadPendingTicketBet,
  loadPendingWager,
  newClientBetId,
  savePendingTicketBet,
  savePendingWager,
  type PendingTicketBet,
  type PendingWager,
} from '../services/blitzSession';
import { TimeoutError, describeError } from '../services/errors';
import { waitForSignature } from '../services/solanaRpc';
import { VaultUnavailableError } from '../services/vaultCheck';
import { WalletAccountMismatchError } from '../services/wallet/mwaSession';
import type {
  BlitzBetResponse,
  BlitzDurationSeconds,
  BlitzToken,
  Direction,
} from '../types/api';

export interface PlaceBlitzBetParams {
  token: BlitzToken;
  direction: Direction;
  walletAddress: string;
  durationSeconds?: BlitzDurationSeconds;
  debugSgt?: boolean;
  /** Called with the balance the server reports after the bet took its ticket. */
  onTicketsChanged?: (ticketsLeft: number) => void;
}

export type BlitzBetPhase = 'idle' | 'signing' | 'confirming' | 'registering';

export interface PlacedBlitzBet {
  bet: BlitzBetResponse;
  token: BlitzToken;
  direction: Direction;
}

/**
 * The wager left the wallet (or may have) but the server has not registered the bet. The stake
 * is NOT lost: the signature is saved on the device and `resumePendingWager` retries it.
 */
export class PendingWagerError extends Error {
  public readonly wager: PendingWager;

  constructor(message: string, wager: PendingWager) {
    super(message);
    this.name = 'PendingWagerError';
    this.wager = wager;
    Object.setPrototypeOf(this, PendingWagerError.prototype);
  }
}

/** The player has no ticket to bet with; nothing was spent. */
export class NoTicketsError extends Error {
  constructor() {
    super('You are out of Blitz tickets. Buy more to keep playing.');
    this.name = 'NoTicketsError';
    Object.setPrototypeOf(this, NoTicketsError.prototype);
  }
}

/**
 * The wallet already has a ticket round running that this swipe did not start (another device,
 * or a session whose saved round is gone). Nothing was spent; that round settles by itself.
 */
export class RoundInProgressError extends Error {
  /** Server time (ms) the running round ends, when the server said. */
  public readonly expiresAt: number | null;
  public readonly ticketsLeft: number | null;

  constructor(expiresAt: number | null, ticketsLeft: number | null) {
    super(
      'A Blitz round is already running on this wallet. No ticket was spent — call again when it ends.',
    );
    this.name = 'RoundInProgressError';
    this.expiresAt = expiresAt;
    this.ticketsLeft = ticketsLeft;
    Object.setPrototypeOf(this, RoundInProgressError.prototype);
  }
}

/**
 * How long after the swipe a bet may still be created. Past this (or after a restart) the app
 * only asks whether that swipe's round exists: a stale swipe never opens a round at a new price.
 */
export const TICKET_BET_FRESH_MS = 30_000;

function apiErrorCode(err: unknown): string | undefined {
  return err instanceof ApiError ? err.code : undefined;
}

/**
 * Places (or recovers) one ticket bet. Every attempt carries the same `client_bet_id`, so the
 * server creates at most one bet and spends at most one ticket however often this is sent.
 * Resolves null when a recover-only attempt finds that the swipe never reached the server.
 */
export async function placeTicketBetWithRetry(
  pending: PendingTicketBet,
  options: {
    debugSgt?: boolean;
    /** Only look the bet up, whatever its age. */
    recoverOnly?: boolean;
    backoffMs?: number[];
    timeoutMs?: number;
    signal?: AbortSignal;
    now?: () => number;
    onAttempt?: (info: { attempt: number; maxAttempts: number; reason: string | null }) => void;
    post?: (
      payload: Parameters<typeof apiClient.placeBlitzTicketBet>[0],
      reqOptions?: { signal?: AbortSignal; timeoutMs?: number },
    ) => Promise<BlitzBetResponse>;
    wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  } = {},
): Promise<BlitzBetResponse | null> {
  const backoff = options.backoffMs ?? REGISTER_BACKOFF_MS;
  const maxAttempts = backoff.length + 1;
  const timeoutMs = options.timeoutMs ?? REGISTER_REQUEST_TIMEOUT_MS;
  const signal = options.signal;
  const post =
    options.post ??
    ((payload, reqOptions) => apiClient.placeBlitzTicketBet(payload, reqOptions));
  const wait = options.wait ?? sleep;
  const now = options.now ?? Date.now;
  const recoverOnly =
    options.recoverOnly === true || now() - pending.createdAt > TICKET_BET_FRESH_MS;

  let lastErr: unknown = null;
  let lastReason: string | null = null;
  for (let attempt = 0; attempt <= backoff.length; attempt += 1) {
    if (signal?.aborted) throw new RequestAbortedError();
    options.onAttempt?.({ attempt: attempt + 1, maxAttempts, reason: lastReason });
    try {
      return await post(
        {
          token_address: pending.token.token_address,
          token_symbol: pending.token.symbol,
          direction: pending.direction,
          client_bet_id: pending.clientBetId,
          duration_seconds: pending.durationSeconds,
          debug_sgt: options.debugSgt || undefined,
          recover_only: recoverOnly || undefined,
        },
        { signal, timeoutMs },
      );
    } catch (err) {
      lastErr = err;
      if (signal?.aborted || err instanceof RequestAbortedError) {
        throw new RequestAbortedError();
      }
      const code = apiErrorCode(err);
      if (code === 'no_tickets') throw new NoTicketsError();
      if (code === 'bet_not_found') return null;
      if (code === 'round_in_progress') {
        // That round belongs to another swipe (other token, other direction): never show it
        // as this one. It settles on the server; this swipe spent nothing.
        const live = (err as ApiError).details as { bet?: BlitzBetResponse } | undefined;
        throw new RoundInProgressError(
          live?.bet?.expires_at ?? null,
          live?.bet?.tickets_left ?? null,
        );
      }
      if (!isRetryableBetError(err) || attempt === backoff.length) break;
      lastReason = describeRetryReason(err);
      options.onAttempt?.({ attempt: attempt + 1, maxAttempts, reason: lastReason });
      await wait(backoff[attempt], signal);
      if (signal?.aborted) throw new RequestAbortedError();
    }
  }
  throw lastErr;
}

export interface UseBlitzBetReturn {
  isPlacingBet: boolean;
  phase: BlitzBetPhase;
  /** 1-based attempt counter during `registering`, or 0 outside that phase. */
  registerAttempt: number;
  /** Maximum attempts `registerWagerWithRetry` will make before surfacing the recovery banner. */
  registerMaxAttempts: number;
  /** Human-readable explanation when confirming/registering is retrying or handed off after lag. */
  statusReason: string | null;
  /** Epoch ms when the current confirming/registering wait began, for elapsed UI & escape hatch. */
  phaseStartedAt: number | null;
  pendingWager: PendingWager | null;
  error: string | null;
  placeBet: (params: PlaceBlitzBetParams) => Promise<PlacedBlitzBet>;
  /**
   * Asks the server about a ticket bet whose answer was lost (app closed, request timed out).
   * Resolves the running round, or null when there is none to resume.
   */
  resumePendingTicketBet: (
    walletAddress: string,
    options?: { debugSgt?: boolean },
  ) => Promise<PlacedBlitzBet | null>;
  /** Retries the saved wager for this wallet, if any. Resolves null when there is none. */
  resumePendingWager: (
    walletAddress: string,
    options?: { debugSgt?: boolean },
  ) => Promise<PlacedBlitzBet | null>;
  /**
   * Aborts the active confirmation/registration wait without discarding the wager, handing control
   * back to the recovery banner so the player is never trapped on a slow RPC or API call.
   */
  pausePendingWager: () => void;
  /** Forgets the saved wager (the player gives up on it). */
  discardPendingWager: () => Promise<void>;
  clearError: () => void;
}

export function buildBlitzWagerTransaction(params: {
  payer: PublicKey;
  vault: PublicKey;
  tokenAddress: string;
  direction: Direction;
  recentBlockhash: string;
}): Transaction {
  const memoPayload = `blitz:${params.tokenAddress}:${params.direction}`;

  const transferInstruction = SystemProgram.transfer({
    fromPubkey: params.payer,
    toPubkey: params.vault,
    lamports: SOLANA_CONSTANTS.BLITZ_WAGER_LAMPORTS,
  });

  // Construct SPL Memo v2 instruction directly against canonical MemoSq4... program ID
  const memoInstruction = new TransactionInstruction({
    keys: [{ pubkey: params.payer, isSigner: true, isWritable: false }],
    programId: new PublicKey(SOLANA_CONSTANTS.SPL_MEMO_PROGRAM_ID),
    data: Buffer.from(memoPayload, 'utf8'),
  });

  const tx = new Transaction({
    feePayer: params.payer,
    recentBlockhash: params.recentBlockhash,
  });
  tx.add(transferInstruction, memoInstruction);
  return tx;
}

/** Whether `POST /api/blitz/bet` is worth sending again for the same signature. */
export function isRetryableBetError(err: unknown): boolean {
  if (err instanceof RequestAbortedError || err instanceof RoundInProgressError) return false;
  if (!(err instanceof ApiError)) return true;
  if (
    err.code === 'tx_not_indexed' ||
    err.code === 'rpc_unavailable' ||
    err.code === 'price_unavailable'
  ) {
    return true;
  }
  if (err.status === 0 || err.status === 429 || err.status >= 500) return true;
  // The server's RPC node may simply not have seen the transaction yet
  return err.status === 400 && err.message.toLowerCase().includes('not found or not confirmed');
}

/** Short status hint shown while automatically retrying wager registration. */
export function describeRetryReason(err: unknown): string {
  if (err instanceof ApiError) {
    const lower = err.message.toLowerCase();
    if (err.code === 'tx_not_indexed' || lower.includes('not found or not confirmed')) {
      return 'Waiting for Devnet to index your tx…';
    }
    if (err.code === 'rpc_unavailable' || lower.includes('solana rpc') || lower.includes('devnet rpc')) {
      return 'Solana Devnet RPC is slow — retrying…';
    }
    if (err.code === 'price_unavailable' || lower.includes('coingecko') || lower.includes('price')) {
      return 'Locking live token price — retrying…';
    }
    if (err.status === 429) {
      return 'Rate limited — retrying shortly…';
    }
    if (err.status === 0) {
      return 'Server took a moment — retrying…';
    }
  }
  return 'Still verifying your wager — retrying…';
}

export const CONFIRM_TIMEOUT_MS = 12_000;
export const REGISTER_REQUEST_TIMEOUT_MS = 10_000;
export const REGISTER_BACKOFF_MS = [1_000, 2_000];
const PAUSED_WAGER_MESSAGE =
  'Paused while waiting for confirmation. Tap Retry now to check status.';

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Registers an already-sent wager with the server, retrying transient failures.
 * The endpoint is idempotent on the signature, so repeating it can never create two bets.
 */
export async function registerWagerWithRetry(
  wager: PendingWager,
  options: {
    debugSgt?: boolean;
    backoffMs?: number[];
    timeoutMs?: number;
    signal?: AbortSignal;
    onAttempt?: (info: { attempt: number; maxAttempts: number; reason: string | null }) => void;
    post?: (
      payload: Parameters<typeof apiClient.placeBlitzBet>[0],
      reqOptions?: { signal?: AbortSignal; timeoutMs?: number },
    ) => Promise<BlitzBetResponse>;
    wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  } = {},
): Promise<BlitzBetResponse> {
  const backoff = options.backoffMs ?? REGISTER_BACKOFF_MS;
  const maxAttempts = backoff.length + 1;
  const timeoutMs = options.timeoutMs ?? REGISTER_REQUEST_TIMEOUT_MS;
  const signal = options.signal;
  const post =
    options.post ??
    ((payload, reqOptions) => apiClient.placeBlitzBet(payload, reqOptions));
  const wait = options.wait ?? sleep;

  let lastErr: unknown = null;
  let lastReason: string | null = null;
  for (let attempt = 0; attempt <= backoff.length; attempt += 1) {
    if (signal?.aborted) {
      throw new RequestAbortedError();
    }
    options.onAttempt?.({
      attempt: attempt + 1,
      maxAttempts,
      reason: lastReason,
    });
    try {
      return await post(
        {
          token_address: wager.token.token_address,
          token_symbol: wager.token.symbol,
          direction: wager.direction,
          bet_tx_sig: wager.txSignature,
          duration_seconds: wager.durationSeconds,
          debug_sgt: options.debugSgt || undefined,
        },
        { signal, timeoutMs },
      );
    } catch (err) {
      lastErr = err;
      if (signal?.aborted || err instanceof RequestAbortedError) {
        throw new RequestAbortedError();
      }
      if (!isRetryableBetError(err) || attempt === backoff.length) break;
      lastReason = describeRetryReason(err);
      options.onAttempt?.({
        attempt: attempt + 1,
        maxAttempts,
        reason: lastReason,
      });
      await wait(backoff[attempt], signal);
      if (signal?.aborted) {
        throw new RequestAbortedError();
      }
    }
  }
  throw lastErr;
}

/** Player-facing text for anything `placeBet` / `resumePendingWager` can throw. */
export function describeBetError(err: unknown): string {
  if (
    err instanceof PendingWagerError ||
    err instanceof TimeoutError ||
    err instanceof WalletAccountMismatchError ||
    err instanceof VaultUnavailableError ||
    err instanceof NoTicketsError ||
    err instanceof RoundInProgressError
  ) {
    return err.message;
  }
  if (err instanceof Error) {
    if (
      err.message.startsWith('This build has no prize vault') ||
      err.message.endsWith('No SOL left your wallet.') ||
      err.message.startsWith('Connect your Solana wallet')
    ) {
      return err.message;
    }
  }
  return describeError(err, 'The bet could not be placed. No ticket was spent.');
}

export function useBlitzBet(): UseBlitzBetReturn {
  const [phase, setPhase] = useState<BlitzBetPhase>('idle');
  const [registerAttempt, setRegisterAttempt] = useState(0);
  const [statusReason, setStatusReason] = useState<string | null>(null);
  const [phaseStartedAt, setPhaseStartedAt] = useState<number | null>(null);
  const [pendingWager, setPendingWager] = useState<PendingWager | null>(null);
  const [error, setError] = useState<string | null>(null);
  const settleAbortRef = useRef<AbortController | null>(null);

  const resetProgress = useCallback(() => {
    setPhase('idle');
    setRegisterAttempt(0);
    setStatusReason(null);
    setPhaseStartedAt(null);
  }, []);

  /** Confirm on-chain (HTTP polling), then register with the server. */
  const settleWagerWithServer = useCallback(
    async (wager: PendingWager, debugSgt?: boolean): Promise<PlacedBlitzBet> => {
      const abortController = new AbortController();
      settleAbortRef.current?.abort();
      settleAbortRef.current = abortController;

      const persistPaused = async (): Promise<never> => {
        const updated: PendingWager = { ...wager, lastError: PAUSED_WAGER_MESSAGE };
        await savePendingWager(updated);
        setPendingWager(updated);
        throw new PendingWagerError(PAUSED_WAGER_MESSAGE, updated);
      };

      setPendingWager(wager);
      setRegisterAttempt(0);
      setStatusReason(null);
      setPhaseStartedAt(Date.now());
      setPhase('confirming');

      try {
        const outcome = await waitForSignature(wager.txSignature, wager.lastValidBlockHeight, {
          timeoutMs: CONFIRM_TIMEOUT_MS,
          signal: abortController.signal,
        });

        if (outcome === 'aborted' || abortController.signal.aborted) {
          return await persistPaused();
        }

        if (outcome === 'failed' || outcome === 'expired') {
          // Definitive: the transfer did not happen, so there is nothing to recover.
          await clearPendingWager();
          setPendingWager(null);
          throw new Error(
            outcome === 'failed'
              ? 'The wager transaction failed on Devnet. No SOL left your wallet.'
              : 'The wager never reached Devnet and has expired. No SOL left your wallet.',
          );
        }

        const handedOffFromTimeout = outcome === 'timeout';
        setPhase('registering');
        setRegisterAttempt(1);
        setStatusReason(
          handedOffFromTimeout ? 'Devnet RPC is slow — checking via server…' : null,
        );

        try {
          const bet = await registerWagerWithRetry(wager, {
            debugSgt,
            signal: abortController.signal,
            onAttempt: ({ attempt, reason }) => {
              setRegisterAttempt(attempt);
              if (reason) {
                setStatusReason(reason);
              } else if (!handedOffFromTimeout) {
                setStatusReason(null);
              }
            },
          });
          await clearPendingWager();
          setPendingWager(null);
          return { bet, token: wager.token, direction: wager.direction };
        } catch (err) {
          if (err instanceof RequestAbortedError || abortController.signal.aborted) {
            return await persistPaused();
          }
          const reason = describeError(
            err,
            'The server could not register your wager yet.',
          );
          const updated: PendingWager = { ...wager, lastError: reason };
          await savePendingWager(updated);
          setPendingWager(updated);
          throw new PendingWagerError(reason, updated);
        }
      } finally {
        if (settleAbortRef.current === abortController) {
          settleAbortRef.current = null;
        }
      }
    },
    [],
  );

  /** Looks up the round of a saved ticket bet without ever creating one. */
  const recoverTicketBet = useCallback(
    async (walletAddress: string, debugSgt?: boolean): Promise<PlacedBlitzBet | null> => {
      const saved = await loadPendingTicketBet(walletAddress);
      if (!saved) return null;
      const bet = await placeTicketBetWithRetry(saved, { debugSgt, recoverOnly: true });
      await clearPendingTicketBet();
      return bet ? { bet, token: saved.token, direction: saved.direction } : null;
    },
    [],
  );

  const resumePendingTicketBet = useCallback(
    async (
      walletAddress: string,
      options?: { debugSgt?: boolean },
    ): Promise<PlacedBlitzBet | null> => {
      try {
        return await recoverTicketBet(walletAddress, options?.debugSgt);
      } catch {
        // Still unknown (server unreachable): the saved bet stays and is asked about again later
        return null;
      }
    },
    [recoverTicketBet],
  );

  const placeBet = useCallback(
    async (params: PlaceBlitzBetParams): Promise<PlacedBlitzBet> => {
      if (!params.walletAddress) {
        const msg = 'Connect your Solana wallet before placing a Blitz wager.';
        setError(msg);
        throw new Error(msg);
      }

      setError(null);

      try {
        // A signed wager saved by the first release is still owed its round: finish it first
        const existing = await loadPendingWager(params.walletAddress);
        if (existing) {
          return await settleWagerWithServer(existing, params.debugSgt);
        }

        setPhase('registering');
        setRegisterAttempt(1);
        setStatusReason(null);
        setPhaseStartedAt(Date.now());

        // An earlier swipe whose answer was lost: if its round exists, that is the round to play
        const earlier = await recoverTicketBet(params.walletAddress, params.debugSgt);
        if (earlier) {
          if (earlier.bet.tickets_left !== undefined) {
            params.onTicketsChanged?.(earlier.bet.tickets_left);
          }
          return earlier;
        }

        // Saved BEFORE the request, so a lost answer can be asked for again with the same id
        const pending: PendingTicketBet = {
          clientBetId: newClientBetId(),
          walletAddress: params.walletAddress,
          direction: params.direction,
          token: params.token,
          durationSeconds: params.durationSeconds,
          createdAt: Date.now(),
        };
        await savePendingTicketBet(pending);

        let bet: BlitzBetResponse | null;
        try {
          bet = await placeTicketBetWithRetry(pending, {
            debugSgt: params.debugSgt,
            onAttempt: ({ attempt, reason }) => {
              setRegisterAttempt(attempt);
              setStatusReason(reason);
            },
          });
        } catch (err) {
          // A definite refusal spent nothing, so there is nothing to recover. Anything else
          // (timeouts, server errors) stays saved and is looked up before the next bet.
          if (err instanceof NoTicketsError || !isRetryableBetError(err)) {
            await clearPendingTicketBet();
          }
          throw err;
        }
        await clearPendingTicketBet();
        if (!bet) {
          throw new Error('The bet could not be placed. No ticket was spent.');
        }
        if (bet.tickets_left !== undefined) {
          params.onTicketsChanged?.(bet.tickets_left);
        }
        return { bet, token: params.token, direction: params.direction };
      } catch (err) {
        const message = describeBetError(err);
        setError(message);
        throw err;
      } finally {
        resetProgress();
      }
    },
    [recoverTicketBet, resetProgress, settleWagerWithServer],
  );

  const resumePendingWager = useCallback(
    async (
      walletAddress: string,
      options?: { debugSgt?: boolean },
    ): Promise<PlacedBlitzBet | null> => {
      const existing = await loadPendingWager(walletAddress);
      if (!existing) {
        setPendingWager(null);
        return null;
      }
      setError(null);
      try {
        return await settleWagerWithServer(existing, options?.debugSgt);
      } catch (err) {
        setError(describeBetError(err));
        throw err;
      } finally {
        resetProgress();
      }
    },
    [resetProgress, settleWagerWithServer],
  );

  const pausePendingWager = useCallback(() => {
    settleAbortRef.current?.abort();
  }, []);

  const discardPendingWager = useCallback(async () => {
    settleAbortRef.current?.abort();
    await clearPendingWager();
    setPendingWager(null);
    setError(null);
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return {
    isPlacingBet: phase !== 'idle',
    phase,
    registerAttempt,
    registerMaxAttempts: REGISTER_BACKOFF_MS.length + 1,
    statusReason,
    phaseStartedAt,
    pendingWager,
    error,
    placeBet,
    resumePendingTicketBet,
    resumePendingWager,
    pausePendingWager,
    discardPendingWager,
    clearError,
  };
}
