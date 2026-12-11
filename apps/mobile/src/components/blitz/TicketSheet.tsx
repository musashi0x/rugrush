import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SOLANA_CONSTANTS } from '../../config/env';
import type { BlitzTicketsPhase } from '../../hooks/useBlitzTickets';
import {
  type TicketPurchaseIntent,
  clampTicketQuantity,
  maxAffordableTickets,
} from '../../services/blitzTickets';
import { pirateTheme } from '../../theme/pirateTheme';
import { playSmallButtonTap } from '../../services/arcadeSfx';
import { openSolscanUrl, solscanTxUrl } from '../../services/solscan';
import type { BlitzTicketRefund } from '../../types/api';
import { ticketSheetSummary } from '../../utils/blitzStake';
import { formatSol, formatSolAmount, truncateMiddle } from '../../utils/format';
import { Sprite } from '../art/Sprite';
import { ChunkyButton } from '../ui/Buttons';
import { CloseIcon, RefreshIcon, WalletIcon } from '../ui/PirateIcons';

const QUICK_PICKS = [10, 20, 40, 100] as const;
const DEFAULT_QUANTITY = 20;

export interface TicketSheetProps {
  visible: boolean;
  onClose: () => void;
  /** null while the balance is loading. */
  tickets: number | null;
  solBalanceLamports: number | null;
  phase: BlitzTicketsPhase;
  notice: string | null;
  error: string | null;
  pendingPurchase: TicketPurchaseIntent | null;
  pendingRefund: BlitzTicketRefund | null;
  /** Opens the wallet once for `quantity` tickets. */
  onBuy: (quantity: number) => void;
  onRetryPending: () => void;
  onRestore: () => void;
  /** Resolves with the cash-out, or null when it could not be started. */
  onCashOut: () => Promise<BlitzTicketRefund | null>;
  onOpenFaucet: () => void;
  maxHeight: number;
  bottomInset: number;
  /** What a ticket does on the screen that opened the counter. Defaults to the Blitz rules. */
  rules?: string;
}

/**
 * The ticket counter: buy any number of tickets with one wallet approval, then a Blitz call or
 * an Arcade run spends one without opening the wallet. Unspent tickets cash out at the price paid.
 */
