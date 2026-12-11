import React, { useCallback, useEffect } from 'react';
import { useWindowDimensions } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { UseBlitzTicketsReturn } from '../../hooks/useBlitzTickets';
import type { UseMwaAuthReturn } from '../../hooks/useMwaAuth';
import { playArcadeSfx } from '../../services/arcadeSfx';
import { TicketSheet } from './TicketSheet';

export interface TicketCounterProps {
  auth: UseMwaAuthReturn;
  /** The screen's own `useBlitzTickets`, so its header and this sheet show one balance. */
  counter: UseBlitzTicketsReturn;
  visible: boolean;
  onClose: () => void;
  /** What a ticket does on the screen that opened the counter. */
  rules?: string;
}

/**
 * The ticket sheet wired to the signed-in wallet: buying (the one wallet prompt), checking a
 * purchase again, restoring, and cashing out. It closes itself once a purchase is credited.
 */
export function TicketCounter({ auth, counter, visible, onClose, rules }: TicketCounterProps) {
  const {
    walletAddress,
    walletSession,
    rememberWalletSession,
    solBalanceLamports,
    refreshBalance,
    openFaucet,
  } = auth;
  const { buy, retryPending, restore, cashOut, pendingRefund } = counter;
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const handleBuy = useCallback(
    async (quantity: number) => {
      if (!walletAddress) return;
      try {
        const step = await buy({
          walletAddress,
          walletSession,
          tickets: quantity,
          onSessionUpdated: (session) => void rememberWalletSession(session),
        });
        if (step.kind === 'credited') {
          playArcadeSfx('tick', { pitchRatio: 1.25 });
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          onClose();
        }
      } catch {
        // The sheet shows what went wrong; a purchase that may have been sent stays saved
      } finally {
        void refreshBalance();
      }
    },
    [buy, onClose, refreshBalance, rememberWalletSession, walletAddress, walletSession],
  );

  const handleRetry = useCallback(async () => {
    try {
      const step = await retryPending();
      if (step?.kind === 'credited') void refreshBalance();
    } catch {
      // Still unknown: the purchase stays saved and the sheet keeps offering the check
    }
  }, [refreshBalance, retryPending]);

  const handleRestore = useCallback(async () => {
    try {
      await restore();
    } catch {
      // The sheet shows the error
    }
  }, [restore]);

  const handleCashOut = useCallback(async () => {
    try {
      return await cashOut();
    } catch {
      return null;
    }
  }, [cashOut]);

  // A cash-out lands a few seconds after it is requested: re-read the wallet when it has
  const pendingRefundId = pendingRefund?.refund_id ?? null;
  useEffect(() => {
    if (pendingRefundId === null) void refreshBalance();
  }, [pendingRefundId, refreshBalance]);

  return (
    <TicketSheet
      visible={visible}
      onClose={onClose}
      tickets={counter.tickets}
      solBalanceLamports={solBalanceLamports}
      phase={counter.phase}
      notice={counter.notice}
      error={counter.error}
      pendingPurchase={counter.pendingPurchase}
      pendingRefund={pendingRefund}
      onBuy={(quantity) => void handleBuy(quantity)}
      onRetryPending={() => void handleRetry()}
      onRestore={() => void handleRestore()}
      onCashOut={handleCashOut}
      onOpenFaucet={() => void openFaucet()}
      maxHeight={Math.round(windowHeight * 0.85)}
      bottomInset={insets.bottom}
      rules={rules}
    />
  );
}
