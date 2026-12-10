import React, { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Sprite } from '../art/Sprite';
import { pirateTheme } from '../../theme/pirateTheme';

const { colors, type } = pirateTheme;
const LEDGE = 5;

export type ButtonTone = 'gold' | 'emerald' | 'crimson' | 'hull' | 'parchment';

const TONES: Record<ButtonTone, { face: string; text: string }> = {
  gold: { face: colors.treasureGold, text: colors.ink },
  emerald: { face: colors.seaDevilEmerald, text: colors.ink },
  crimson: { face: colors.krakenCrimson, text: colors.ink },
  hull: { face: colors.hullHighlight, text: colors.ivory },
  parchment: { face: colors.parchment, text: colors.ink },
};

export interface ChunkyButtonProps {
  label: string;
  onPress: () => void;
  tone?: ButtonTone;
  /** Smaller text under the label, e.g. a price. */
  note?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  /** Shows the ship's-wheel spinner and blocks presses. */
  busy?: boolean;
  compact?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * A key-cap button: an inked face sitting on a dark ledge. Pressing pushes the face down onto
 * the ledge, which is the only motion it needs.
 */
export function ChunkyButton({
  label,
  onPress,
  tone = 'gold',
  note,
  icon,
  disabled = false,
  busy = false,
  compact = false,
  accessibilityLabel,
  style,
}: ChunkyButtonProps) {
  const palette = TONES[tone];
  const blocked = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={blocked}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: blocked, busy }}
      style={[styles.ledgeBox, disabled && styles.dimmed, style]}
    >
      {({ pressed }) => (
        <>
          <View style={styles.ledge} />
          <View
            style={[
              styles.face,
              compact && styles.faceCompact,
              { backgroundColor: palette.face },
              pressed && styles.facePressed,
            ]}
          >
            {busy ? <Sprite name="helmSpin" width={compact ? 22 : 28} /> : icon}
            <View style={styles.labelColumn}>
              <Text
                style={[compact ? styles.labelCompact : styles.label, { color: palette.text }]}
                numberOfLines={1}
              >
                {label}
              </Text>
              {note ? (
                <Text style={[styles.note, { color: palette.text }]} numberOfLines={1}>
                  {note}
                </Text>
              ) : null}
            </View>
          </View>
        </>
      )}
    </Pressable>
  );
}

export interface RoundButtonProps {
  onPress: () => void;
  accessibilityLabel: string;
  children: React.ReactNode;
  label?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Small secondary action: an icon (and optional short label) on a quiet hull chip. */
export function GhostButton({
  onPress,
  accessibilityLabel,
  children,
  label,
  disabled = false,
  style,
}: RoundButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        styles.ghost,
        pressed && styles.ghostPressed,
        disabled && styles.dimmed,
        style,
      ]}
    >
      {children}
      {label ? <Text style={styles.ghostLabel}>{label}</Text> : null}
    </Pressable>
  );
}

export interface DuelBarProps {
  onPump: () => void;
  onDump: () => void;
  disabled?: boolean;
  /** While set, both sides are replaced by one waiting state with this text. */
  busyLabel?: string | null;
  /** Small line under each call, e.g. the stake. */
  note?: string;
}

const DUEL_HEIGHT = 66;
const DUEL_TILT = '14deg';

/**
 * The PUMP / DUMP decision as one bar cut on the diagonal: crimson falls away to the left,
 * emerald rises to the right. Lives in the thumb zone of both game modes.
 */
