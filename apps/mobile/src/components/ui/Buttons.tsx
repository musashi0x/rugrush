import React, { useState } from 'react'
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native'
import * as Haptics from 'expo-haptics'
import { playButtonTap } from '../../services/arcadeSfx'
import { Sprite } from '../art/Sprite'
import { pirateTheme } from '../../theme/pirateTheme'

const { colors, type } = pirateTheme
const LEDGE = 5

function triggerLightPressHaptic() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {})
}

function triggerSelectionHaptic() {
  void Haptics.selectionAsync().catch(() => {})
}

// What a press feels and sounds like: the haptic tick plus a knock on the hull. The DUMP/PUMP
// bar keeps the haptic only, because the call itself lands with its own slam.
function pressMainButton() {
  triggerLightPressHaptic()
  playButtonTap('main')
}

function pressSmallButton() {
  triggerSelectionHaptic()
  playButtonTap('small')
}

export type ButtonTone = 'gold' | 'emerald' | 'crimson' | 'hull' | 'parchment'

const TONES: Record<ButtonTone, { face: string; text: string }> = {
  gold: { face: colors.treasureGold, text: colors.ink },
  emerald: { face: colors.seaDevilEmerald, text: colors.ink },
  crimson: { face: colors.krakenCrimson, text: colors.ink },
  hull: { face: colors.hullHighlight, text: colors.ivory },
  parchment: { face: colors.parchment, text: colors.ink },
}

