import React, { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { pirateTheme } from '../../theme/pirateTheme';
import { Sprite, spriteHeight } from './Sprite';
import { SPRITES, type SpriteSheet } from './sprites';

const RISE_MS = 230;
const FALL_MS = 260;

export interface WaveWipeProps {
  /** Changing this value plays the wipe. */
  trigger: string | number;
  /** Called while the wave covers the screen: swap the content here. */
  onCovered: () => void;
  /** Called once the wave has left the top of the screen. */
  onDone?: () => void;
}

/**
 * Screen transition: a breaking wave (frame-animated crest) rolls up over the screen, the
 * content changes underneath it, and the wave carries on off the top. Touches pass through.
 */
export function WaveWipe({ trigger, onCovered, onDone }: WaveWipeProps) {
  const { width, height } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const [active, setActive] = useState(false);
  // 0: below the screen, 1: covering it
  const progress = useSharedValue(0);

  const crest: SpriteSheet = SPRITES.waveCrest;
  const waveHeight = spriteHeight('waveCrest', width);
  // Rows below `solidFrom` are solid water in every frame of the crest animation
  const crestHeight = ((crest.meta?.solidFrom ?? crest.frameHeight) / crest.frameHeight) * waveHeight;
  // Travel far enough that the solid water, not the open crest, covers the whole screen
  const travel = height + crestHeight;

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
  const notifyDone = useEffectEvent(() => {
    onDone?.();
  });
  const [doneSeq, setDoneSeq] = useState(0);
  useEffect(() => {
    if (doneSeq > 0) notifyDone();
  }, [doneSeq]);

  const handleDone = useCallback(() => {
    setActive(false);
    setDoneSeq((n) => n + 1);
  }, []);

  const [lastTrigger, setLastTrigger] = useState(trigger);
  if (trigger !== lastTrigger) {
    setLastTrigger(trigger);
    if (reducedMotion) {
      setCoveredSeq((n) => n + 1);
    } else {
      setActive(true);
    }
  }

  useEffect(() => {
    if (!active) return;
    progress.set(0);
    progress.set(
      withTiming(1, { duration: RISE_MS, easing: Easing.out(Easing.quad) }, (finished) => {
        if (!finished) return;
        runOnJS(handleCovered)();
        progress.set(
          withTiming(2, { duration: FALL_MS, easing: Easing.in(Easing.quad) }, (done) => {
            if (done) runOnJS(handleDone)();
          }),
        );
      }),
    );
    // `lastTrigger` restarts the wipe when tabs are switched again mid-animation
  }, [active, handleCovered, handleDone, lastTrigger, progress]);

  const animatedStyle = useAnimatedStyle(() => {
    // 0 -> 1 rises from below; 1 -> 2 keeps travelling up and off the top
    const p = progress.value;
    const translateY =
      p <= 1
        ? height - p * travel
        : -crestHeight - (p - 1) * (waveHeight - crestHeight + height + 80);
    return { transform: [{ translateY }] };
  });

  // Stays mounted (parked off-screen) so the wave bitmap is already decoded when the first
  // wipe plays; mounting it on demand let the first transition run with the crest missing.
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, !active && styles.parked]}>
      <Animated.View style={[styles.wave, { width }, animatedStyle]}>
        <Sprite name="waveCrest" width={width} playing={active} />
        {/* Solid water below the drawn wave, tall enough to cover any screen */}
        <View style={[styles.water, { width, height: height + 80, marginTop: -1 }]} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wave: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  parked: {
    opacity: 0,
  },
  water: {
    backgroundColor: pirateTheme.colors.abyssalSea,
  },
});
