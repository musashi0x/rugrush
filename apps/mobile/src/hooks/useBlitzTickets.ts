import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { PublicKey } from '@solana/web3.js';
import { ENV, SOLANA_CONSTANTS, isVaultConfigured } from '../config/env';
import { ApiError, apiClient } from '../services/apiClient';
import { playCoinsPaid, playCoinsReturned } from '../services/arcadeSfx';
import {
  type PurchaseStep,
  type TicketPurchaseIntent,
  advancePurchase,
  buildTicketPurchaseTransaction,
  cashOutFailure,
  clearPurchaseIntent,
  loadPurchaseIntent,
  purchaseRetryDelayMs,
  restoreTicketPurchases,
  savePurchaseIntent,
  walletDefinitelyDeclined,
} from '../services/blitzTickets';
import { describeError, withTimeout } from '../services/errors';
import { getConnection, waitForSignature } from '../services/solanaRpc';
import { assertVaultReady } from '../services/vaultCheck';
import { getWalletTransport, type WalletSession } from '../services/wallet/transport';
import type { BlitzTicketPurchaseResponse, BlitzTicketRefund } from '../types/api';

export type BlitzTicketsPhase =
  | 'idle'
  | 'signing'
  | 'confirming'
  | 'restoring'
  | 'cashing-out';

export interface BuyTicketsParams {
  walletAddress: string;
  walletSession?: WalletSession | null;
  tickets: number;
  /** Called with the session the wallet visit returned so the caller can store the new token. */
  onSessionUpdated?: (session: WalletSession) => void;
}

export interface UseBlitzTicketsReturn {
  /** null until the balance has loaded for the signed-in wallet. */
  tickets: number | null;
  /** The newest cash-out that has not confirmed on-chain yet. */
  pendingRefund: BlitzTicketRefund | null;
  phase: BlitzTicketsPhase;
  isBusy: boolean;
  /** A purchase that was paid for (or may have been) and is not credited yet. */
  pendingPurchase: TicketPurchaseIntent | null;
  /** One-line progress or outcome text for the sheet. */
  notice: string | null;
  error: string | null;
  refresh: () => Promise<void>;
  /** Takes a balance the server reported with a bet or a settlement. */
  setTickets: (tickets: number) => void;
  buy: (params: BuyTicketsParams) => Promise<PurchaseStep>;
  retryPending: () => Promise<PurchaseStep | null>;
  /** Finds purchases in the wallet's own history. Resolves how many tickets were added. */
  restore: () => Promise<number>;
  cashOut: () => Promise<BlitzTicketRefund>;
  clearMessages: () => void;
}

const CONFIRM_TIMEOUT_MS = 12_000;
const PURCHASE_REQUEST_TIMEOUT_MS = 10_000;
const PURCHASE_BACKOFF_MS = [1_000, 2_000];
const WALLET_SESSION_TIMEOUT_MS = 120_000;
/** Without a block height to compare, a purchase this old can no longer land. */
const INTENT_MAX_AGE_MS = 5 * 60_000;
const REFUND_RECHECK_MS = [4_000, 10_000, 20_000];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isRetryablePurchaseError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  if (err.code === 'tx_not_indexed' || err.code === 'rpc_unavailable') return true;
  return err.status === 0 || err.status === 429 || err.status >= 500;
}

/** `POST /tickets/purchase` with a short backoff: the server may not have seen the transaction yet. */
async function purchaseWithRetry(signature: string): Promise<BlitzTicketPurchaseResponse> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= PURCHASE_BACKOFF_MS.length; attempt += 1) {
    try {
      return await apiClient.purchaseBlitzTickets(signature, {
        timeoutMs: PURCHASE_REQUEST_TIMEOUT_MS,
      });
    } catch (err) {
      lastErr = err;
      if (!isRetryablePurchaseError(err) || attempt === PURCHASE_BACKOFF_MS.length) break;
      await sleep(PURCHASE_BACKOFF_MS[attempt]);
    }
  }
  throw lastErr;
}