export interface ChunkyButtonProps {
  /** Optional text label; omit for a clean icon-only cel-shaded button. */
  label?: string
  onPress: () => void
  tone?: ButtonTone
  /** Smaller text under the label, e.g. a price. */
  note?: string
  icon?: React.ReactNode
  disabled?: boolean
  /** Shows the ship's-wheel spinner and blocks presses. */
  busy?: boolean
  compact?: boolean
  accessibilityLabel?: string
  style?: StyleProp<ViewStyle>
  faceStyle?: StyleProp<ViewStyle>
  labelStyle?: StyleProp<TextStyle>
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
  faceStyle,
  labelStyle,
}: ChunkyButtonProps) {
  const palette = TONES[tone]
  const blocked = disabled || busy
  const iconOnly = !label && !note
  return (
    <Pressable
      onPress={onPress}
      onPressIn={blocked ? undefined : pressMainButton}
      disabled={blocked}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label ?? 'Action button'}
      accessibilityState={{ disabled: blocked, busy }}
      style={[styles.ledgeBox, compact && styles.ledgeBoxCompact, disabled && styles.dimmed, style]}
    >
      {({ pressed }) => (
        <>
          <View style={[styles.ledge, compact && styles.ledgeBtnCompact]} />
          <View
            style={[
              styles.face,
              compact && styles.faceCompact,
              iconOnly && styles.faceIconOnly,
              { backgroundColor: palette.face },
              faceStyle,
              pressed && (compact ? styles.facePressedCompact : styles.facePressed),
            ]}
          >
            <View pointerEvents="none" style={[styles.faceSheen, tone === 'hull' && styles.faceSheenDark]} />
            {busy ? <Sprite name="helmSpin" width={compact ? 22 : 28} /> : icon}
            {!iconOnly ? (
              <View style={styles.labelColumn}>
                {label ? (
                  <Text
                    style={[
                      compact ? styles.labelCompact : styles.label,
                      { color: palette.text },
                      labelStyle,
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                  >
                    {label}
                  </Text>
                ) : null}
                {note ? (
                  <Text style={[styles.note, { color: palette.text }]} numberOfLines={1}>
                    {note}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        </>
      )}
    </Pressable>
  )
}

export interface RoundButtonProps {
  onPress: () => void
  accessibilityLabel: string
  children: React.ReactNode
  label?: string
  /** Highlights the chip when a feature or perk is active. */
  active?: boolean
  /** Optional status indicator dot in the top-right corner (e.g. X-Ray readiness). */
  statusDotColor?: string
  disabled?: boolean
  style?: StyleProp<ViewStyle>
}

/** Small secondary action: an icon (and optional short label) on a quiet hull chip. */
export function GhostButton({
  onPress,
  accessibilityLabel,
  children,
  label,
  active = false,
  statusDotColor,
  disabled = false,
  style,
}: RoundButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      onPressIn={disabled ? undefined : pressSmallButton}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        styles.ghost,
        active && styles.ghostActive,
        pressed && styles.ghostPressed,
        disabled && styles.dimmed,
        style,
      ]}
    >
      {children}
      {label ? <Text style={[styles.ghostLabel, active && styles.ghostLabelActive]}>{label}</Text> : null}
      {statusDotColor ? (
        <View
          pointerEvents="none"
          style={[styles.ghostStatusDot, { backgroundColor: statusDotColor }]}
        />
      ) : null}
    </Pressable>
  )
}

export interface DuelBarProps {
  onPump: () => void
  onDump: () => void
  disabled?: boolean
  /** While set, both sides are replaced by one waiting state with this text. */
  busyLabel?: string | null
  /** Small line under each call, e.g. the stake. */
  note?: string
  /** Optional per-side override (e.g. highlighting Rug Hunter Bonus on DUMP). */
  dumpNote?: string
  pumpNote?: string
  /** Lower-profile height so the card stage above has extra vertical breathing room. */
  compact?: boolean
  /** Shows subtle directional arrows (← / →) hinting that the card above can also be swiped. */
  showSwipeHints?: boolean
}

const DUEL_HEIGHT = 66
const DUEL_COMPACT_HEIGHT = 52
const DUEL_TILT = '14deg'

/**
 * The PUMP / DUMP decision as one bar cut on the diagonal: crimson falls away to the left,
 * emerald rises to the right. Lives in the thumb zone of both game modes.
 */
export function DuelBar({
  onPump,
  onDump,
  disabled = false,
  busyLabel,
  note,
  dumpNote,
  pumpNote,
  compact = false,
  showSwipeHints = false,
}: DuelBarProps) {
  const resolvedDumpNote = dumpNote ?? note
  const resolvedPumpNote = pumpNote ?? note
  const barHeight = compact ? DUEL_COMPACT_HEIGHT : DUEL_HEIGHT
  const spriteWidth = compact ? 30 : 36
  const [width, setWidth] = useState(0)
  const [pressedSide, setPressedSide] = useState<'pump' | 'dump' | null>(null)
  const busy = Boolean(busyLabel)
  const blocked = disabled || busy

  // A side that is released while blocked never gets its press-out: forget it on the way in
  const [wasBlocked, setWasBlocked] = useState(blocked)
  if (blocked !== wasBlocked) {
    setWasBlocked(blocked)
    if (blocked) setPressedSide(null)
  }

  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)

  return (
    <View
      style={[
        styles.ledgeBox,
        compact && styles.ledgeBoxCompact,
        disabled && !busy && styles.dimmed,
      ]}
      onLayout={onLayout}
    >
      <View style={[styles.ledge, compact && styles.ledgeCompact]} />
      <View
        style={[
          styles.duelFace,
          { height: barHeight },
          compact && styles.duelFaceCompact,
          pressedSide && (compact ? styles.facePressedCompact : styles.facePressed),
        ]}
      >
        {busy ? (
          <View style={styles.duelBusy}>
            <Sprite name="helmSpin" width={compact ? 24 : 30} />
            <Text style={[styles.duelBusyLabel, compact && styles.duelBusyLabelCompact]} numberOfLines={1}>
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
                    {
                      top: -barHeight,
                      height: barHeight * 3,
                      left: width / 2,
                      width,
                      transform: [{ rotate: DUEL_TILT }],
                    },
                  ]}
                />
                <View
                  pointerEvents="none"
                  style={[
                    styles.duelSeam,
                    {
                      top: -barHeight,
                      height: barHeight * 3,
                      left: width / 2 - 2.5,
                      transform: [{ rotate: DUEL_TILT }],
                    },
                  ]}
                />
              </>
            ) : null}
            <View pointerEvents="none" style={styles.duelSheen} />
            <Pressable
              style={[styles.duelSide, compact && styles.duelSideCompact]}
              onPress={onDump}
              onPressIn={() => {
                setPressedSide('dump')
                triggerLightPressHaptic()
              }}
              onPressOut={() => setPressedSide(null)}
              disabled={blocked}
              accessibilityRole="button"
              accessibilityLabel={resolvedDumpNote ? `Dump, ${resolvedDumpNote}` : 'Dump'}
            >
              <Sprite name="dumpAnchor" width={spriteWidth} playing={!blocked} />
              <View pointerEvents="none" style={styles.duelTextCol}>
                <View style={styles.duelLabelRow}>
                  {showSwipeHints ? <Text style={styles.duelArrow}>←</Text> : null}
                  <Text
                    style={[styles.duelLabel, compact && styles.duelLabelCompact]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    DUMP
                  </Text>
                </View>
                {resolvedDumpNote ? (
                  <Text
                    style={[styles.duelNote, compact && styles.duelNoteCompact]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {resolvedDumpNote}
                  </Text>
                ) : null}
              </View>
              {pressedSide === 'dump' ? <View pointerEvents="none" style={styles.duelShade} /> : null}
            </Pressable>
            <Pressable
              style={[
                styles.duelSide,
                styles.duelSideRight,
                compact && styles.duelSideRightCompact,
              ]}
              onPress={onPump}
              onPressIn={() => {
                setPressedSide('pump')
                triggerLightPressHaptic()
              }}
              onPressOut={() => setPressedSide(null)}
              disabled={blocked}
              accessibilityRole="button"
              accessibilityLabel={resolvedPumpNote ? `Pump, ${resolvedPumpNote}` : 'Pump'}
            >
              <View pointerEvents="none" style={[styles.duelTextCol, styles.duelTextRight]}>
                <View style={styles.duelLabelRow}>
                  <Text
                    style={[styles.duelLabel, compact && styles.duelLabelCompact]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    PUMP
                  </Text>
                  {showSwipeHints ? <Text style={styles.duelArrow}>→</Text> : null}
                </View>
                {resolvedPumpNote ? (
                  <Text
                    style={[styles.duelNote, compact && styles.duelNoteCompact]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {resolvedPumpNote}
                  </Text>
                ) : null}
              </View>
              <Sprite name="pumpFlare" width={spriteWidth} playing={!blocked} />
              {pressedSide === 'pump' ? <View pointerEvents="none" style={styles.duelShade} /> : null}
            </Pressable>
          </>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  ledgeBox: {
    paddingBottom: LEDGE,
  },
  ledgeBoxCompact: {
    paddingBottom: 4,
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
  ledgeCompact: {
    top: 4,
    borderRadius: 15,
  },
  ledgeBtnCompact: {
    top: 4,
    borderRadius: 13,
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
    overflow: 'hidden',
  },
  faceSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.34)',
  },
  faceSheenDark: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  faceCompact: {
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: 13,
  },
  faceIconOnly: {
    minWidth: 56,
    paddingHorizontal: 16,
  },
  facePressed: {
    transform: [{ translateY: LEDGE - 1 }],
  },
  facePressedCompact: {
    transform: [{ translateY: 3 }],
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
  ghostActive: {
    borderColor: colors.treasureGold,
  },
  ghostPressed: {
    backgroundColor: '#2A4B82',
    transform: [{ scale: 0.97 }],
  },
  ghostLabel: {
    ...type.label,
    fontFamily: pirateTheme.fonts.hudBold,
    fontSize: 12,
    lineHeight: 14,
    letterSpacing: 0.8,
    color: colors.ivory,
  },
  ghostLabelActive: {
    color: colors.treasureGold,
  },
  ghostStatusDot: {
    position: 'absolute',
    top: -3,
    right: -2,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: colors.ink,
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
  duelFaceCompact: {
    borderRadius: 15,
    borderWidth: 2.5,
  },
  duelSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.28)',
    zIndex: 2,
  },
  duelPumpPanel: {
    position: 'absolute',
    backgroundColor: colors.seaDevilEmerald,
    transformOrigin: 'left center',
  },
  duelSeam: {
    position: 'absolute',
    width: 5,
    backgroundColor: colors.ink,
  },
  duelSide: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 14,
    paddingRight: 10,
  },
  duelSideCompact: {
    gap: 7,
    paddingLeft: 12,
    paddingRight: 8,
  },
  duelSideRight: {
    justifyContent: 'flex-end',
    paddingLeft: 10,
    paddingRight: 14,
  },
  duelSideRightCompact: {
    paddingLeft: 8,
    paddingRight: 12,
  },
  duelTextCol: {
    flexShrink: 1,
  },
  duelTextRight: {
    alignItems: 'flex-end',
  },
  duelLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  duelArrow: {
    fontFamily: pirateTheme.fonts.hudBold,
    fontSize: 18,
    lineHeight: 22,
    color: colors.ink,
    opacity: 0.65,
  },
  duelLabel: {
    fontFamily: pirateTheme.fonts.display,
    fontSize: 21,
    lineHeight: 24,
    letterSpacing: 0.6,
    color: colors.ink,
  },
  duelLabelCompact: {
    fontSize: 19,
    lineHeight: 21,
  },
  duelNote: {
    ...type.label,
    fontFamily: pirateTheme.fonts.hudBold,
    fontSize: 12.5,
    lineHeight: 14.5,
    letterSpacing: 0.9,
    color: colors.ink,
    opacity: 1,
  },
  duelNoteCompact: {
    fontSize: 11.5,
    lineHeight: 13.5,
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
  duelBusyLabelCompact: {
    fontSize: 16,
  },
})
