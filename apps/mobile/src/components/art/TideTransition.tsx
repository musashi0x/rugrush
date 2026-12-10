import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { pirateTheme } from '../../theme/pirateTheme';
import { COVER_TIDE, riseFrom, stageVeil, swash } from './tideLift';

const { colors } = pirateTheme;

/** The sea draws back into the dock, then runs up the screen, slowing into its highest point. */
const RISE_MS = 900;
/** The water drains back down into the dock, leaving its foam behind. */
const FALL_MS = 1150;
// The phases carry their own easing (see tidePhases); the tide itself runs evenly
const EVEN = Easing.linear;

export interface TideTransitionProps {
  /** Changing this value plays the transition. */
  trigger: string | number;
  /**
   * Driven here, drawn by the tab bar (see `swash`): 0 to 1 the sea runs up over the screen, 1 to 2
   * it drains back. 0 and 2 are both rest.
   */
  tide: SharedValue<number>;
  /** Called while the screen is under water: swap the screen here. */
  onCovered: () => void;
  /** Style of the screen's own box (e.g. the status bar inset). */
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Tab change: the sea washes straight up the screen out of the tab bar, like a wave running up a
 * beach, and drains back. This component runs that tide in one unbroken motion: the screen sinks
 * back and fades out under the water, is swapped once it is hidden while the water is still
 * running up, and comes back as the water drains away.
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

  const handleDone = useCallback(() => {
    setActive(false);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft).catch(() => {});
  }, []);

  const [covered, setCovered] = useState<{ generation: string | number } | null>(null);
  const [lastTrigger, setLastTrigger] = useState(trigger);
  if (trigger !== lastTrigger) {
    setLastTrigger(trigger);
    if (reducedMotion) {
      // No animation: change the screen straight away
      setCovered({ generation: trigger });
    } else {
      setActive(true);
    }
  }

  // The screen is hidden: swap it, and only then let the water turn and drain. The rest of the
  // run-up is carried on at the same speed, so the swap does not show as a pause; the drain is
  // queued from the same effect, after the parent's swap, so it never uncovers the old screen.
  // It ends at 2, which is rest as much as 0 is. If another tab was tapped meanwhile, that tide
  // carries on instead.
  const settle = useEffectEvent((generation: string | number) => {
    onCovered();
    if (reducedMotion || generation !== lastTrigger) return;
    const risen = Math.min(1, Math.max(0, tide.get()));
    tide.set(
      withSequence(
        withTiming(1, { duration: RISE_MS * (1 - risen), easing: EVEN }),
        withTiming(2, { duration: FALL_MS, easing: EVEN }, (done) => {
          if (done) runOnJS(handleDone)();
        }),
      ),
    );
  });
  useEffect(() => {
    if (covered) settle(covered.generation);
  }, [covered]);

  useEffect(() => {
    if (!active) return;
    const generation = lastTrigger;
    const handleCovered = () => setCovered({ generation });
    // Tapped again mid-tide: run up again from wherever the water is now (turning around if it
    // is draining). The screen is swapped as soon as it is hidden (COVER_TIDE), while the water
    // goes on running up at the same speed to the top
    const from = riseFrom(tide.get());
    const cover = Math.max(from, COVER_TIDE);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    tide.set(
      withSequence(
        withTiming(from, { duration: 0 }),
        withTiming(cover, { duration: RISE_MS * (cover - from), easing: EVEN }, (finished) => {
          if (finished) runOnJS(handleCovered)();
        }),
        withTiming(1, { duration: RISE_MS * (1 - cover), easing: EVEN }),
      ),
    );
    // `lastTrigger` restarts the tide when another tab is tapped mid-transition
  }, [active, lastTrigger, tide]);

  const veilStyle = useAnimatedStyle(() => {
    const { opacity, scale, y } = stageVeil(swash(tide.get()).front);
    return { opacity, transform: [{ translateY: y }, { scale }] };
  });
  // The light goes as the water closes over
  const dimStyle = useAnimatedStyle(() => ({
    opacity: stageVeil(swash(tide.get()).front).dim,
  }));

  return (
    <View style={styles.root}>
      <Animated.View style={[styles.root, contentStyle, veilStyle]}>{children}</Animated.View>
      <Animated.View pointerEvents="none" style={[styles.dim, dimStyle]} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  dim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.abyssalSea,
  },
});
