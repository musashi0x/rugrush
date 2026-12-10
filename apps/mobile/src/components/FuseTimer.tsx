import React, { useEffect, useState } from 'react';
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import ropeBurnt from '../../assets/art/rope-burnt.png';
import rope from '../../assets/art/rope.png';
import { msUntilServerTime } from '../services/serverClock';
import { pirateTheme } from '../theme/pirateTheme';
import { Sprite } from './art/Sprite';
import { Tiled } from './art/Tiled';

const { colors, type } = pirateTheme;
const ROPE_HEIGHT = 12;
// rope.png is 256 x 28
const ROPE_TILE = Math.round((ROPE_HEIGHT * 256) / 28);
const SPARK = 40;
const KEG = 48;

export interface FuseTimerProps {
  /** Server timestamp (ms) at which the fuse reaches the keg. */
  deadlineAt: number;
  totalMs: number;
  /** Whole seconds left, shown beside the keg. */
  secondsLeft: number;
  /** Seconds left below which the fuse enters urgent crimson state (default 5). */
  urgentThreshold?: number;
  /** Freezes the burning spark in place (e.g. once a call is locked in). */
  paused?: boolean;
  /** Slightly tighter height/padding for compact HUD layouts. */
  compact?: boolean;
  /** Optional accent color for the non-urgent seconds readout (e.g. Fever glow). */
  accentColor?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * The round clock as a lit fuse: the spark eats a rope from left to right and reaches the
 * powder keg exactly when the round expires. The spark's position runs on the UI thread from
 * the server deadline, so it stays smooth while React only updates the seconds once a second.
 */
export function FuseTimer({
  deadlineAt,
  totalMs,
  secondsLeft,
  urgentThreshold = 5,
  paused = false,
  compact = false,
  accentColor,
  style,
}: FuseTimerProps) {
  const [trackWidth, setTrackWidth] = useState(0);
  const reducedMotion = useReducedMotion();
  // 0 = just lit, 1 = at the keg
  const burnt = useSharedValue(0);
  const secondsScale = useSharedValue(1);
  const urgent = !paused && secondsLeft > 0 && secondsLeft <= urgentThreshold;
  const expired = !paused && secondsLeft <= 0;

  useEffect(() => {
    if (paused) {
      cancelAnimation(burnt);
      return;
    }
    const remaining = Math.max(0, msUntilServerTime(deadlineAt));
    const safeTotal = totalMs > 0 ? totalMs : 1;
    burnt.set(Math.max(0, Math.min(1, 1 - remaining / safeTotal)));
    burnt.set(withTiming(1, { duration: remaining, easing: Easing.linear }));
    return () => cancelAnimation(burnt);
  }, [burnt, deadlineAt, paused, totalMs]);

  useEffect(() => {
    if (!urgent || reducedMotion) {
      secondsScale.set(1);
      return;
    }
    secondsScale.set(
      withSequence(
        withTiming(1.24, { duration: 90, easing: Easing.out(Easing.quad) }),
        withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) }),
      ),
    );
  }, [reducedMotion, secondsLeft, secondsScale, urgent]);

  const onLayout = (event: LayoutChangeEvent) => setTrackWidth(event.nativeEvent.layout.width);

  const burntStyle = useAnimatedStyle(() => ({ width: burnt.value * trackWidth }));
  const sparkStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: burnt.value * trackWidth - SPARK / 2 }],
  }));
  const secondsAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: secondsScale.value }],
  }));

  return (
    <View
      style={[styles.row, compact && styles.rowCompact, style]}
      accessible
      accessibilityRole="timer"
      accessibilityLabel={`${Math.max(0, secondsLeft)} seconds left`}
    >
      <View style={styles.track} onLayout={onLayout}>
        <Tiled
          source={rope}
          tileWidth={ROPE_TILE}
          tileHeight={ROPE_HEIGHT}
          horizontalOnly
          style={styles.rope}
        />
        <Animated.View style={[styles.burntClip, burntStyle]}>
          <Tiled
            source={ropeBurnt}
            tileWidth={ROPE_TILE}
            tileHeight={ROPE_HEIGHT}
            horizontalOnly
            style={[styles.rope, { width: trackWidth }]}
          />
        </Animated.View>
        {!expired && !paused && trackWidth > 0 ? (
          <Animated.View style={[styles.spark, sparkStyle]}>
            <Sprite name="fuseSpark" width={SPARK} fps={urgent ? 30 : totalMs <= 5000 ? 24 : 18} />
          </Animated.View>
        ) : null}
      </View>
      <View style={styles.kegBox}>
        {expired ? (
          <Sprite name="kegBoom" width={KEG * 2} style={styles.boom} />
        ) : (
          <Sprite
            name="keg"
            width={KEG}
            fps={urgent ? 20 : totalMs <= 5000 ? 14 : 10}
            playing={!paused}
          />
        )}
      </View>
      <View style={[styles.secondsBox, urgent && styles.secondsBoxUrgent]}>
        <Animated.Text
          style={[
            styles.seconds,
            compact && styles.secondsCompact,
            accentColor && !urgent ? { color: accentColor } : null,
            urgent && styles.secondsUrgent,
            secondsAnimStyle,
          ]}
        >
          {paused ? '–' : `${Math.max(0, secondsLeft)}s`}
        </Animated.Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    height: KEG,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 20,
    paddingRight: 16,
  },
  rowCompact: {
    height: 40,
    paddingLeft: 4,
    paddingRight: 2,
  },
  track: {
    flex: 1,
    height: SPARK,
    justifyContent: 'center',
    marginRight: -6,
  },
  rope: {
    width: '100%',
    height: ROPE_HEIGHT,
  },
  burntClip: {
    position: 'absolute',
    left: 0,
    height: ROPE_HEIGHT,
    overflow: 'hidden',
  },
  spark: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  kegBox: {
    width: KEG,
    height: KEG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // keg-boom is drawn at twice the keg's size with the keg centred in it
  boom: {
    position: 'absolute',
    left: -KEG / 2,
    top: -KEG / 2,
  },
  secondsBox: {
    minWidth: 50,
    alignItems: 'flex-end',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
  },
  secondsBoxUrgent: {
    backgroundColor: 'rgba(255, 51, 88, 0.16)',
    borderWidth: 1.5,
    borderColor: colors.krakenCrimson,
  },
  seconds: {
    ...type.figure,
    fontSize: 28,
    lineHeight: 32,
    textAlign: 'right',
    color: colors.treasureGold,
  },
  secondsCompact: {
    fontSize: 24,
    lineHeight: 28,
  },
  secondsUrgent: {
    color: colors.krakenCrimson,
  },
});
