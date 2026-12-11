import React from 'react';
import {
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { pirateTheme } from '../theme/pirateTheme';
import type { ChartProofLink } from '../services/chartProof';
import { CoinGeckoBrandMark } from './CoinGeckoAttribution';

export const CHART_PROOF_ACTION = 'Verify on GeckoTerminal';
export const CHART_PROOF_DATA_ACTION = 'Raw candles';

export async function openChartProof(
  url: string,
  openUrl: (url: string) => Promise<unknown> = (target) => Linking.openURL(target),
): Promise<void> {
  try {
    await openUrl(url);
  } catch {
    // No browser to hand the link to (restricted emulator, test environment)
  }
}

export interface ChartProofProps {
  /** Ticker of the revealed token, without the `$`. */
  symbol: string;
  link: ChartProofLink;
  /** `footer`: the quiet line under the chart. `button`: an inked button on parchment. */
  variant?: 'footer' | 'button';
  /** `button` only: also offer the raw candles, as a text link under the button. */
  withData?: boolean;
  onPressIn?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * The way out to GeckoTerminal (CoinGecko's on-chain charts) once a chart is revealed, so the
 * player can check that it was real. The footer takes the place of the CoinGecko attribution and
 * carries two links: the same pool's chart at the round's timeframe, and the round's raw candles.
 */
export function ChartProof({
  symbol,
  link,
  variant = 'footer',
  withData = false,
  onPressIn,
  style,
}: ChartProofProps) {
  const chartLabel = `${symbol}, ${link.candleLabel}. ${CHART_PROOF_ACTION}, CoinGecko's on-chain charts`;

  const dataUrl = link.dataUrl;
  const dataLabel = `${CHART_PROOF_DATA_ACTION} of this chart from GeckoTerminal`;

  if (variant === 'button') {
    return (
      <View style={[styles.buttonStack, style]}>
        <Pressable
          onPressIn={onPressIn}
          onPress={() => void openChartProof(link.url)}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          accessibilityRole="link"
          accessibilityLabel={chartLabel}
        >
          <CoinGeckoBrandMark size={18} />
          <Text style={styles.buttonText}>{CHART_PROOF_ACTION.toUpperCase()} ↗</Text>
        </Pressable>
        {withData && dataUrl ? (
          <Pressable
            onPressIn={onPressIn}
            onPress={() => void openChartProof(dataUrl)}
            hitSlop={FOOTER_HIT_SLOP}
            style={({ pressed }) => [styles.dataOnParchment, pressed && styles.pressed]}
            accessibilityRole="link"
            accessibilityLabel={dataLabel}
          >
            <Text style={styles.dataOnParchmentText}>
              {CHART_PROOF_DATA_ACTION.toUpperCase()} ↗
            </Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <View style={[styles.footer, style]}>
      <Pressable
        onPressIn={onPressIn}
        onPress={() => void openChartProof(link.url)}
        hitSlop={FOOTER_HIT_SLOP}
        style={({ pressed }) => [styles.footerLink, pressed && styles.pressed]}
        accessibilityRole="link"
        accessibilityLabel={chartLabel}
      >
        <CoinGeckoBrandMark size={14} />
        <Text style={styles.action}>{CHART_PROOF_ACTION} ↗</Text>
      </Pressable>
      {dataUrl ? (
        <Pressable
          onPressIn={onPressIn}
          onPress={() => void openChartProof(dataUrl)}
          hitSlop={FOOTER_HIT_SLOP}
          style={({ pressed }) => [styles.footerLink, pressed && styles.pressed]}
          accessibilityRole="link"
          accessibilityLabel={dataLabel}
        >
          <Text style={styles.action}>{CHART_PROOF_DATA_ACTION} ↗</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const FOOTER_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 };

const styles = StyleSheet.create({
  // Same quiet footer line as the attribution
  footer: {
    alignSelf: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 22,
    rowGap: 1,
    paddingVertical: 5,
    paddingHorizontal: pirateTheme.spacing.md,
  },
  footerLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pressed: {
    opacity: 0.6,
  },
  // Inked outline on parchment, like the stat boxes of the result scroll
  buttonStack: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: 6,
  },
  dataOnParchment: {
    paddingVertical: 2,
    paddingHorizontal: 10,
  },
  dataOnParchmentText: {
    fontFamily: pirateTheme.fonts.hudBold,
    fontSize: 12,
    lineHeight: 15,
    letterSpacing: 1,
    color: pirateTheme.colors.sepiaMuted,
  },
  button: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 40,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: pirateTheme.colors.ink,
    backgroundColor: 'rgba(20, 17, 15, 0.06)',
  },
  buttonText: {
    fontFamily: pirateTheme.fonts.hudBold,
    fontSize: 13,
    lineHeight: 16,
    letterSpacing: 1,
    color: pirateTheme.colors.ink,
  },
  action: {
    ...pirateTheme.type.caption,
    fontSize: 11,
    lineHeight: 14,
    color: pirateTheme.colors.treasureGold,
  },
});
