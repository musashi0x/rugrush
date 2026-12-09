import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Sprite } from '../art/Sprite';
import type { SpriteName } from '../art/sprites';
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
    <View style={[styles.header, style]}>
      <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.headerRight}>{children}</View>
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
  accessibilityLabel,
}: {
  sprite?: SpriteName;
  value: string;
  unit?: string;
  color?: string;
  playing?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <View
      style={styles.stat}
      accessible
      accessibilityLabel={accessibilityLabel ?? `${value}${unit ? ` ${unit}` : ''}`}
    >
      {sprite ? <Sprite name={sprite} width={22} playing={playing} /> : null}
      <Text style={[styles.statValue, { color }]}>{value}</Text>
      {unit ? <Text style={styles.statUnit}>{unit}</Text> : null}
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
  header: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    gap: 12,
  },
  title: {
    ...type.title,
    color: colors.ivory,
    flexShrink: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  stat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  statValue: {
    ...type.value,
  },
  statUnit: {
    ...type.label,
    color: colors.slate,
    marginLeft: -1,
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
