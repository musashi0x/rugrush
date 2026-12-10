import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { stageVeil, tidePhases } from './tideLift';

/** The big wave rises at the tab, then the whole bar surges up over the screen. */
const RISE_MS = 860;
/** Under water: the new screen mounts out of sight. */
const HOLD_MS = 110;
/** The bar falls back into the dock, then the big wave sinks back at the tab. */
const FALL_MS = 900;
// The phases carry their own easing (see tidePhases); the tide itself runs evenly
const EVEN = Easing.linear;

export interface TideTransitionProps {
  /** Changing this value plays the transition. */
  trigger: string | number;
  /** Driven here, ridden by the tab bar: 0 at rest, 1 when the bar covers the whole screen. */
  tide: SharedValue<number>;
  /** Called while the screen is under water: swap the screen here. */
  onCovered: () => void;
  /** Style of the screen's own box (e.g. the status bar inset). */
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Tab change: a big wave rises at the tapped tab, then the whole tab bar, sea and icons, surges up
 * over the screen and falls back into the dock, the big wave sinking back last. This component
 * runs that tide; the screen sinks back and fades out as the bar comes up, is swapped while it is
 * hidden, and comes back up as the sea drains away.
 */
export function TideTransition({
  trigger,
  tide,
  onCovered,
  contentStyle,
  children,
}: TideTransitionProps) {
  const reducedMotion = useReducedMotion();
  const [active, setActive] = useState(false);

  const notifyCovered = useEffectEvent(() => {
    onCovered();
  });
  const [coveredSeq, setCoveredSeq] = useState(0);
  useEffect(() => {
    if (coveredSeq > 0) notifyCovered();
  }, [coveredSeq]);

  const handleCovered = useCallback(() => {
    setCoveredSeq((n) => n + 1);
  }, []);
  const handleDone = useCallback(() => {
    setActive(false);
  }, []);

  const [lastTrigger, setLastTrigger] = useState(trigger);
  if (trigger !== lastTrigger) {
    setLastTrigger(trigger);
    if (reducedMotion) {
      // No animation: change the screen straight away
      setCoveredSeq((n) => n + 1);
    } else {
      setActive(true);
    }
  }

  useEffect(() => {
    if (!active) return;
    // Tapped again mid-tide: rise from wherever the bar is now
    const current = Math.min(1, Math.max(0, tide.get()));
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    tide.set(
      withTiming(
        1,
        { duration: Math.max(200, RISE_MS * (1 - current)), easing: EVEN },
        (finished) => {
          if (!finished) return;
          runOnJS(handleCovered)();
          tide.set(
            withDelay(
              HOLD_MS,
              withTiming(0, { duration: FALL_MS, easing: EVEN }, (done) => {
                if (done) runOnJS(handleDone)();
              }),
            ),
          );
        },
      ),
    );
    // `lastTrigger` restarts the tide when another tab is tapped mid-transition
  }, [active, handleCovered, handleDone, lastTrigger, tide]);

  const veilStyle = useAnimatedStyle(() => {
    const { opacity, scale, y } = stageVeil(tidePhases(tide.get()).lift);
    return { opacity, transform: [{ translateY: y }, { scale }] };
  });

  return (
    <View style={styles.root}>
      <Animated.View style={[styles.root, contentStyle, veilStyle]}>{children}</Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
