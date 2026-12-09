import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Dimensions,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { pirateTheme } from '../theme/pirateTheme';
import type { Direction } from '../types/api';

const SCREEN_WIDTH = Dimensions.get('window').width;
export const SWIPE_THRESHOLD = Math.min(125, Math.round(SCREEN_WIDTH * 0.28));
const OFFSCREEN_DISTANCE = Math.round(SCREEN_WIDTH * 1.35);

export function resolveSwipeDirection(
  translationX: number,
  velocityX = 0,
  threshold = SWIPE_THRESHOLD,
): Direction | null {
  const projected = translationX + velocityX * 0.12;
  if (translationX >= threshold || (projected >= threshold * 1.15 && translationX > 36)) {
    return 'PUMP';
  }
  if (translationX <= -threshold || (projected <= -threshold * 1.15 && translationX < -36)) {
    return 'DUMP';
  }
  return null;
}

export interface SwipeCardProps {
  children: React.ReactNode;
  onSwipe: (direction: Direction) => void;
  disabled?: boolean;
  resetKey?: number | string;
  threshold?: number;
  style?: StyleProp<ViewStyle>;
  pumpLabel?: string;
  dumpLabel?: string;
}

export function SwipeCard({
  children,
  onSwipe,
  disabled = false,
  resetKey,
  threshold = SWIPE_THRESHOLD,
  style,
  pumpLabel = 'PUMP',
  dumpLabel = 'DUMP',
}: SwipeCardProps) {
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const isCommitted = useSharedValue(false);
  const lastCrossedDirection = useSharedValue<'LEFT' | 'RIGHT' | 'NONE'>('NONE');
  const onSwipeRef = useRef(onSwipe);
  onSwipeRef.current = onSwipe;

  const triggerThresholdHaptic = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }, []);

  const handleCommit = useCallback((direction: Direction) => {
    onSwipeRef.current(direction);
  }, []);

  // Reset card smoothly back to center when resetKey changes (e.g. MWA cancel or next card)
  useEffect(() => {
    isCommitted.value = false;
    lastCrossedDirection.value = 'NONE';
    translateX.value = withSpring(0, { damping: 18, stiffness: 220 });
    translateY.value = withSpring(0, { damping: 18, stiffness: 220 });
  }, [resetKey, isCommitted, lastCrossedDirection, translateX, translateY]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled)
        .activeOffsetX([-12, 12])
        .failOffsetY([-24, 24])
        .onUpdate((event) => {
          if (isCommitted.value) return;
          translateX.value = event.translationX;
          translateY.value = event.translationY * 0.18;

          if (event.translationX >= threshold && lastCrossedDirection.value !== 'RIGHT') {
            lastCrossedDirection.value = 'RIGHT';
            runOnJS(triggerThresholdHaptic)();
          } else if (
            event.translationX <= -threshold &&
            lastCrossedDirection.value !== 'LEFT'
          ) {
            lastCrossedDirection.value = 'LEFT';
            runOnJS(triggerThresholdHaptic)();
          } else if (
            Math.abs(event.translationX) < threshold * 0.75 &&
            lastCrossedDirection.value !== 'NONE'
          ) {
            lastCrossedDirection.value = 'NONE';
          }
        })
        .onEnd((event) => {
          if (isCommitted.value) return;
          const projected = event.translationX + event.velocityX * 0.12;
          let decision: Direction | null = null;
          if (
            event.translationX >= threshold ||
            (projected >= threshold * 1.15 && event.translationX > 36)
          ) {
            decision = 'PUMP';
          } else if (
            event.translationX <= -threshold ||
            (projected <= -threshold * 1.15 && event.translationX < -36)
          ) {
            decision = 'DUMP';
          }

          if (decision) {
            isCommitted.value = true;
            const targetX =
              decision === 'PUMP' ? OFFSCREEN_DISTANCE : -OFFSCREEN_DISTANCE;
            translateX.value = withTiming(targetX, { duration: 210 }, (finished) => {
              if (finished) {
                runOnJS(handleCommit)(decision);
              }
            });
            translateY.value = withTiming(event.translationY * 0.25, { duration: 210 });
          } else {
            lastCrossedDirection.value = 'NONE';
            translateX.value = withSpring(0, { damping: 16, stiffness: 210 });
            translateY.value = withSpring(0, { damping: 16, stiffness: 210 });
          }
        }),
    [
      disabled,
      handleCommit,
      isCommitted,
      lastCrossedDirection,
      threshold,
      translateX,
      translateY,
      triggerThresholdHaptic,
    ],
  );

  const cardAnimatedStyle = useAnimatedStyle(() => {
    const rotateDeg = interpolate(
      translateX.value,
      [-SCREEN_WIDTH * 0.65, 0, SCREEN_WIDTH * 0.65],
      [-14, 0, 14],
      Extrapolation.CLAMP,
    );

    return {
      transform: [
        { translateX: translateX.value },
        { translateY: translateY.value },
        { rotateZ: `${rotateDeg}deg` },
      ],
    };
  });

  const pumpStampStyle = useAnimatedStyle(() => {
    const opacity = interpolate(
      translateX.value,
      [20, threshold],
      [0, 1],
      Extrapolation.CLAMP,
    );
    const scale = interpolate(
      translateX.value,
      [20, threshold],
      [0.75, 1.05],
      Extrapolation.CLAMP,
    );
    return {
      opacity,
      transform: [{ rotateZ: '-12deg' }, { scale }],
    };
  });

  const dumpStampStyle = useAnimatedStyle(() => {
    const opacity = interpolate(
      translateX.value,
      [-threshold, -20],
      [1, 0],
      Extrapolation.CLAMP,
    );
    const scale = interpolate(
      translateX.value,
      [-threshold, -20],
      [1.05, 0.75],
      Extrapolation.CLAMP,
    );
    return {
      opacity,
      transform: [{ rotateZ: '12deg' }, { scale }],
    };
  });

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View style={[styles.posterCard, cardAnimatedStyle, style]}>
        {/* Decorative wanted-poster inner ink frame */}
        <View style={styles.innerFrame}>
          <View style={styles.topHeader}>
            <View style={styles.nailDot} />
            <Text style={styles.wantedHeader}>DEAD OR ALIVE • BOUNTY</Text>
            <View style={styles.nailDot} />
          </View>

          {children}

          <View style={styles.swipeHintRow}>
            <Text style={styles.dumpHint}>◀ SWIPE {dumpLabel}</Text>
            <Text style={styles.pumpHint}>SWIPE {pumpLabel} ▶</Text>
          </View>
        </View>

        {/* Comic PUMP stamp (right swipe) */}
        <Animated.View
          pointerEvents="none"
          style={[styles.stampBox, styles.pumpStampBox, pumpStampStyle]}
        >
          <Text style={[styles.stampText, styles.pumpStampText]}>{pumpLabel}</Text>
        </Animated.View>

        {/* Comic DUMP stamp (left swipe) */}
        <Animated.View
          pointerEvents="none"
          style={[styles.stampBox, styles.dumpStampBox, dumpStampStyle]}
        >
          <Text style={[styles.stampText, styles.dumpStampText]}>{dumpLabel}</Text>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  posterCard: {
    ...pirateTheme.surfaces.wantedPoster,
    padding: pirateTheme.spacing.sm,
    position: 'relative',
  },
  innerFrame: {
    borderWidth: 2,
    borderColor: pirateTheme.colors.ink,
    borderRadius: pirateTheme.radii.md,
    padding: pirateTheme.spacing.md,
    gap: pirateTheme.spacing.sm,
    backgroundColor: pirateTheme.colors.parchment,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 2,
    borderBottomColor: 'rgba(26, 20, 18, 0.25)',
    paddingBottom: 6,
  },
  nailDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: pirateTheme.colors.ink,
  },
  wantedHeader: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.5,
    color: pirateTheme.colors.ink,
  },
  swipeHintRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 2,
    borderTopColor: 'rgba(26, 20, 18, 0.2)',
    paddingTop: 8,
    marginTop: 2,
  },
  dumpHint: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.6,
    color: '#B81434',
  },
  pumpHint: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.6,
    color: '#007E58',
  },
  stampBox: {
    position: 'absolute',
    top: 24,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderWidth: 4,
    borderRadius: pirateTheme.radii.sm,
    backgroundColor: 'rgba(11, 16, 32, 0.9)',
  },
  pumpStampBox: {
    left: 18,
    borderColor: pirateTheme.colors.seaDevilEmerald,
  },
  dumpStampBox: {
    right: 18,
    borderColor: pirateTheme.colors.krakenCrimson,
  },
  stampText: {
    fontSize: 24,
    fontWeight: '900',
    letterSpacing: 2,
  },
  pumpStampText: {
    color: pirateTheme.colors.seaDevilEmerald,
  },
  dumpStampText: {
    color: pirateTheme.colors.krakenCrimson,
  },
});
