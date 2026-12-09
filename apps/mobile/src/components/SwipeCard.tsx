import React, {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from 'react';
import {
  Dimensions,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  type SharedValue,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import type { Direction } from '../types/api';
import { SPRITES, type SpriteSheet } from './art/sprites';

const STAMP_WIDTH = 190;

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
}

export function SwipeCard({
  children,
  onSwipe,
  disabled = false,
  resetKey,
  threshold = SWIPE_THRESHOLD,
  style,
}: SwipeCardProps) {
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const isCommitted = useSharedValue(false);
  const lastCrossedDirection = useSharedValue<'LEFT' | 'RIGHT' | 'NONE'>('NONE');
  // A finished swipe is handed from the UI thread to React as state, and an effect delivers it
  // to the parent's latest `onSwipe`. The gesture therefore depends only on stable values and
  // is not rebuilt on every parent render (parents re-render several times a second while a
  // countdown runs, which would interrupt an in-flight swipe).
  const [committedSwipe, setCommittedSwipe] = useState<{
    direction: Direction;
    seq: number;
  } | null>(null);
  const emitSwipe = useEffectEvent((direction: Direction) => {
    onSwipe(direction);
  });
  useEffect(() => {
    if (committedSwipe) emitSwipe(committedSwipe.direction);
  }, [committedSwipe]);

  const triggerThresholdHaptic = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }, []);

  const handleCommit = useCallback((direction: Direction) => {
    setCommittedSwipe((prev) => ({ direction, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  // Reset card smoothly back to center when resetKey changes (e.g. MWA cancel or next card)
  useEffect(() => {
    isCommitted.set(false);
    lastCrossedDirection.set('NONE');
    translateX.set(withSpring(0, { damping: 18, stiffness: 220 }));
    translateY.set(withSpring(0, { damping: 18, stiffness: 220 }));
  }, [resetKey, isCommitted, lastCrossedDirection, translateX, translateY]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled)
        .activeOffsetX([-12, 12])
        .failOffsetY([-24, 24])
        .onUpdate((event) => {
          if (isCommitted.get()) return;
          translateX.set(event.translationX);
          translateY.set(event.translationY * 0.18);

          if (event.translationX >= threshold && lastCrossedDirection.get() !== 'RIGHT') {
            lastCrossedDirection.set('RIGHT');
            runOnJS(triggerThresholdHaptic)();
          } else if (
            event.translationX <= -threshold &&
            lastCrossedDirection.get() !== 'LEFT'
          ) {
            lastCrossedDirection.set('LEFT');
            runOnJS(triggerThresholdHaptic)();
          } else if (
            Math.abs(event.translationX) < threshold * 0.75 &&
            lastCrossedDirection.get() !== 'NONE'
          ) {
            lastCrossedDirection.set('NONE');
          }
        })
        .onEnd((event) => {
          if (isCommitted.get()) return;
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
            isCommitted.set(true);
            const targetX =
              decision === 'PUMP' ? OFFSCREEN_DISTANCE : -OFFSCREEN_DISTANCE;
            translateX.set(
              withTiming(targetX, { duration: 210 }, (finished) => {
                if (finished) {
                  runOnJS(handleCommit)(decision);
                }
              }),
            );
            translateY.set(withTiming(event.translationY * 0.25, { duration: 210 }));
          } else {
            lastCrossedDirection.set('NONE');
            translateX.set(withSpring(0, { damping: 16, stiffness: 210 }));
            translateY.set(withSpring(0, { damping: 16, stiffness: 210 }));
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

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View style={[cardAnimatedStyle, style]}>
        {children}
        <DragStamp sheet={SPRITES.stampPump} drag={translateX} threshold={threshold} side={1} />
        <DragStamp sheet={SPRITES.stampDump} drag={translateX} threshold={threshold} side={-1} />
      </Animated.View>
    </GestureDetector>
  );
}

/**
 * The verdict stamp is scrubbed by the drag itself: pulling the card toward a side plays the
 * stamp's slam frame by frame, and letting go before the threshold lifts it off again.
 */
function DragStamp({
  sheet,
  drag,
  threshold,
  side,
}: {
  sheet: SpriteSheet;
  drag: SharedValue<number>;
  threshold: number;
  side: 1 | -1;
}) {
  const { columns, rows, frames, frameWidth, frameHeight } = sheet;
  const height = Math.round((STAMP_WIDTH * frameHeight) / frameWidth);

  const sheetStyle = useAnimatedStyle(() => {
    const pull = interpolate(drag.value * side, [18, threshold], [0, 1], Extrapolation.CLAMP);
    const index = Math.round(pull * (frames - 1));
    return {
      transform: [
        { translateX: -(index % columns) * STAMP_WIDTH },
        { translateY: -Math.floor(index / columns) * height },
      ],
    };
  });

  return (
    <View
      pointerEvents="none"
      style={[
        styles.stamp,
        { width: STAMP_WIDTH, height },
        side === 1 ? styles.stampPump : styles.stampDump,
      ]}
    >
      <Animated.Image
        source={sheet.source}
        fadeDuration={0}
        resizeMode="stretch"
        style={[{ width: STAMP_WIDTH * columns, height: height * rows }, sheetStyle]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stamp: {
    position: 'absolute',
    top: 64,
    overflow: 'hidden',
  },
  // A right swipe stamps the left side of the card (the part still on screen), and vice versa
  stampPump: {
    left: 14,
  },
  stampDump: {
    right: 14,
  },
});
