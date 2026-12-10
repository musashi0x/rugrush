import { useCallback, useState } from 'react';
import {
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import { Buffer } from 'buffer';
import { ENV, SOLANA_CONSTANTS, isVaultConfigured } from '../config/env';
import { ApiError, apiClient } from '../services/apiClient';
import {
  clearPendingWager,
  loadPendingWager,
  savePendingWager,
  type PendingWager,
} from '../services/blitzSession';
import { TimeoutError, describeError, withTimeout } from '../services/errors';
import { getConnection, waitForSignature } from '../services/solanaRpc';
import { VaultUnavailableError, assertVaultReady } from '../services/vaultCheck';
import { WalletAccountMismatchError } from '../services/wallet/mwaSession';
import { getWalletTransport, type WalletSession } from '../services/wallet/transport';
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
  /** The connected wallet; its transport signs and sends the wager. */
  walletSession?: WalletSession | null;
  durationSeconds?: BlitzDurationSeconds;
  debugSgt?: boolean;
  /** Called with the session the wallet visit returned so the caller can store the new token. */
  onSessionUpdated?: (session: WalletSession) => void;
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

export interface UseBlitzBetReturn {
  isPlacingBet: boolean;
  phase: BlitzBetPhase;
  pendingWager: PendingWager | null;
  lastTxSignature: string | null;
  error: string | null;
  placeBet: (params: PlaceBlitzBetParams) => Promise<PlacedBlitzBet>;
  /** Retries the saved wager for this wallet, if any. Resolves null when there is none. */
  resumePendingWager: (
    walletAddress: string,
    options?: { debugSgt?: boolean },
  ) => Promise<PlacedBlitzBet | null>;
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
  if (!(err instanceof ApiError)) return true;
  if (err.status === 0 || err.status === 429 || err.status >= 500) return true;
  // The server's RPC node may simply not have seen the transaction yet
  return err.status === 400 && err.message.toLowerCase().includes('not found or not confirmed');
}

const REGISTER_BACKOFF_MS = [1_500, 3_000, 5_000, 8_000];
const WALLET_SESSION_TIMEOUT_MS = 120_000;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Registers an already-sent wager with the server, retrying transient failures.
 * The endpoint is idempotent on the signature, so repeating it can never create two bets.
 */
export async function registerWagerWithRetry(
  wager: PendingWager,
  options: {
    debugSgt?: boolean;
    backoffMs?: number[];
    post?: typeof apiClient.placeBlitzBet;
    wait?: (ms: number) => Promise<void>;
  } = {},
): Promise<BlitzBetResponse> {
  const backoff = options.backoffMs ?? REGISTER_BACKOFF_MS;
  const post = options.post ?? ((payload) => apiClient.placeBlitzBet(payload));
  const wait = options.wait ?? sleep;

  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= backoff.length; attempt += 1) {
    try {
      return await post({
        token_address: wager.token.token_address,
        token_symbol: wager.token.symbol,
        direction: wager.direction,
        bet_tx_sig: wager.txSignature,
        duration_seconds: wager.durationSeconds,
        debug_sgt: options.debugSgt || undefined,
      });
    } catch (err) {
      lastErr = err;
      if (!isRetryableBetError(err) || attempt === backoff.length) break;
      await wait(backoff[attempt]);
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
    err instanceof VaultUnavailableError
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
  return describeError(err, 'The wager could not be placed. Nothing was sent.');
}

export function useBlitzBet(): UseBlitzBetReturn {
  const [phase, setPhase] = useState<BlitzBetPhase>('idle');
  const [pendingWager, setPendingWager] = useState<PendingWager | null>(null);
  const [lastTxSignature, setLastTxSignature] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Confirm on-chain (HTTP polling), then register with the server. */
  const settleWagerWithServer = useCallback(
    async (wager: PendingWager, debugSgt?: boolean): Promise<PlacedBlitzBet> => {
      setPendingWager(wager);
      setPhase('confirming');

      const outcome = await waitForSignature(wager.txSignature, wager.lastValidBlockHeight, {
        timeoutMs: 40_000,
      });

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

      setPhase('registering');
      try {
        const bet = await registerWagerWithRetry(wager, { debugSgt });
        await clearPendingWager();
        setPendingWager(null);
        return { bet, token: wager.token, direction: wager.direction };
      } catch (err) {
        const reason = describeError(
          err,
          'The server could not register your wager yet.',
        );
        const updated: PendingWager = { ...wager, lastError: reason };
        await savePendingWager(updated);
        setPendingWager(updated);
        throw new PendingWagerError(reason, updated);
      }
    },
    [],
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
        // Never sign a second wager while an earlier one is still unregistered.
        const existing = await loadPendingWager(params.walletAddress);
        if (existing) {
          return await settleWagerWithServer(existing, params.debugSgt);
        }

        if (!isVaultConfigured()) {
          throw new Error(
            'This build has no prize vault configured (EXPO_PUBLIC_VAULT_PUBLIC_KEY), so wagers are disabled.',
          );
        }

        setPhase('signing');
        await assertVaultReady(() => apiClient.getBlitzVault(), ENV.vaultPublicKey);
        const payerPubkey = new PublicKey(params.walletAddress);
        const vaultPubkey = new PublicKey(ENV.vaultPublicKey);
        const connection = getConnection();

        const {
          context: { slot: minContextSlot },
          value: latestBlockhash,
        } = await connection.getLatestBlockhashAndContext('confirmed');

        const transaction = buildBlitzWagerTransaction({
          payer: payerPubkey,
          vault: vaultPubkey,
          tokenAddress: params.token.token_address,
          direction: params.direction,
          recentBlockhash: latestBlockhash.blockhash,
        });

        const session: WalletSession = params.walletSession ?? {
          kind: 'mwa',
          walletAddress: params.walletAddress,
          authToken: null,
          accountAddressB64: null,
        };
        const sent = await withTimeout(
          getWalletTransport(session.kind).sendTransaction(transaction, {
            session,
            minContextSlot,
            connection,
            // Kept even if the player then declines: the wallet has already replaced the token
            onAuthorized: params.onSessionUpdated,
          }),
          WALLET_SESSION_TIMEOUT_MS,
          'The wallet did not answer in time. Nothing was sent — try again.',
        );
        const txSignature = sent.signature;
        params.onSessionUpdated?.(sent.session);

        // From here on SOL may have left the wallet: persist BEFORE any further network call.
        const wager: PendingWager = {
          txSignature,
          walletAddress: params.walletAddress,
          direction: params.direction,
          token: params.token,
          durationSeconds: params.durationSeconds,
          lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
          createdAt: Date.now(),
          lastError: null,
        };
        await savePendingWager(wager);
        setLastTxSignature(txSignature);

        return await settleWagerWithServer(wager, params.debugSgt);
      } catch (err) {
        const message = describeBetError(err);
        setError(message);
        throw err;
      } finally {
        setPhase('idle');
      }
    },
    [settleWagerWithServer],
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
        setPhase('idle');
      }
    },
    [settleWagerWithServer],
  );

  const discardPendingWager = useCallback(async () => {
    await clearPendingWager();
    setPendingWager(null);
    setError(null);
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return {
    isPlacingBet: phase !== 'idle',
    phase,
    pendingWager,
    lastTxSignature,
    error,
    placeBet,
    resumePendingWager,
    discardPendingWager,
    clearError,
  };
}