function restoreFor(walletAddress: string) {
  return restoreTicketPurchases({
    listSignatures: async () => {
      const entries = await getConnection().getSignaturesForAddress(
        new PublicKey(walletAddress),
        { limit: 20 },
        'confirmed',
      );
      return entries.map((e) => ({ signature: e.signature, memo: e.memo, err: e.err }));
    },
    purchase: purchaseWithRetry,
  });
}

/** `advance`, but a check that itself failed leaves the purchase saved instead of throwing. */
async function advanceSafely(intent: TicketPurchaseIntent): Promise<PurchaseStep> {
  try {
    return await advance(intent);
  } catch {
    return {
      kind: 'pending',
      reason: 'Could not check your purchase just now. It is saved — retrying.',
    };
  }
}

function advance(intent: TicketPurchaseIntent): Promise<PurchaseStep> {
  return advancePurchase(intent, {
    waitForSignature: (signature, lastValidBlockHeight) =>
      waitForSignature(signature, lastValidBlockHeight, { timeoutMs: CONFIRM_TIMEOUT_MS }),
    purchase: purchaseWithRetry,
    restore: () => restoreFor(intent.walletAddress),
    isBlockhashExpired: async (lastValidBlockHeight) => {
      if (lastValidBlockHeight === null) {
        return Date.now() - intent.createdAt > INTENT_MAX_AGE_MS;
      }
      return (await getConnection().getBlockHeight('confirmed')) > lastValidBlockHeight;
    },
  });
}

interface WalletState {
  wallet: string | null;
  tickets: number | null;
  pendingRefund: BlitzTicketRefund | null;
  pendingPurchase: TicketPurchaseIntent | null;
}

const EMPTY: WalletState = {
  wallet: null,
  tickets: null,
  pendingRefund: null,
  pendingPurchase: null,
};

/**
 * The signed-in wallet's Blitz tickets: balance, buying (the only wallet prompt), restoring a
 * purchase that was paid for but not credited, and cashing out.
 */