export function TicketSheet(props: TicketSheetProps) {
  return (
    <Modal
      visible={props.visible}
      transparent
      animationType="slide"
      onRequestClose={props.onClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={props.onClose}
          accessibilityLabel="Close tickets"
        />
        {/* Mounted per opening, so the quantity and the cash-out question start fresh */}
        {props.visible ? <TicketSheetBody {...props} /> : null}
      </View>
    </Modal>
  );
}

function TicketSheetBody({
  onClose,
  tickets,
  solBalanceLamports,
  phase,
  notice,
  error,
  pendingPurchase,
  pendingRefund,
  onBuy,
  onRetryPending,
  onRestore,
  onCashOut,
  onOpenFaucet,
  maxHeight,
  bottomInset,
  rules,
}: TicketSheetProps) {
  const [wanted, setWanted] = useState(DEFAULT_QUANTITY);
  const [askCashOut, setAskCashOut] = useState(false);
  const [lastCashOut, setLastCashOut] = useState<BlitzTicketRefund | null>(null);

  const busy = phase !== 'idle';
  const affordable = maxAffordableTickets(solBalanceLamports);
  const canAfford = affordable >= 1;
  const quantity = clampTicketQuantity(wanted, affordable);
  const held = tickets ?? 0;
  const summary = ticketSheetSummary({ tickets: held, quantity });
  const price = formatSolAmount(SOLANA_CONSTANTS.BLITZ_TICKET_LAMPORTS);
  const winPays = formatSolAmount(SOLANA_CONSTANTS.BLITZ_TICKET_WIN_PAYOUT_LAMPORTS);

  const step = (delta: number) => setWanted(clampTicketQuantity(quantity + delta, affordable));

  const buyLabel =
    phase === 'signing'
      ? 'Approve in your wallet'
      : phase === 'confirming'
        ? 'Confirming on Solana'
        : `Buy ${quantity} ticket${quantity === 1 ? '' : 's'}`;

  const pendingPurchaseTxUrl = solscanTxUrl(pendingPurchase?.txSignature);
  const pendingRefundTxUrl = solscanTxUrl(pendingRefund?.payout_tx_sig);
  const lastCashOutTxUrl = solscanTxUrl(lastCashOut?.payout_tx_sig);

  const confirmCashOut = async () => {
    setAskCashOut(false);
    const refund = await onCashOut();
    if (refund) setLastCashOut(refund);
  };

  return (
    <View style={[styles.sheet, { maxHeight, paddingBottom: Math.max(bottomInset + 14, 22) }]}>
      <View style={styles.grip} />
      <View style={styles.header}>
        <Text style={styles.headerGlyph}>🎟</Text>
        <Text style={styles.title}>Tickets</Text>
        <View style={styles.grow} />
        <Pressable
          onPressIn={playSmallButtonTap}
          onPress={onClose}
          hitSlop={12}
          style={styles.closeBtn}
          accessibilityRole="button"
          accessibilityLabel="Close tickets"
        >
          <CloseIcon size={16} />
        </Pressable>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
        <View style={styles.stack}>
          <Text style={styles.stackCount}>{tickets === null ? '—' : held}</Text>
          <View style={styles.grow}>
            <Text style={styles.stackLabel}>In your stack</Text>
            <Text style={styles.stackWorth}>
              {tickets === null ? 'Checking your tickets…' : summary.holding}
            </Text>
          </View>
        </View>

        <Text style={styles.rules}>
          {rules ?? `1 ticket = 1 call · win pays ${winPays} SOL · a flat price returns it`}
        </Text>

        {pendingPurchase && !busy ? (
          <View style={[styles.note, styles.noteWarn]}>
            <Text style={styles.noteTitle}>Purchase not in your stack yet</Text>
            <Text style={styles.noteText}>
              {pendingPurchase.tickets} ticket{pendingPurchase.tickets === 1 ? '' : 's'}:{' '}
              {pendingPurchase.lastError ?? 'still being checked on Solana.'}
            </Text>
            {pendingPurchase.txSignature && pendingPurchaseTxUrl ? (
              <Pressable
                onPressIn={playSmallButtonTap}
                onPress={() => void openSolscanUrl(pendingPurchaseTxUrl)}
                hitSlop={8}
                style={({ pressed }) => pressed && styles.linkPressed}
                accessibilityRole="link"
                accessibilityLabel="View ticket purchase transaction on Solscan"
              >
                <Text style={styles.txLink}>
                  Tx {truncateMiddle(pendingPurchase.txSignature, 6, 6)} · Solscan ↗
                </Text>
              </Pressable>
            ) : null}
            <ChunkyButton label="Check again" compact onPress={onRetryPending} />
          </View>
        ) : (
          <>
            <View style={styles.pickRow} accessibilityRole="radiogroup">
              {QUICK_PICKS.map((pick) => {
                const selected = quantity === pick;
                const tooMany = pick > affordable;
                return (
                  <Pressable
                    onPressIn={playSmallButtonTap}
                    key={pick}
                    disabled={busy || tooMany}
                    onPress={() => setWanted(pick)}
                    style={[styles.pick, selected && styles.pickActive, tooMany && styles.dimmed]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected, disabled: busy || tooMany }}
                    accessibilityLabel={`${pick} tickets`}
                  >
                    <Text style={[styles.pickText, selected && styles.pickTextActive]}>{pick}</Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.stepperRow}>
              <Pressable
                onPressIn={playSmallButtonTap}
                onPress={() => step(-1)}
                onLongPress={() => step(-10)}
                disabled={busy || !canAfford || quantity <= 1}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.stepBtn,
                  pressed && styles.stepBtnPressed,
                  (busy || !canAfford || quantity <= 1) && styles.dimmed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="One ticket fewer. Hold for ten fewer."
              >
                <Text style={styles.stepGlyph}>−</Text>
              </Pressable>
              <View style={styles.quantityBox}>
                <Text style={styles.quantity}>{canAfford ? quantity : 0}</Text>
                <Text style={styles.quantityTotal}>
                  {canAfford ? summary.total : `${price} SOL each`}
                </Text>
              </View>
              <Pressable
                onPressIn={playSmallButtonTap}
                onPress={() => step(1)}
                onLongPress={() => step(10)}
                disabled={busy || !canAfford || quantity >= affordable}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.stepBtn,
                  pressed && styles.stepBtnPressed,
                  (busy || !canAfford || quantity >= affordable) && styles.dimmed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="One ticket more. Hold for ten more."
              >
                <Text style={styles.stepGlyph}>+</Text>
              </Pressable>
            </View>

            {canAfford ? (
              <ChunkyButton
                label={buyLabel}
                note={
                  phase === 'signing' || phase === 'confirming'
                    ? undefined
                    : `${price} SOL each · one approval`
                }
                busy={phase === 'signing' || phase === 'confirming'}
                disabled={busy}
                onPress={() => onBuy(quantity)}
              />
            ) : (
              <View style={[styles.note, styles.noteWarn]}>
                <Text style={styles.noteText}>
                  One ticket costs {price} SOL. Your wallet has {formatSol(solBalanceLamports ?? 0)}.
                </Text>
                <ChunkyButton
                  label="Get free Devnet SOL ↗"
                  compact
                  tone="emerald"
                  onPress={onOpenFaucet}
                />
              </View>
            )}
          </>
        )}

        {error ? (
          <View style={[styles.note, styles.noteError]}>
            <Text style={styles.noteText}>{error}</Text>
          </View>
        ) : notice && !(pendingPurchase && !busy) ? (
          <View style={styles.note}>
            <Text style={styles.noteText}>{notice}</Text>
          </View>
        ) : null}

        {pendingRefund ? (
          <View style={styles.refundBlock}>
            <View style={styles.refundRow}>
              <Sprite name="coinSpin" width={20} />
              <Text style={styles.refundText}>
                Cash-out on its way: {pendingRefund.tickets} ticket
                {pendingRefund.tickets === 1 ? '' : 's'} → {formatSolAmount(pendingRefund.lamports)} SOL
              </Text>
            </View>
            {pendingRefund.payout_tx_sig && pendingRefundTxUrl ? (
              <Pressable
                onPressIn={playSmallButtonTap}
                onPress={() => void openSolscanUrl(pendingRefundTxUrl)}
                hitSlop={8}
                style={({ pressed }) => pressed && styles.linkPressed}
                accessibilityRole="link"
                accessibilityLabel="View cash-out transaction on Solscan"
              >
                <Text style={styles.txLink}>
                  Tx {truncateMiddle(pendingRefund.payout_tx_sig, 6, 6)} · Solscan ↗
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : lastCashOut ? (
          <View style={styles.refundBlock}>
            <View style={styles.refundRow}>
              <Text style={[styles.refundText, styles.refundDone]}>
                ✓ {formatSolAmount(lastCashOut.lamports)} SOL is back in your wallet
              </Text>
            </View>
            {lastCashOut.payout_tx_sig && lastCashOutTxUrl ? (
              <Pressable
                onPressIn={playSmallButtonTap}
                onPress={() => void openSolscanUrl(lastCashOutTxUrl)}
                hitSlop={8}
                style={({ pressed }) => pressed && styles.linkPressed}
                accessibilityRole="link"
                accessibilityLabel="View cash-out transaction on Solscan"
              >
                <Text style={styles.txLink}>
                  Tx {truncateMiddle(lastCashOut.payout_tx_sig, 6, 6)} · Solscan ↗
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={styles.divider} />

        {askCashOut ? (
          <View style={[styles.note, styles.noteWarn]}>
            <Text style={styles.noteText}>
              {summary.cashOut}?
            </Text>
            <View style={styles.confirmRow}>
              <ChunkyButton
                label="Cash out"
                compact
                tone="emerald"
                onPress={() => void confirmCashOut()}
                style={styles.grow}
              />
              <ChunkyButton
                label="Keep playing"
                compact
                tone="hull"
                onPress={() => setAskCashOut(false)}
                style={styles.grow}
              />
            </View>
          </View>
        ) : (
          <View style={styles.footRow}>
            <ChunkyButton
              label="Cash out"
              compact
              tone="parchment"
              icon={<WalletIcon size={22} />}
              onPress={() => setAskCashOut(true)}
              disabled={held < 1 || (busy && phase !== 'cashing-out')}
              busy={phase === 'cashing-out'}
              style={styles.grow}
            />
            <ChunkyButton
              label="Restore"
              compact
              tone="hull"
              icon={<RefreshIcon size={22} />}
              onPress={onRestore}
              disabled={busy && phase !== 'restoring'}
              busy={phase === 'restoring'}
              accessibilityLabel="Restore purchases"
              style={styles.grow}
            />
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const { colors, type, fonts } = pirateTheme;

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(5, 10, 22, 0.72)',
  },
  sheet: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    backgroundColor: colors.pirateHull,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 3,
    borderBottomWidth: 0,
    borderColor: colors.ink,
    paddingHorizontal: 22,
    paddingTop: 10,
    gap: 10,
  },
  grip: {
    alignSelf: 'center',
    width: 44,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.slate,
    opacity: 0.5,
    marginBottom: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerGlyph: {
    fontSize: 22,
    lineHeight: 28,
  },
  title: {
    ...type.title,
    color: colors.ivory,
  },
  grow: {
    flex: 1,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(11, 26, 51, 0.7)',
    borderWidth: 1.5,
    borderColor: 'rgba(163, 184, 217, 0.25)',
  },
  body: {
    gap: 12,
  },
  stack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: 'rgba(11, 26, 51, 0.6)',
  },
  stackCount: {
    ...type.figure,
    fontSize: 40,
    lineHeight: 44,
    color: colors.treasureGold,
    minWidth: 48,
    textAlign: 'center',
  },
  stackLabel: {
    ...type.label,
    color: colors.slate,
  },
  stackWorth: {
    ...type.bodyBold,
    color: colors.ivory,
  },
  rules: {
    ...type.body,
    fontSize: 13.5,
    lineHeight: 19,
    color: colors.slate,
  },
  pickRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pick: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: 'rgba(163, 184, 217, 0.3)',
    backgroundColor: 'rgba(11, 26, 51, 0.6)',
  },
  pickActive: {
    backgroundColor: colors.treasureGold,
    borderColor: colors.ink,
  },
  pickText: {
    ...type.value,
    color: colors.ivory,
  },
  pickTextActive: {
    color: colors.ink,
  },
  dimmed: {
    opacity: 0.4,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stepBtn: {
    width: 52,
    height: 52,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: colors.hullHighlight,
  },
  stepBtnPressed: {
    backgroundColor: colors.abyssalSea,
  },
  stepGlyph: {
    fontFamily: fonts.hudBold,
    fontSize: 30,
    lineHeight: 34,
    color: colors.ivory,
  },
  quantityBox: {
    flex: 1,
    alignItems: 'center',
  },
  quantity: {
    ...type.figure,
    fontSize: 38,
    lineHeight: 42,
    color: colors.ivory,
  },
  quantityTotal: {
    ...type.label,
    letterSpacing: 0.6,
    color: colors.slate,
  },
  note: {
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.ink,
    borderLeftWidth: 5,
    borderLeftColor: colors.logPoseCyan,
    backgroundColor: 'rgba(11, 26, 51, 0.7)',
  },
  noteWarn: {
    borderLeftColor: colors.treasureGold,
  },
  noteError: {
    borderLeftColor: colors.krakenCrimson,
  },
  noteTitle: {
    ...type.label,
    fontFamily: fonts.hudBold,
    color: colors.treasureGold,
  },
  noteText: {
    ...type.body,
    color: colors.ivory,
  },
  refundBlock: {
    gap: 4,
  },
  refundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  txLink: {
    ...type.mono,
    fontSize: 12,
    color: colors.treasureGold,
    textDecorationLine: 'underline',
  },
  linkPressed: {
    opacity: 0.65,
  },
  refundText: {
    ...type.body,
    flex: 1,
    color: colors.ivory,
  },
  refundDone: {
    color: colors.seaDevilEmerald,
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(163, 184, 217, 0.18)',
  },
  confirmRow: {
    flexDirection: 'row',
    gap: 10,
  },
  footRow: {
    flexDirection: 'row',
    gap: 10,
  },
});
