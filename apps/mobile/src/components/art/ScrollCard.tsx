import React, { useEffect, useState } from 'react';
import {
  Image,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { pirateTheme } from '../../theme/pirateTheme';
import { ART_SCROLL } from './assets';

export interface ScrollCardProps {
  /** Full width of the scroll including its rollers, in dp. */
  width: number;
  children?: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
}

const UNROLL_MS = 460;

/**
 * A treasure-map scroll that unrolls when it appears: the two drawn rollers start touching and
 * the lower one travels down, uncovering the parchment sheet and whatever is written on it.
 * The sheet's ink edges line up with the edges drawn on the rollers.
 */
export function ScrollCard({ width, children, contentStyle, style }: ScrollCardProps) {
  const scale = width / ART_SCROLL.width;
  const capHeight = ART_SCROLL.height * scale;
  const sheetLeft = ART_SCROLL.sheetLeft * scale;
  const sheetWidth = (ART_SCROLL.sheetRight - ART_SCROLL.sheetLeft) * scale;
  const ink = Math.max(2, ART_SCROLL.inkWidth * scale);
  // The sheet tucks a few dp under each roller so no gap can open between them
  const tuck = Math.min(6, capHeight * 0.12);
  const rolledHeight = capHeight * 2 - tuck;

  const reducedMotion = useReducedMotion();
  const [fullHeight, setFullHeight] = useState(0);
  const height = useSharedValue(rolledHeight);

  const onSheetLayout = (event: LayoutChangeEvent) => {
    const next = Math.ceil(event.nativeEvent.layout.height);
    if (Math.abs(next - fullHeight) > 1) setFullHeight(next);
  };

  useEffect(() => {
    if (fullHeight <= 0) return;
    if (reducedMotion) {
      height.set(fullHeight);
      return;
    }
    height.set(withTiming(fullHeight, { duration: UNROLL_MS, easing: Easing.out(Easing.cubic) }));
  }, [fullHeight, height, reducedMotion]);

  const unrollStyle = useAnimatedStyle(() => ({ height: height.value }));

  return (
    <Animated.View style={[styles.clip, { width }, unrollStyle, style]}>
      {/* Laid out at its natural height; the clip above decides how much of it shows */}
      <View style={[styles.natural, { width }]} onLayout={onSheetLayout}>
        <View
          style={[
            styles.sheet,
            {
              marginLeft: sheetLeft,
              width: sheetWidth,
              marginTop: capHeight - tuck,
              marginBottom: capHeight - tuck,
              borderLeftWidth: ink,
              borderRightWidth: ink,
              paddingVertical: tuck + pirateTheme.spacing.sm,
            },
            contentStyle,
          ]}
        >
          {children}
        </View>
      </View>
      <Image
        source={ART_SCROLL.top}
        fadeDuration={0}
        resizeMode="stretch"
        style={[styles.cap, { top: 0, width, height: capHeight }]}
      />
      <Image
        source={ART_SCROLL.bottom}
        fadeDuration={0}
        resizeMode="stretch"
        style={[styles.cap, { bottom: 0, width, height: capHeight }]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: {
    overflow: 'hidden',
  },
  natural: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  sheet: {
    backgroundColor: pirateTheme.colors.parchment,
    borderColor: pirateTheme.colors.ink,
    paddingHorizontal: pirateTheme.spacing.md,
  },
  cap: {
    position: 'absolute',
    left: 0,
  },
});