export function DuelBar({ onPump, onDump, disabled = false, busyLabel, note }: DuelBarProps) {
  const [width, setWidth] = useState(0);
  const [pressedSide, setPressedSide] = useState<'pump' | 'dump' | null>(null);
  const busy = Boolean(busyLabel);
  const blocked = disabled || busy;

  // A side that is released while blocked never gets its press-out: forget it on the way in
  const [wasBlocked, setWasBlocked] = useState(blocked);
  if (blocked !== wasBlocked) {
    setWasBlocked(blocked);
    if (blocked) setPressedSide(null);
  }

  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  return (
    <View style={[styles.ledgeBox, disabled && !busy && styles.dimmed]} onLayout={onLayout}>
      <View style={styles.ledge} />
      <View style={[styles.duelFace, pressedSide && styles.facePressed]}>
        {busy ? (
          <View style={styles.duelBusy}>
            <Sprite name="helmSpin" width={30} />
            <Text style={styles.duelBusyLabel} numberOfLines={1}>
              {busyLabel}
            </Text>
          </View>
        ) : (
          <>
            {width > 0 ? (
              <>
                <View
                  pointerEvents="none"
                  style={[
                    styles.duelPumpPanel,
                    { left: width / 2, width, transform: [{ rotate: DUEL_TILT }] },
                  ]}
                />
                <View
                  pointerEvents="none"
                  style={[
                    styles.duelSeam,
                    { left: width / 2 - 2.5, transform: [{ rotate: DUEL_TILT }] },
                  ]}
                />
              </>
            ) : null}
            <Pressable
              style={styles.duelSide}
              onPress={onDump}
              onPressIn={() => setPressedSide('dump')}
              onPressOut={() => setPressedSide(null)}
              disabled={blocked}
              accessibilityRole="button"
              accessibilityLabel={note ? `Dump, ${note}` : 'Dump'}
            >
              <Sprite name="dumpAnchor" width={34} playing={!blocked} />
              <View>
                <Text style={styles.duelLabel}>DUMP</Text>
                {note ? <Text style={styles.duelNote}>{note}</Text> : null}
              </View>
              {pressedSide === 'dump' ? <View style={styles.duelShade} /> : null}
            </Pressable>
            <Pressable
              style={[styles.duelSide, styles.duelSideRight]}
              onPress={onPump}
              onPressIn={() => setPressedSide('pump')}
              onPressOut={() => setPressedSide(null)}
              disabled={blocked}
              accessibilityRole="button"
              accessibilityLabel={note ? `Pump, ${note}` : 'Pump'}
            >
              <View style={styles.duelTextRight}>
                <Text style={styles.duelLabel}>PUMP</Text>
                {note ? <Text style={styles.duelNote}>{note}</Text> : null}
              </View>
              <Sprite name="pumpFlare" width={34} playing={!blocked} />
              {pressedSide === 'pump' ? <View style={styles.duelShade} /> : null}
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ledgeBox: {
    paddingBottom: LEDGE,
  },
  ledge: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: LEDGE,
    bottom: 0,
    borderRadius: 16,
    backgroundColor: colors.ink,
  },
  face: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 20,
    borderRadius: 16,
    borderWidth: 3,
    borderColor: colors.ink,
  },
  faceCompact: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 13,
  },
  facePressed: {
    transform: [{ translateY: LEDGE - 1 }],
  },
  labelColumn: {
    alignItems: 'center',
    flexShrink: 1,
  },
  label: {
    ...type.button,
  },
  labelCompact: {
    ...type.button,
    fontSize: 16,
    lineHeight: 20,
  },
  note: {
    ...type.label,
    fontSize: 12,
    lineHeight: 14,
    opacity: 0.72,
  },
  dimmed: {
    opacity: 0.45,
  },
  ghost: {
    minHeight: 44,
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: colors.hullHighlight,
    borderWidth: 2.5,
    borderColor: colors.ink,
  },
  ghostPressed: {
    backgroundColor: '#2A4B82',
  },
  ghostLabel: {
    ...type.label,
    color: colors.ivory,
  },
  duelFace: {
    height: DUEL_HEIGHT,
    flexDirection: 'row',
    borderRadius: 18,
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: colors.krakenCrimson,
    overflow: 'hidden',
  },
  duelPumpPanel: {
    position: 'absolute',
    top: -DUEL_HEIGHT,
    height: DUEL_HEIGHT * 3,
    backgroundColor: colors.seaDevilEmerald,
    transformOrigin: 'left center',
  },
  duelSeam: {
    position: 'absolute',
    top: -DUEL_HEIGHT,
    height: DUEL_HEIGHT * 3,
    width: 5,
    backgroundColor: colors.ink,
  },
  duelSide: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 18,
  },
  duelSideRight: {
    justifyContent: 'flex-end',
    paddingLeft: 0,
    paddingRight: 18,
  },
  duelTextRight: {
    alignItems: 'flex-end',
  },
  duelLabel: {
    fontFamily: pirateTheme.fonts.display,
    fontSize: 22,
    lineHeight: 26,
    color: colors.ink,
  },
  duelNote: {
    ...type.label,
    fontSize: 12,
    lineHeight: 14,
    color: colors.ink,
    opacity: 0.75,
  },
  duelShade: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(20, 17, 15, 0.14)',
  },
  duelBusy: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: colors.hullHighlight,
  },
  duelBusyLabel: {
    ...type.button,
    fontSize: 18,
    color: colors.ivory,
  },
});