export function useBlitzTickets(walletAddress: string | null): UseBlitzTicketsReturn {
  // Everything belongs to one wallet: values loaded for another wallet are never shown
  const [state, setState] = useState<WalletState>(EMPTY);
  const [phase, setPhase] = useState<BlitzTicketsPhase>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const walletRef = useRef<string | null>(walletAddress);
  const busyRef = useRef(false);

  const own = state.wallet === walletAddress && walletAddress !== null ? state : EMPTY;

  const patch = useCallback((wallet: string, change: Partial<WalletState>) => {
    if (walletRef.current !== wallet) return;
    setState((prev) => ({ ...(prev.wallet === wallet ? prev : EMPTY), wallet, ...change }));
  }, []);

  /** Applies where a purchase ended up, and keeps or forgets the saved intent accordingly. */
  const applyStep = useCallback(
    async (intent: TicketPurchaseIntent, step: PurchaseStep): Promise<void> => {
      if (step.kind === 'credited') {
        await clearPurchaseIntent();
        patch(intent.walletAddress, { tickets: step.tickets, pendingPurchase: null });
        // Only for tickets this call added: a purchase already in the stack was heard before
        if (step.credited > 0) playCoinsPaid();
        setNotice(
          step.credited > 0
            ? `${step.credited} ticket${step.credited === 1 ? '' : 's'} added to your stack.`
            : 'That purchase was already in your stack.',
        );
      } else if (step.kind === 'cleared') {
        await clearPurchaseIntent();
        patch(intent.walletAddress, { pendingPurchase: null });
        setError(step.reason);
      } else {
        const kept = { ...intent, lastError: step.reason };
        await savePurchaseIntent(kept);
        patch(intent.walletAddress, { pendingPurchase: kept });
        setNotice(step.reason);
      }
    },
    [patch],
  );

  const refresh = useCallback(async (): Promise<void> => {
    const wallet = walletRef.current;
    if (!wallet) return;
    try {
      const res = await apiClient.getBlitzTickets();
      patch(wallet, { tickets: res.tickets, pendingRefund: res.pending_refund });
    } catch {
      // The balance stays as it was; the next bet or refresh corrects it
    }
  }, [patch]);

  const retryPending = useCallback(async (): Promise<PurchaseStep | null> => {
    const wallet = walletRef.current;
    if (!wallet || busyRef.current) return null;
    const intent = await loadPurchaseIntent(wallet);
    if (!intent) {
      patch(wallet, { pendingPurchase: null });
      return null;
    }
    busyRef.current = true;
    setPhase('confirming');
    setError(null);
    try {
      const step = await advanceSafely(intent);
      await applyStep(intent, step);
      return step;
    } finally {
      busyRef.current = false;
      setPhase('idle');
    }
  }, [applyStep, patch]);

  // An unfinished purchase is checked again by itself, on a backoff and whenever the app comes
  // back to the front (Android freezes the app while the wallet is open, so the wallet's answer
  // or the confirmation often arrives exactly then).
  const hasPendingPurchase = own.pendingPurchase !== null;
  useEffect(() => {
    if (!hasPendingPurchase) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = (attempt: number) => {
      timer = setTimeout(() => {
        void retryPending()
          .catch(() => null)
          .then(() => {
            if (!cancelled) schedule(attempt + 1);
          });
      }, purchaseRetryDelayMs(attempt));
    };
    schedule(0);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void retryPending().catch(() => null);
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      subscription.remove();
    };
  }, [hasPendingPurchase, retryPending]);

  // On sign-in (and wallet change): load the balance and finish any purchase left unfinished
  useEffect(() => {
    walletRef.current = walletAddress;
    if (!walletAddress) return;
    let cancelled = false;
    void (async () => {
      await refresh();
      if (cancelled) return;
      await retryPending();
    })();
    return () => {
      cancelled = true;
    };
  }, [walletAddress, refresh, retryPending]);

  const setTickets = useCallback(
    (tickets: number) => {
      const wallet = walletRef.current;
      if (wallet) patch(wallet, { tickets });
    },
    [patch],
  );

  const buy = useCallback(
    async (params: BuyTicketsParams): Promise<PurchaseStep> => {
      if (busyRef.current) {
        throw new Error('A ticket purchase is already in progress.');
      }
      busyRef.current = true;
      setError(null);
      setNotice(null);
      let intent: TicketPurchaseIntent | null = null;
      // True from the moment the wallet is handed the purchase until it is known to have said no
      let mayHaveSent = false;
      try {
        // Never sign a second purchase while an earlier one is still uncredited
        const unfinished = await loadPurchaseIntent(params.walletAddress);
        if (unfinished) {
          mayHaveSent = true;
          setPhase('confirming');
          const step = await advanceSafely(unfinished);
          await applyStep(unfinished, step);
          return step;
        }

        if (!isVaultConfigured()) {
          throw new Error(
            'This build has no prize vault configured (EXPO_PUBLIC_VAULT_PUBLIC_KEY), so tickets are off.',
          );
        }

        setPhase('signing');
        await assertVaultReady(() => apiClient.getBlitzVault(), ENV.vaultPublicKey, {
          ticketLamports: SOLANA_CONSTANTS.BLITZ_TICKET_LAMPORTS,
        });
        const connection = getConnection();
        const {
          context: { slot: minContextSlot },
          value: latestBlockhash,
        } = await connection.getLatestBlockhashAndContext('confirmed');

        const transaction = buildTicketPurchaseTransaction({
          payer: new PublicKey(params.walletAddress),
          vault: new PublicKey(ENV.vaultPublicKey),
          tickets: params.tickets,
          recentBlockhash: latestBlockhash.blockhash,
        });

        // Saved BEFORE the wallet opens: with MWA the wallet may broadcast while this app is
        // in the background, and the purchase must be findable even if the app is killed there.
        intent = {
          walletAddress: params.walletAddress,
          tickets: params.tickets,
          createdAt: Date.now(),
          lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
          txSignature: null,
          lastError: null,
        };
        await savePurchaseIntent(intent);

        const session: WalletSession = params.walletSession ?? {
          kind: 'mwa',
          walletAddress: params.walletAddress,
          authToken: null,
          accountAddressB64: null,
        };
        const saved = intent;
        mayHaveSent = true;
        const walletVisit = getWalletTransport(session.kind).sendTransaction(transaction, {
          session,
          minContextSlot,
          connection,
          onAuthorized: params.onSessionUpdated,
        });
        try {
          const sent = await withTimeout(
            walletVisit,
            WALLET_SESSION_TIMEOUT_MS,
            'The wallet did not answer in time. If it sent the purchase, your tickets will appear here.',
          );
          params.onSessionUpdated?.(sent.session);
          intent = { ...saved, txSignature: sent.signature };
          await savePurchaseIntent(intent);
        } catch (err) {
          if (walletDefinitelyDeclined(err)) {
            // The wallet said no (declined, wrong account, no wallet): nothing was sent
            mayHaveSent = false;
            await clearPurchaseIntent();
            intent = null;
            throw err;
          }
          // Anything else proves nothing: the wallet may have sent the purchase before its
          // session broke or timed out. Keep it saved and go and look for it.
          // A signature that still arrives late is not thrown away either.
          void walletVisit
            .then(async (late) => {
              const current = await loadPurchaseIntent(saved.walletAddress);
              if (current && current.createdAt === saved.createdAt && !current.txSignature) {
                const withSignature = { ...current, txSignature: late.signature };
                await savePurchaseIntent(withSignature);
                patch(saved.walletAddress, { pendingPurchase: withSignature });
              }
            })
            .catch(() => null);
        }
        patch(params.walletAddress, { pendingPurchase: intent });

        // From here on the purchase may be on-chain: nothing below may report "nothing was sent"
        setPhase('confirming');
        const step = await advanceSafely(intent);
        await applyStep(intent, step);
        return step;
      } catch (err) {
        setError(
          mayHaveSent
            ? 'Could not finish checking your purchase. It is saved — open this sheet again to retry.'
            : describeError(err, 'The tickets could not be bought. Nothing was sent.'),
        );
        throw err;
      } finally {
        busyRef.current = false;
        setPhase('idle');
      }
    },
    [applyStep, patch],
  );

  const restore = useCallback(async (): Promise<number> => {
    const wallet = walletRef.current;
    if (!wallet || busyRef.current) return 0;
    busyRef.current = true;
    setPhase('restoring');
    setError(null);
    setNotice(null);
    try {
      const found = await restoreFor(wallet);
      if (found) patch(wallet, { tickets: found.tickets });
      const credited = found?.credited ?? 0;
      if (credited > 0) playCoinsPaid();
      setNotice(
        credited > 0
          ? `${credited} ticket${credited === 1 ? '' : 's'} restored.`
          : 'No uncredited purchases were found in your wallet.',
      );
      return credited;
    } catch (err) {
      setError(describeError(err, 'Could not check your wallet for purchases. Try again.'));
      throw err;
    } finally {
      busyRef.current = false;
      setPhase('idle');
    }
  }, [patch]);

  const cashOut = useCallback(async (): Promise<BlitzTicketRefund> => {
    const wallet = walletRef.current;
    if (!wallet) throw new Error('Connect your Solana wallet first.');
    if (busyRef.current) throw new Error('Another ticket action is still running.');
    busyRef.current = true;
    setPhase('cashing-out');
    setError(null);
    setNotice(null);
    try {
      const refund = await apiClient.refundBlitzTickets();
      playCoinsReturned();
      patch(wallet, {
        tickets: 0,
        pendingRefund: refund.payout_state === 'SENT' ? refund : null,
      });
      // The transfer confirms a few seconds later; look again without making the player ask
      for (const delay of REFUND_RECHECK_MS) {
        setTimeout(() => {
          if (walletRef.current === wallet) void refresh();
        }, delay);
      }
      return refund;
    } catch (err) {
      const failure = cashOutFailure(err);
      setError(failure.message);
      // A lost answer may hide a cash-out that went through: show what the server has
      if (failure.stackUnknown) void refresh();
      throw err;
    } finally {
      busyRef.current = false;
      setPhase('idle');
    }
  }, [patch, refresh]);

  const clearMessages = useCallback(() => {
    setError(null);
    setNotice(null);
  }, []);

  return {
    tickets: own.tickets,
    pendingRefund: own.pendingRefund,
    phase,
    isBusy: phase !== 'idle',
    pendingPurchase: own.pendingPurchase,
    notice,
    error,
    refresh,
    setTickets,
    buy,
    retryPending,
    restore,
    cashOut,
    clearMessages,
  };
}
