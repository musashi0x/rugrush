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
import { COVER_TIDE, stageVeil, tidePhases } from './tideLift';

const { colors } = pirateTheme;

/** The sea gathers itself and the big wave rears up at the tab, the whole bar rising under it. */
const RISE_MS = 960;
/** The sea drains back into the dock, the big wave sinking as the bar lands. */
const FALL_MS = 1000;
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
 * Tab change: a big wave rears up at the tapped tab and the whole tab bar, sea and icons, rises
 * with it over the screen, then drains back into the dock. This component runs that tide in one
 * unbroken motion: the screen sinks back and fades out as the sea comes up, is swapped once it is
 * hidden while the sea is still rising, and comes back up as the sea drains away.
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

  // The screen is hidden: swap it, and only then let the sea turn over and drain. The rest of
  // the rise is carried on at the same speed, so the swap does not show as a pause; the fall is
  // queued from the same effect, after the parent's swap, so it never uncovers the old screen.
  // If another tab was tapped meanwhile, that tide carries on instead.
  const settle = useEffectEvent((generation: string | number) => {
    onCovered();
    if (reducedMotion || generation !== lastTrigger) return;
    const risen = Math.min(1, Math.max(0, tide.get()));
    tide.set(
      withSequence(
        withTiming(1, { duration: RISE_MS * (1 - risen), easing: EVEN }),
        withTiming(0, { duration: FALL_MS, easing: EVEN }, (done) => {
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
    // Tapped again mid-tide: rise from wherever the bar is now. The screen is swapped as soon
    // as it is hidden (COVER_TIDE), while the sea goes on rising at the same speed to the top
    const current = Math.min(1, Math.max(0, tide.get()));
    const cover = Math.max(current, COVER_TIDE);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    tide.set(
      withSequence(
        withTiming(cover, { duration: RISE_MS * (cover - current), easing: EVEN }, (finished) => {
          if (finished) runOnJS(handleCovered)();
        }),
        withTiming(1, { duration: RISE_MS * (1 - cover), easing: EVEN }),
      ),
    );
    // `lastTrigger` restarts the tide when another tab is tapped mid-transition
  }, [active, lastTrigger, tide]);

  const veilStyle = useAnimatedStyle(() => {
    const { opacity, scale, y } = stageVeil(tidePhases(tide.get()).lift);
    return { opacity, transform: [{ translateY: y }, { scale }] };
  });
  // The light goes as the water closes over
  const dimStyle = useAnimatedStyle(() => ({
    opacity: stageVeil(tidePhases(tide.get()).lift).dim,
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
