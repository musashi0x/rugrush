import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Sprite } from '../art/Sprite';
import type { SpriteName } from '../art/sprites';
import { playSmallButtonTap } from '../../services/arcadeSfx';
import { pirateTheme } from '../../theme/pirateTheme';

const { colors, type } = pirateTheme;

/** Top strip of a screen: the mode name on the left, live figures on the right. */
export function ScreenHeader({
  title,
  children,
  style,
}: {
  title: string;
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.headerWrap, style]}>
      <View style={styles.header}>
        <Text
          style={styles.title}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.82}
          accessibilityRole="header"
        >
          {title}
        </Text>
        <View style={styles.headerRight}>{children}</View>
      </View>
    </View>
  );
}

/** One figure in the HUD: an animated glyph and its number. */
export function HudStat({
  sprite,
  value,
  unit,
  color = colors.ivory,
  playing = true,
  compact = false,
  onPress,
  accessibilityLabel,
}: {
  sprite?: SpriteName;
  value: string;
  unit?: string;
  color?: string;
  playing?: boolean;
  compact?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const label = accessibilityLabel ?? `${value}${unit ? ` ${unit}` : ''}`;
  const content = (
    <>
      {sprite ? <Sprite name={sprite} width={compact ? 18 : 22} playing={playing} /> : null}
      <Text style={[styles.statValue, compact && styles.statValueCompact, { color }]}>{value}</Text>
      {unit ? <Text style={[styles.statUnit, compact && styles.statUnitCompact]}>{unit}</Text> : null}
    </>
  );

  if (onPress) {
    return (
      <Pressable
        onPressIn={playSmallButtonTap}
        onPress={onPress}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={({ pressed }) => [
          styles.stat,
          compact && styles.statCompact,
          pressed && styles.statPressed,
        ]}
      >
        {content}
      </Pressable>
    );
  }

  return (
    <View style={[styles.stat, compact && styles.statCompact]} accessible accessibilityLabel={label}>
      {content}
    </View>
  );
}

/**
 * A ledger line: label, dot leaders, value. Replaces rows of boxed stats with something a
 * ship's clerk would actually have written.
 */
export function LedgerRow({
  label,
  value,
  valueStyle,
  onDark = false,
}: {
  label: string;
  value: string;
  valueStyle?: StyleProp<TextStyle>;
  onDark?: boolean;
}) {
  const tone = onDark ? colors.ivory : colors.ink;
  return (
    <View style={styles.ledgerRow} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={[styles.ledgerLabel, { color: tone }]}>{label}</Text>
      <Text
        style={[styles.ledgerLeader, { color: tone }]}
        numberOfLines={1}
        ellipsizeMode="clip"
        importantForAccessibility="no"
      >
        {LEADER}
      </Text>
      <Text style={[styles.ledgerValue, { color: tone }, valueStyle]}>{value}</Text>
    </View>
  );
}

const LEADER = '. '.repeat(60);

const styles = StyleSheet.create({
  headerWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(163, 184, 217, 0.16)',
    backgroundColor: 'rgba(11, 26, 51, 0.55)',
  },
  header: {
    minHeight: 44,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 4,
    gap: 8,
  },
  title: {
    ...type.title,
    color: colors.ivory,
    flexShrink: 0,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  stat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(19, 39, 74, 0.85)',
    borderWidth: 1.5,
    borderColor: 'rgba(163, 184, 217, 0.24)',
  },
  statCompact: {
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  statPressed: {
    backgroundColor: colors.hullHighlight,
    transform: [{ scale: 0.97 }],
  },
  statValue: {
    ...type.value,
    fontSize: 18,
    lineHeight: 21,
  },
  statValueCompact: {
    fontSize: 16,
    lineHeight: 19,
  },
  statUnit: {
    ...type.label,
    fontSize: 11,
    lineHeight: 14,
    color: colors.slate,
    marginLeft: -1,
  },
  statUnitCompact: {
    fontSize: 10,
    lineHeight: 13,
  },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  ledgerLabel: {
    ...type.label,
    opacity: 0.7,
  },
  ledgerLeader: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
    opacity: 0.32,
  },
  ledgerValue: {
    ...type.value,
    fontSize: 18,
    lineHeight: 22,
  },
});
