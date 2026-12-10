import React, {
  forwardRef,
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import {
  Dimensions,
  StyleSheet,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  type SharedValue,
  cancelAnimation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import type { Direction } from '../types/api';
import { SPRITES, type SpriteSheet } from './art/sprites';

const INITIAL_SCREEN_WIDTH = Dimensions.get('window').width;
export const SWIPE_THRESHOLD = Math.min(125, Math.round(INITIAL_SCREEN_WIDTH * 0.28));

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

export interface SwipeCardHandle {
  /** Programmatically stamp and launch the card as if swiped in `direction`. */
  commitDirection: (direction: Direction) => void;
  /** Pure visual stamp slam + recoil punch for button taps (never gates or delays submission). */
  playLockSlam: (direction: Direction) => void;
  /** Sweep the card offscreen on a wind-gust arc, then invoke `onComplete`. */
  blowAway: (side: 1 | -1, onComplete: () => void) => void;
  /** Instantly reset transforms to rest with no spring-back (used after deck promotion). */
  snapToCenter: () => void;
}

export interface SwipeCardProps {
  children: React.ReactNode;
  onSwipe: (direction: Direction) => void;
  /** Fires the moment a PUMP/DUMP exit launch begins (drag release or programmatic commit). */
  onLaunch?: (direction: Direction) => void;
  /** Optional shared value (0..1) updated on the UI thread as the card pulls away or exits. */
  dragProgress?: SharedValue<number>;
  /**
   * When true, committing a swipe or tap slams the stamp and snaps the card tightly back to center
   * with a punch recoil instead of flying offscreen (used by Arcade to watch Candle 31 erupt live).
   */
  lockOnCommit?: boolean;
  disabled?: boolean;
  /** Changing this springs the card smoothly back to center (e.g. MWA cancel or next round). */
  resetKey?: number | string;
  /** Changing this snaps the card immediately to center with no spring-back (e.g. after skip promotion). */
  instantResetKey?: number | string;
  threshold?: number;
  style?: StyleProp<ViewStyle>;
}

const SNAP_SPRING = { damping: 20, stiffness: 310, mass: 0.85 };

export const SwipeCard = forwardRef<SwipeCardHandle, SwipeCardProps>(function SwipeCard(
  {
    children,
    onSwipe,
    onLaunch,
    dragProgress,
    lockOnCommit = false,
    disabled = false,
    resetKey,
    instantResetKey,
    threshold,
    style,
  },
  ref,
) {
  const reducedMotion = useReducedMotion();
  const { width: windowWidth } = useWindowDimensions();
  const [cardWidth, setCardWidth] = useState(() => Math.min(windowWidth - 36, 360));
  const activeThreshold = threshold ?? Math.min(115, Math.max(76, Math.round(cardWidth * 0.3)));
  const offscreenDistance = Math.round(Math.max(windowWidth, 390) * 1.2);
  const rotateSpan = Math.max(160, Math.min(cardWidth, 420) * 0.72);
  const stampWidth = Math.min(176, Math.max(124, Math.round(cardWidth * 0.5)));

  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const extraRotate = useSharedValue(0);
  const cardScale = useSharedValue(1);
  const cardOpacity = useSharedValue(1);
  // Programmatic stamp slam progress: +0..+1 stamps PUMP, -0..-1 stamps DUMP
  const forcedStamp = useSharedValue(0);
  // Suppresses drag stamp during spring-back recovery so returning cards never flash a verdict
  const suppressStamp = useSharedValue(false);
  const isCommitted = useSharedValue(false);
  const lastCrossedDirection = useSharedValue<'LEFT' | 'RIGHT' | 'NONE'>('NONE');

  const onCardLayout = useCallback((event: LayoutChangeEvent) => {
    const w = event.nativeEvent.layout.width;
    if (w > 0) {
      setCardWidth((prev) => (Math.abs(prev - w) > 2 ? w : prev));
    }
  }, []);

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

  const [launchedSwipe, setLaunchedSwipe] = useState<{
    direction: Direction;
    seq: number;
  } | null>(null);
  const emitLaunch = useEffectEvent((direction: Direction) => {
    onLaunch?.(direction);
  });
  useEffect(() => {
    if (launchedSwipe) emitLaunch(launchedSwipe.direction);
  }, [launchedSwipe]);
  const notifyLaunch = useCallback((direction: Direction) => {
    setLaunchedSwipe((prev) => ({ direction, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const triggerThresholdHaptic = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }, []);

  const handleCommit = useCallback((direction: Direction) => {
    setCommittedSwipe((prev) => ({ direction, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const snapToCenter = useCallback(() => {
    cancelAnimation(translateX);
    cancelAnimation(translateY);
    cancelAnimation(extraRotate);
    cancelAnimation(cardScale);
    cancelAnimation(cardOpacity);
    cancelAnimation(forcedStamp);
    isCommitted.set(false);
    suppressStamp.set(false);
    lastCrossedDirection.set('NONE');
    translateX.set(0);
    translateY.set(0);
    extraRotate.set(0);
    cardScale.set(1);
    cardOpacity.set(1);
    forcedStamp.set(0);
    if (dragProgress) {
      cancelAnimation(dragProgress);
      dragProgress.set(0);
    }
  }, [
    cardOpacity,
    cardScale,
    dragProgress,
    extraRotate,
    forcedStamp,
    isCommitted,
    lastCrossedDirection,
    suppressStamp,
    translateX,
    translateY,
  ]);

  // Synchronous snap when a promoted card replaces the top slot (zero visual flicker)
  useLayoutEffect(() => {
    if (instantResetKey === undefined) return;
    snapToCenter();
  }, [instantResetKey, snapToCenter]);

  // Reset card smoothly back to center when resetKey changes (e.g. MWA cancel or low SOL)
  useEffect(() => {
    isCommitted.set(false);
    suppressStamp.set(true);
    lastCrossedDirection.set('NONE');
    forcedStamp.set(0);
    cardOpacity.set(withTiming(1, { duration: 150 }));
    cardScale.set(withSpring(1, SNAP_SPRING));
    extraRotate.set(withSpring(0, SNAP_SPRING));
    translateX.set(
      withSpring(0, SNAP_SPRING, (finished) => {
        if (finished) suppressStamp.set(false);
      }),
    );
    translateY.set(withSpring(0, SNAP_SPRING));
    if (dragProgress) {
      dragProgress.set(withSpring(0, SNAP_SPRING));
    }
  }, [
    resetKey,
    cardOpacity,
    cardScale,
    dragProgress,
    extraRotate,
    forcedStamp,
    isCommitted,
    lastCrossedDirection,
    suppressStamp,
    translateX,
    translateY,
  ]);

  useImperativeHandle(
    ref,
    () => ({
      commitDirection: (direction: Direction) => {
        if (disabled || isCommitted.get()) return;
        isCommitted.set(true);
        suppressStamp.set(false);
        notifyLaunch(direction);
        const side: 1 | -1 = direction === 'PUMP' ? 1 : -1;
        if (reducedMotion) {
          handleCommit(direction);
          return;
        }
        if (lockOnCommit) {
          // Stamp slams hard onto the chart and locks in place with crisp recoil so Candle 31 erupts live
          forcedStamp.set(
            withSequence(
              withTiming(side, { duration: 75, easing: Easing.out(Easing.cubic) }),
              withTiming(side, { duration: 240 }),
              withTiming(0, { duration: 180, easing: Easing.out(Easing.quad) }),
            ),
          );
          cardScale.set(
            withSequence(
              withTiming(1.045, { duration: 65, easing: Easing.out(Easing.quad) }),
              withTiming(0.975, { duration: 75, easing: Easing.inOut(Easing.quad) }),
              withSpring(1, { damping: 14, stiffness: 360, mass: 0.7 }),
            ),
          );
          extraRotate.set(
            withSequence(
              withTiming(side * 3.2, { duration: 65, easing: Easing.out(Easing.quad) }),
              withSpring(0, { damping: 14, stiffness: 320, mass: 0.7 }),
            ),
          );
          translateX.set(
            withSequence(
              withTiming(side * 14, { duration: 65, easing: Easing.out(Easing.quad) }),
              withSpring(0, SNAP_SPRING),
            ),
          );
          translateY.set(withSpring(0, SNAP_SPRING));
          handleCommit(direction);
          return;
        }
        // Stamp slams onto the paper first, then the poster whips offscreen with anime punch
        forcedStamp.set(
          withTiming(side, { duration: 90, easing: Easing.out(Easing.cubic) }),
        );
        cardScale.set(
          withSequence(
            withTiming(1.03, { duration: 80, easing: Easing.out(Easing.quad) }),
            withTiming(0.92, { duration: 220, easing: Easing.in(Easing.quad) }),
          ),
        );
        extraRotate.set(
          withSequence(
            withTiming(-side * 2.5, { duration: 75 }),
            withTiming(side * 12, { duration: 220, easing: Easing.in(Easing.quad) }),
          ),
        );
        translateY.set(
          withSequence(
            withTiming(-12, { duration: 75 }),
            withTiming(-68, { duration: 220, easing: Easing.in(Easing.quad) }),
          ),
        );
        cardOpacity.set(
          withSequence(
            withTiming(1, { duration: 155 }),
            withTiming(0.25, { duration: 145, easing: Easing.in(Easing.quad) }),
          ),
        );
        if (dragProgress) {
          dragProgress.set(withTiming(1, { duration: 250, easing: Easing.out(Easing.cubic) }));
        }
        translateX.set(
          withSequence(
            withTiming(side * 18, { duration: 80 }),
            withTiming(
              side * offscreenDistance,
              { duration: 220, easing: Easing.in(Easing.cubic) },
              (finished) => {
                if (finished) {
                  runOnJS(handleCommit)(direction);
                }
              },
            ),
          ),
        );
      },

      blowAway: (side: 1 | -1, onComplete: () => void) => {
        if (reducedMotion) {
          onComplete();
          return;
        }
        cancelAnimation(translateX);
        cancelAnimation(translateY);
        cancelAnimation(extraRotate);
        cancelAnimation(cardScale);
        cancelAnimation(cardOpacity);
        cancelAnimation(forcedStamp);
        if (dragProgress) {
          cancelAnimation(dragProgress);
          dragProgress.set(0);
        }
        isCommitted.set(true);
        suppressStamp.set(true);
        forcedStamp.set(0);
        translateX.set(0);
        translateY.set(0);
        extraRotate.set(0);
        cardScale.set(1);
        cardOpacity.set(1);

        // Sea-wind unpins the poster: brief upward lift/flutter, then sweeps off in a curved arc
        const liftMs = 60;
        const flyMs = 250;
        cardScale.set(
          withSequence(
            withTiming(1.025, { duration: liftMs, easing: Easing.out(Easing.quad) }),
            withTiming(0.88, { duration: flyMs, easing: Easing.in(Easing.quad) }),
          ),
        );
        extraRotate.set(
          withSequence(
            withTiming(-side * 4.5, { duration: liftMs, easing: Easing.out(Easing.quad) }),
            withTiming(side * 20, { duration: flyMs, easing: Easing.in(Easing.cubic) }),
          ),
        );
        translateY.set(
          withSequence(
            withTiming(-20, { duration: liftMs, easing: Easing.out(Easing.quad) }),
            withTiming(-130, { duration: flyMs, easing: Easing.in(Easing.quad) }),
          ),
        );
        cardOpacity.set(
          withSequence(
            withTiming(1, { duration: liftMs + 90 }),
            withTiming(0.15, { duration: flyMs - 90, easing: Easing.in(Easing.quad) }),
          ),
        );
        if (dragProgress) {
          dragProgress.set(
            withTiming(1, { duration: liftMs + flyMs, easing: Easing.out(Easing.cubic) }),
          );
        }
        translateX.set(
          withSequence(
            withTiming(-side * 14, { duration: liftMs, easing: Easing.out(Easing.quad) }),
            withTiming(
              side * offscreenDistance * 1.08,
              { duration: flyMs, easing: Easing.in(Easing.cubic) },
              (finished) => {
                if (finished) {
                  runOnJS(onComplete)();
                }
              },
            ),
          ),
        );
      },

      snapToCenter,

      playLockSlam: (direction: Direction) => {
        isCommitted.set(true);
        suppressStamp.set(false);
        if (reducedMotion) return;
        const side: 1 | -1 = direction === 'PUMP' ? 1 : -1;
        forcedStamp.set(
          withSequence(
            withTiming(side, { duration: 75, easing: Easing.out(Easing.cubic) }),
            withTiming(side, { duration: 240 }),
            withTiming(0, { duration: 180, easing: Easing.out(Easing.quad) }),
          ),
        );
        cardScale.set(
          withSequence(
            withTiming(1.045, { duration: 65, easing: Easing.out(Easing.quad) }),
            withTiming(0.975, { duration: 75, easing: Easing.inOut(Easing.quad) }),
            withSpring(1, { damping: 14, stiffness: 360, mass: 0.7 }),
          ),
        );
        extraRotate.set(
          withSequence(
            withTiming(side * 3.2, { duration: 65, easing: Easing.out(Easing.quad) }),
            withSpring(0, { damping: 14, stiffness: 320, mass: 0.7 }),
          ),
        );
        translateX.set(
          withSequence(
            withTiming(side * 14, { duration: 65, easing: Easing.out(Easing.quad) }),
            withSpring(0, SNAP_SPRING),
          ),
        );
        translateY.set(withSpring(0, SNAP_SPRING));
      },
    }),
    [
      cardOpacity,
      cardScale,
      disabled,
      dragProgress,
      extraRotate,
      forcedStamp,
      handleCommit,
      isCommitted,
      lockOnCommit,
      notifyLaunch,
      offscreenDistance,
      reducedMotion,
      snapToCenter,
      suppressStamp,
      translateX,
      translateY,
    ],
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled)
        .activeOffsetX([-8, 8])
        .failOffsetY([-64, 64])
        .onStart(() => {
          if (isCommitted.get()) return;
          suppressStamp.set(false);
          // Tactile unpin lift the moment the thumb grabs the poster
          cardScale.set(withTiming(1.022, { duration: 110, easing: Easing.out(Easing.quad) }));
        })
        .onUpdate((event) => {
          if (isCommitted.get()) return;
          translateX.set(event.translationX);
          // Follow vertical thumb motion lightly while peeling slightly upward off the pin
          const peelLift = Math.min(22, Math.abs(event.translationX) * 0.1);
          translateY.set(event.translationY * 0.22 - peelLift);
          if (dragProgress) {
            const p = Math.min(0.85, Math.abs(event.translationX) / (activeThreshold * 1.25));
            dragProgress.set(p);
          }

          if (event.translationX >= activeThreshold && lastCrossedDirection.get() !== 'RIGHT') {
            lastCrossedDirection.set('RIGHT');
            runOnJS(triggerThresholdHaptic)();
          } else if (
            event.translationX <= -activeThreshold &&
            lastCrossedDirection.get() !== 'LEFT'
          ) {
            lastCrossedDirection.set('LEFT');
            runOnJS(triggerThresholdHaptic)();
          } else if (
            Math.abs(event.translationX) < activeThreshold * 0.72 &&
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
            event.translationX >= activeThreshold ||
            (projected >= activeThreshold * 1.12 && event.translationX > 30)
          ) {
            decision = 'PUMP';
          } else if (
            event.translationX <= -activeThreshold ||
            (projected <= -activeThreshold * 1.12 && event.translationX < -30)
          ) {
            decision = 'DUMP';
          }

          if (decision) {
            isCommitted.set(true);
            runOnJS(notifyLaunch)(decision);
            const side: 1 | -1 = decision === 'PUMP' ? 1 : -1;
            if (lockOnCommit) {
              // Lock the chart card on-stage with a punchy stamp slam instead of tossing it offscreen
              forcedStamp.set(
                withSequence(
                  withTiming(side, { duration: 60, easing: Easing.out(Easing.cubic) }),
                  withTiming(side, { duration: 240 }),
                  withTiming(0, { duration: 180, easing: Easing.out(Easing.quad) }),
                ),
              );
              cardScale.set(
                withSequence(
                  withTiming(1.04, { duration: 60, easing: Easing.out(Easing.quad) }),
                  withSpring(1, { damping: 15, stiffness: 340, mass: 0.75 }),
                ),
              );
              extraRotate.set(withSpring(0, SNAP_SPRING));
              translateX.set(withSpring(0, { damping: 18, stiffness: 340, mass: 0.8 }));
              translateY.set(withSpring(0, SNAP_SPRING));
              if (dragProgress) {
                dragProgress.set(withSpring(0, SNAP_SPRING));
              }
              runOnJS(handleCommit)(decision);
              return;
            }
            const targetX = side * offscreenDistance;
            // Fast flicks fly off snappier; slow drags carry through smoothly
            const speed = Math.abs(event.velocityX);
            const exitMs = Math.round(Math.max(150, Math.min(230, 240 - speed * 0.045)));
            if (dragProgress) {
              dragProgress.set(
                withTiming(1, { duration: exitMs, easing: Easing.out(Easing.cubic) }),
              );
            }
            cardScale.set(withTiming(0.92, { duration: exitMs, easing: Easing.in(Easing.quad) }));
            cardOpacity.set(
              withSequence(
                withTiming(1, { duration: Math.round(exitMs * 0.45) }),
                withTiming(0.25, {
                  duration: Math.round(exitMs * 0.55),
                  easing: Easing.in(Easing.quad),
                }),
              ),
            );
            extraRotate.set(
              withTiming(side * 9, { duration: exitMs, easing: Easing.out(Easing.quad) }),
            );
            translateX.set(
              withTiming(
                targetX,
                { duration: exitMs, easing: Easing.out(Easing.cubic) },
                (finished) => {
                  if (finished) {
                    runOnJS(handleCommit)(decision);
                  }
                },
              ),
            );
            translateY.set(
              withTiming(event.translationY * 0.25 - 64, {
                duration: exitMs,
                easing: Easing.out(Easing.quad),
              }),
            );
          } else {
            lastCrossedDirection.set('NONE');
            cardScale.set(withSpring(1, SNAP_SPRING));
            translateX.set(withSpring(0, SNAP_SPRING));
            translateY.set(withSpring(0, SNAP_SPRING));
            extraRotate.set(withSpring(0, SNAP_SPRING));
            if (dragProgress) {
              dragProgress.set(withSpring(0, SNAP_SPRING));
            }
          }
        })
        .onFinalize(() => {
          // Safety net: if a touch is cancelled or interrupted mid-drag before commit, never leave
          // the poster stranded halfway across the screen.
          if (isCommitted.get()) return;
          lastCrossedDirection.set('NONE');
          cardScale.set(withSpring(1, SNAP_SPRING));
          translateX.set(withSpring(0, SNAP_SPRING));
          translateY.set(withSpring(0, SNAP_SPRING));
          extraRotate.set(withSpring(0, SNAP_SPRING));
          if (dragProgress) {
            dragProgress.set(withSpring(0, SNAP_SPRING));
          }
        }),
    [
      activeThreshold,
      cardOpacity,
      cardScale,
      disabled,
      dragProgress,
      extraRotate,
      forcedStamp,
      handleCommit,
      isCommitted,
      lastCrossedDirection,
      lockOnCommit,
      notifyLaunch,
      offscreenDistance,
      suppressStamp,
      translateX,
      translateY,
      triggerThresholdHaptic,
    ],
  );

  const cardAnimatedStyle = useAnimatedStyle(() => {
    const rotateDeg =
      interpolate(
        translateX.value,
        [-rotateSpan, 0, rotateSpan],
        [-15, 0, 15],
        Extrapolation.CLAMP,
      ) + extraRotate.value;

    const peelYDeg = interpolate(
      translateX.value,
      [-rotateSpan, 0, rotateSpan],
      [9, 0, -9],
      Extrapolation.CLAMP,
    );

    return {
      opacity: cardOpacity.value,
      transform: [
        { perspective: 950 },
        { translateX: translateX.value },
        { translateY: translateY.value },
        { rotateZ: `${rotateDeg}deg` },
        { rotateY: `${peelYDeg}deg` },
        { scale: cardScale.value },
      ],
    };
  });

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View style={[cardAnimatedStyle, style]} onLayout={onCardLayout}>
        {children}
        <DragStamp
          sheet={SPRITES.stampPump}
          drag={translateX}
          forced={forcedStamp}
          suppressed={suppressStamp}
          threshold={activeThreshold}
          width={stampWidth}
          side={1}
        />
        <DragStamp
          sheet={SPRITES.stampDump}
          drag={translateX}
          forced={forcedStamp}
          suppressed={suppressStamp}
          threshold={activeThreshold}
          width={stampWidth}
          side={-1}
        />
      </Animated.View>
    </GestureDetector>
  );
});

/**
 * The verdict stamp is scrubbed by the drag itself (or driven programmatically when tapping
 * PUMP/DUMP): pulling the card toward a side plays the stamp's slam frame by frame, and
 * letting go before the threshold lifts it off again.
 */
function DragStamp({
  sheet,
  drag,
  forced,
  suppressed,
  threshold,
  width,
  side,
}: {
  sheet: SpriteSheet;
  drag: SharedValue<number>;
  forced: SharedValue<number>;
  suppressed: SharedValue<boolean>;
  threshold: number;
  width: number;
  side: 1 | -1;
}) {
  const { columns, rows, frames, frameWidth, frameHeight } = sheet;
  const height = Math.round((width * frameHeight) / frameWidth);

  const containerStyle = useAnimatedStyle(() => {
    if (suppressed.value) {
      return { opacity: 0, transform: [{ scale: 0.9 }] };
    }
    const dragPull = interpolate(drag.value * side, [16, threshold], [0, 1], Extrapolation.CLAMP);
    const forcedPull = interpolate(forced.value * side, [0, 1], [0, 1], Extrapolation.CLAMP);
    const pull = Math.max(dragPull, forcedPull);
    const opacity = interpolate(pull, [0, 0.08, 0.3], [0, 0.85, 1], Extrapolation.CLAMP);
    const scale = interpolate(pull, [0, 0.75, 1], [1.14, 0.97, 1], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ scale }],
    };
  });

  const sheetStyle = useAnimatedStyle(() => {
    const dragPull = interpolate(drag.value * side, [16, threshold], [0, 1], Extrapolation.CLAMP);
    const forcedPull = interpolate(forced.value * side, [0, 1], [0, 1], Extrapolation.CLAMP);
    const pull = suppressed.value ? 0 : Math.max(dragPull, forcedPull);
    const index = Math.round(pull * (frames - 1));
    return {
      transform: [
        { translateX: -(index % columns) * width },
        { translateY: -Math.floor(index / columns) * height },
      ],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.stamp,
        { width, height },
        side === 1 ? styles.stampPump : styles.stampDump,
        containerStyle,
      ]}
    >
      <Animated.Image
        source={sheet.source}
        fadeDuration={0}
        resizeMode="stretch"
        style={[{ width: width * columns, height: height * rows }, sheetStyle]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  stamp: {
    position: 'absolute',
    top: '15%',
    overflow: 'hidden',
  },
  // A right swipe stamps the left side of the card (the part still on screen), and vice versa
  stampPump: {
    left: 16,
  },
  stampDump: {
    right: 16,
  },
});
