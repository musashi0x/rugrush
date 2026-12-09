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
import Svg, { Circle, Path } from 'react-native-svg';
import { pirateTheme } from '../theme/pirateTheme';

export const COINGECKO_ATTRIBUTION_TEXT = 'Market data powered by CoinGecko';
export const COINGECKO_URL = 'https://www.coingecko.com';

export interface CoinGeckoAttributionProps {
  variant?: 'compact' | 'card';
  style?: StyleProp<ViewStyle>;
  onPressUrl?: (url: string) => Promise<void> | void;
}

export async function openCoinGeckoAttributionLink(
  openUrl: (url: string) => Promise<unknown> = (url) => Linking.openURL(url),
): Promise<void> {
  try {
    await openUrl(COINGECKO_URL);
  } catch {
    // Ignore unsupported URL handler failures in restricted test/emulator environments
  }
}

export function CoinGeckoBrandMark({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" accessibilityLabel="CoinGecko logo">
      {/* Coin outer rim */}
      <Circle
        cx="16"
        cy="16"
        r="14.5"
        fill="#8DC63F"
        stroke={pirateTheme.colors.ink}
        strokeWidth="2"
      />
      {/* Inner gecko head silhouette */}
      <Path
        d="M11 21.5C11 16.8 13.6 12.2 18.6 11.4C21.2 11 23.2 12.6 23.2 14.8C23.2 17.1 21.2 18.8 18.4 19.2C16.2 19.5 14.8 20.6 14.4 22.3L11 21.5Z"
        fill="#F8F4EC"
      />
      {/* Stylized gecko crest & eye */}
      <Circle cx="19.5" cy="14.6" r="1.5" fill={pirateTheme.colors.ink} />
      <Circle cx="19.9" cy="14.2" r="0.45" fill="#FFB800" />
      <Path
        d="M9.6 15.8C10.5 12.4 13.3 9.8 16.8 9.2"
        stroke="#4D7C0F"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
      />
    </Svg>
  );
}

export function CoinGeckoAttribution({
  variant = 'compact',
  style,
  onPressUrl,
}: CoinGeckoAttributionProps) {
  const handlePress = () => {
    if (onPressUrl) {
      void onPressUrl(COINGECKO_URL);
      return;
    }
    void openCoinGeckoAttributionLink();
  };

  return (
    <Pressable
      onPress={handlePress}
      style={({ pressed }) => [
        styles.container,
        variant === 'card' ? styles.cardVariant : styles.compactVariant,
        pressed && styles.pressed,
        style,
      ]}
      accessibilityRole="link"
      accessibilityLabel={`${COINGECKO_ATTRIBUTION_TEXT}. Opens coingecko.com`}
    >
      <CoinGeckoBrandMark size={variant === 'card' ? 22 : 18} />
      <View style={styles.textWrap}>
        <Text style={styles.attributionText}>{COINGECKO_ATTRIBUTION_TEXT}</Text>
        <Text style={styles.linkHint}>coingecko.com ↗</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: pirateTheme.spacing.sm,
    borderRadius: pirateTheme.radii.md,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  compactVariant: {
    backgroundColor: pirateTheme.colors.pirateHull,
    paddingHorizontal: pirateTheme.spacing.md,
    paddingVertical: pirateTheme.spacing.xs + 2,
    alignSelf: 'center',
  },
  cardVariant: {
    backgroundColor: pirateTheme.colors.pirateHull,
    paddingHorizontal: pirateTheme.spacing.md,
    paddingVertical: pirateTheme.spacing.sm,
    ...pirateTheme.celShadow(3, 3, pirateTheme.colors.ink),
  },
  pressed: {
    opacity: 0.85,
    transform: [{ translateX: 1 }, { translateY: 1 }],
  },
  textWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  attributionText: {
    fontSize: 11,
    fontWeight: '700',
    color: pirateTheme.colors.ivory,
  },
  linkHint: {
    fontSize: 11,
    fontWeight: '800',
    color: pirateTheme.colors.treasureGold,
    textDecorationLine: 'underline',
  },
});
