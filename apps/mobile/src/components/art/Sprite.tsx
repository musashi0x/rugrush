import React, { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { SPRITES, type SpriteName, type SpriteSheet } from './sprites';

export interface SpriteProps {
  name: SpriteName;
  /** Displayed width of one frame in dp; the height follows the frame's aspect ratio. */
  width: number;
  /** Pause on the current frame when false. */
  playing?: boolean;
  /** Overrides the sheet's suggested frame rate. */
  fps?: number;
  /** Frame rate of the idle loop after an intro, when it should breathe slower than the intro. */
  loopFps?: number;
  /** Show exactly this frame instead of playing (scrubbing, or a rest pose). */
  frame?: number;
  /** Changing this value replays the animation from its first frame. */
  playKey?: string | number;
  /**
   * Drive the frame from the UI thread instead of playing: 0 shows the first drawing, 1 the
   * last (a growth sequence scrubbed by another animation).
   */
  scrub?: Readonly<SharedValue<number>>;
  /** Draw the frame this many times side by side (tileable strips such as a water line). */
  repeatX?: number;
  /** Called once when a non-looping sprite reaches its last frame. */
  onEnd?: () => void;
  /** Called when the sheet's bitmap has been decoded and can be drawn. */
  onLoad?: () => void;
  style?: StyleProp<ViewStyle>;
}

/** Height in dp of a sprite drawn `width` dp wide. */
export function spriteHeight(name: SpriteName, width: number): number {
  const sheet: SpriteSheet = SPRITES[name];
  return Math.round((width * sheet.frameHeight) / sheet.frameWidth);
}

/**
 * Frame-by-frame animation from a sprite sheet.
 *
 * The whole sheet is one image inside a clipping box; a UI-thread clock steps it one cell at a
 * time, so playback never re-renders React and never tweens between drawings.
 */
export function Sprite({
  name,
  width,
  playing = true,
  fps,
  loopFps,
  frame,
  playKey,
  scrub,
  repeatX = 1,
  onEnd,
  onLoad,
  style,
}: SpriteProps) {
  const sheet: SpriteSheet = SPRITES[name];
  const { columns, rows, frames, loop, loopFrom, trackX, trackY } = sheet;
  const hasTrack = Boolean(trackX || trackY);
  const rate = fps ?? (sheet.fps > 0 ? sheet.fps : 12);
  const idleRate = loopFps ?? rate;
  const height = spriteHeight(name, width);
  const reducedMotion = useReducedMotion();

  // Fractional frame position; the drawn frame is its floor.
  const clock = useSharedValue(frame ?? 0);

  const notifyEnd = useEffectEvent(() => {
    onEnd?.();
  });
  const [endSeq, setEndSeq] = useState(0);
  useEffect(() => {
    if (endSeq > 0) notifyEnd();
  }, [endSeq]);
  const handleEnd = useCallback(() => setEndSeq((n) => n + 1), []);

  useEffect(() => {
    if (scrub) return;
    if (frame !== undefined) {
      cancelAnimation(clock);
      clock.set(Math.max(0, Math.min(frames - 1, frame)));
      return;
    }
    if (reducedMotion) {
      // Rest pose: the idle loop's first frame, or a one-shot's final drawing
      cancelAnimation(clock);
      clock.set(loop ? loopFrom : frames - 1);
      if (!loop) notifyEnd();
      return;
    }
    if (!playing) {
      cancelAnimation(clock);
      return;
    }

    const span = (count: number, perSecond = rate) => ({
      duration: (count / perSecond) * 1000,
      easing: Easing.linear,
    });
    clock.set(0);
    if (!loop) {
      clock.set(
        withTiming(frames, span(frames), (finished) => {
          if (finished) runOnJS(handleEnd)();
        }),
      );
    } else if (loopFrom === 0) {
      clock.set(withRepeat(withTiming(frames, span(frames)), -1, false));
    } else {
      clock.set(
        withSequence(
          withTiming(frames, span(frames)),
          withRepeat(
            withSequence(
              withTiming(loopFrom, { duration: 0 }),
              withTiming(frames, span(frames - loopFrom, idleRate)),
            ),
            -1,
            false,
          ),
        ),
      );
    }
    return () => cancelAnimation(clock);
  }, [
    clock,
    frame,
    frames,
    handleEnd,
    idleRate,
    loop,
    loopFrom,
    playKey,
    playing,
    rate,
    reducedMotion,
    scrub,
  ]);

  const sheetStyle = useAnimatedStyle(() => {
    const index = scrub
      ? Math.round(Math.min(1, Math.max(0, scrub.get())) * (frames - 1))
      : Math.min(frames - 1, Math.max(0, Math.floor(clock.value)));
    return {
      transform: [
        { translateX: -(index % columns) * width },
        { translateY: -Math.floor(index / columns) * height },
      ],
    };
  });

  // A sheet with a track pans its whole cel, one step per frame, on the same clock
  const trackStyle = useAnimatedStyle(() => {
    if (!trackX && !trackY) return {};
    const index = Math.min(frames - 1, Math.max(0, Math.floor(clock.value)));
    return {
      transform: [
        { translateX: (trackX?.[index] ?? 0) * width },
        { translateY: (trackY?.[index] ?? 0) * height },
      ],
    };
  });

  const cell = (key: number) => (
    <View key={key} style={[styles.cell, { width, height }]}>
      <Animated.Image
        source={sheet.source}
        fadeDuration={0}
        resizeMode="stretch"
        style={[{ width: width * columns, height: height * rows }, sheetStyle]}
      />
    </View>
  );

  if (repeatX <= 1) {
    return (
      <Animated.View
        pointerEvents="none"
        style={[styles.cell, { width, height }, style, hasTrack && trackStyle]}
      >
        <Animated.Image
          source={sheet.source}
          fadeDuration={0}
          resizeMode="stretch"
          onLoad={onLoad}
          style={[{ width: width * columns, height: height * rows }, sheetStyle]}
        />
      </Animated.View>
    );
  }

  return (
    <View pointerEvents="none" style={[styles.row, { height }, style]}>
      {Array.from({ length: repeatX }, (_, i) => cell(i))}
    </View>
  );
}

const styles = StyleSheet.create({
  cell: {
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    overflow: 'hidden',
  },
});
