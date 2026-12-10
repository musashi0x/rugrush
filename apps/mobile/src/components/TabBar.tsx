import React, { useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Polygon, Rect, Stop } from 'react-native-svg';
import { pirateTheme } from '../theme/pirateTheme';
import { Sprite, spriteHeight } from './art/Sprite';
import { SPRITES, type SpriteName, type SpriteSheet } from './art/sprites';
import {
  anticipation,
  barOffset,
  driftX,
  iconBob,
  iconStretch,
  riseReach,
  surgeCrest,
  surgeFrame,
  surgeHeight,
  tidePhases,
} from './art/tideLift';

const { colors, type } = pirateTheme;
const WAVE_TILE = 256;
/** One tile of drift takes this long: the near crests move faster than the far swell. */
const NEAR_DRIFT_MS = 14000;
const FAR_DRIFT_MS = 23000;
/** Sea below the dock that is pulled into view as the bar rises, beyond its full reach. */
const DEEP_EXTRA = 160;
/** Bubbles keep climbing through the deep water while it is in view. */
const BUBBLE_LOOP_MS = 4200;
const BUBBLE_CLIMB = 140;
const PARK_MS = 380;
const ACTIVE_RAISE = 6;
/** The big wave that rises at the tapped tab: its width on screen, and how it follows a re-tap. */
const SURGE_WIDTH = 400;
const SURGE_SLIDE_MS = 260;
/** The tapped icon rides this far up the big wave's crest (plus a little lift of its own). */
const RIDE = 0.78;
const RIDE_EXTRA = 20;

/** Bubbles in the deep water: across (0-1 of the width), down (0-1 of the reach), size, rise. */
const BUBBLES = [
  { x: 0.12, y: 0.18, size: 9, rise: 90 },
  { x: 0.3, y: 0.42, size: 6, rise: 140 },
  { x: 0.52, y: 0.27, size: 12, rise: 70 },
  { x: 0.7, y: 0.55, size: 7, rise: 160 },
  { x: 0.86, y: 0.2, size: 10, rise: 110 },
  { x: 0.4, y: 0.7, size: 8, rise: 120 },
  { x: 0.78, y: 0.82, size: 6, rise: 150 },
] as const;

/** Sunlight slanting down into the deep water: where it enters (0-1 of the width), how wide. */
const RAYS = [
  { x: 0.08, top: 46, bottom: 120 },
  { x: 0.36, top: 30, bottom: 90 },
  { x: 0.58, top: 60, bottom: 150 },
  { x: 0.86, top: 26, bottom: 80 },
] as const;
const RAY_LENGTH = 520;
const RAY_SLANT = 140;

export interface TabSpec<T extends string> {
  id: T;
  label: string;
  sprite: SpriteName;
}

export interface TabBarProps<T extends string> {
  tabs: readonly TabSpec<T>[];
  selected: T;
  onSelect: (tab: T) => void;
  bottomInset: number;
  /**
   * The tab change tide, 0 at rest to 1 when the bar has risen over the screen: a big wave rears
   * up at the tapped tab and the whole bar rises under it (see `tidePhases`).
   */
  tide: SharedValue<number>;
  /** Parked out of sight below the screen (the sign-in screen has no tab bar). */
  hidden?: boolean;
  /** Small status light on one tab (wallet connected). */
  badge?: { tab: T; color: string } | null;
}

/**
 * The dock is the waterline: two rows of hand-drawn sea drift along its top edge, the near
 * crests faster than the far swell, and the hull colour fills everything beneath. On a tab
 * change a big wave rears up out of the sea right at the tapped tab, carrying its icon up on
 * its crest, and the whole bar, sea and icons, rises with it as one body of water, dragging the
 * deep water up behind it, until the wave towers at the top of the screen; then it all drains
 * back into the dock, the wave sinking as the bar lands. Each icon is a short animation that
 * plays when its tab is chosen.
 */
export function TabBar<T extends string>({
  tabs,
  selected,
  onSelect,
  bottomInset,
  tide,
  hidden = false,
  badge,
}: TabBarProps<T>) {
  const { width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  // Bumped on every selection so re-selecting after a round trip replays the icon
  const [playSeq, setPlaySeq] = useState(0);
  // Where the bar sits on the screen: rising `top` dp brings its top edge to the screen's
  const [frame, setFrame] = useState({ top: 0, height: 0 });
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    setFrame((prev) =>
      Math.abs(prev.top - y) < 1 && Math.abs(prev.height - height) < 1
        ? prev
        : { top: y, height },
    );
  }, []);

  const strip: SpriteSheet = SPRITES.seaStrip;
  const stripHeight = spriteHeight('seaStrip', WAVE_TILE);
  // Rows below `solidFrom` are plain hull colour; tuck them behind the dock itself
  const solidFrom = strip.meta?.solidFrom ?? strip.frameHeight;
  const overlap = Math.floor(stripHeight * (1 - solidFrom / strip.frameHeight));
  const tilesAcross = Math.ceil(width / WAVE_TILE) + 1;
  // The dock's top edge, from the top of the wave rows
  const waterline = stripHeight - overlap;

  const lift = useDerivedValue(() => tidePhases(tide.get()).lift);
  const surge = useDerivedValue(() => tidePhases(tide.get()).surge);

  // Drift clocks, in whole tiles
  const nearClock = useSharedValue(0);
  const farClock = useSharedValue(0);
  useEffect(() => {
    if (reducedMotion) return;
    const drift = (ms: number) =>
      withRepeat(withTiming(1, { duration: ms, easing: Easing.linear }), -1, false);
    nearClock.set(drift(NEAR_DRIFT_MS));
    farClock.set(drift(FAR_DRIFT_MS));
    return () => {
      cancelAnimation(nearClock);
      cancelAnimation(farClock);
    };
  }, [farClock, nearClock, reducedMotion]);

  const bubbleClock = useSharedValue(0);
  useEffect(() => {
    if (reducedMotion) return;
    bubbleClock.set(
      withRepeat(withTiming(1, { duration: BUBBLE_LOOP_MS, easing: Easing.linear }), -1, false),
    );
    return () => cancelAnimation(bubbleClock);
  }, [bubbleClock, reducedMotion]);

  // Parked below the screen while hidden, a little further than the bar is tall
  const rest = useSharedValue(hidden ? 2000 : 0);
  useEffect(() => {
    const target = hidden ? frame.height + 8 : 0;
    rest.set(
      reducedMotion || frame.height === 0 ? target : withTiming(target, { duration: PARK_MS }),
    );
  }, [frame.height, hidden, reducedMotion, rest]);

  // The big wave: its waterline on the dock's top edge, its crest over the tapped tab
  const surgeSheet: SpriteSheet = SPRITES.tideSurge;
  const surgeScale = SURGE_WIDTH / surgeSheet.frameWidth;
  const ride = {
    count: surgeSheet.frames,
    low: surgeSheet.meta?.crestLow ?? 0,
    high: surgeSheet.meta?.crestHigh ?? 0,
    scale: surgeScale,
  };
  // The bar rises until the wave, at its full height, towers at the top of the screen
  const reach = riseReach(frame.top, ride.high * surgeScale - waterline);
  const barStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: barOffset(lift.get(), reach, rest.get()) + anticipation(tide.get()) },
    ],
  }));
  // The rows only drift: pushed along while the big wave stands still at its tab, they would
  // slide past its foot and tear it away from the sea it rises out of
  const nearStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: driftX(nearClock.get(), WAVE_TILE) }],
  }));
  const farStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: driftX(farClock.get(), WAVE_TILE) }],
  }));

  const tappedIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === selected),
  );
  const deepHeight = reach + DEEP_EXTRA;

  const surgeTop =
    waterline - (surgeSheet.meta?.solidFrom ?? surgeSheet.frameHeight) * surgeScale;
  const surgeAnchor = (surgeSheet.meta?.anchorX ?? surgeSheet.frameWidth / 2) * surgeScale;
  // Stretching the drawing pivots on its waterline: from the middle of the sprite, this far down
  const surgeHeightDp = spriteHeight('tideSurge', SURGE_WIDTH);
  const surgePivot = (surgeSheet.meta?.solidFrom ?? surgeSheet.frameHeight) * surgeScale - surgeHeightDp / 2;
  const tabCentre = (width * (tappedIndex + 0.5)) / Math.max(1, tabs.length);
  const surgeX = useSharedValue(tabCentre);
  useEffect(() => {
    // Re-tapped while the wave is up: it runs over to the new tab instead of jumping
    surgeX.set(
      surge.get() > 0.02 ? withTiming(tabCentre, { duration: SURGE_SLIDE_MS }) : tabCentre,
    );
  }, [surge, surgeX, tabCentre]);
  const surgeStyle = useAnimatedStyle(() => {
    const s = surge.get();
    // Between two drawings, stretch the one shown to the crest the wave has really reached, so
    // the wave climbs smoothly while the drawings change underneath
    const drawn = surgeCrest(surgeFrame(s, ride.count), ride.count, ride.low, ride.high);
    const reached = surgeHeight(s, ride.count, ride.low, ride.high);
    const stretch = Math.min(1.6, Math.max(0.6, reached / Math.max(1, drawn)));
    return {
      opacity: s > 0.01 ? 1 : 0,
      transform: [
        { translateX: surgeX.get() - surgeAnchor },
        { translateY: surgePivot },
        { scaleY: stretch },
        { translateY: -surgePivot },
      ],
    };
  });

  return (
    <Animated.View
      style={[hidden && styles.parked, barStyle]}
      onLayout={onLayout}
      pointerEvents={hidden ? 'none' : 'box-none'}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      accessibilityElementsHidden={hidden}
    >
      <View pointerEvents="none" style={{ height: stripHeight, marginBottom: -overlap }}>
        <Animated.View style={[styles.row, farStyle]}>
          <Sprite name="seaSwell" width={WAVE_TILE} repeatX={tilesAcross} />
        </Animated.View>
        {/* Behind the near crests, so its foot always disappears into the sea */}
        <Animated.View style={[styles.row, { top: surgeTop }, surgeStyle]}>
          <Sprite name="tideSurge" width={SURGE_WIDTH} scrub={surge} />
        </Animated.View>
        <Animated.View style={[styles.row, nearStyle]}>
          <Sprite name="seaStrip" width={WAVE_TILE} repeatX={tilesAcross} />
        </Animated.View>
      </View>
      <View
        style={[styles.dock, { paddingBottom: Math.max(bottomInset, 6) }]}
        accessibilityRole="tablist"
      >
        {tabs.map((tab, index) => {
          const active = tab.id === selected;
          return (
            <TabButton
              key={tab.id}
              tab={tab}
              index={index}
              tappedIndex={tappedIndex}
              active={active}
              playSeq={playSeq}
              tide={tide}
              lift={lift}
              surge={surge}
              ride={ride}
              badgeColor={badge && badge.tab === tab.id ? badge.color : null}
              onPress={() => {
                if (active) return;
                setPlaySeq((n) => n + 1);
                onSelect(tab.id);
              }}
            />
          );
        })}
      </View>
      {/* The deep water the bar drags up behind it; out of sight below the screen at rest. It
          swallows touches so nothing on the hidden screen underneath can be pressed blind */}
      {reach > 0 ? (
        <View style={[styles.deep, { height: deepHeight }]}>
          <Svg width={width} height={deepHeight}>
            <Defs>
              <LinearGradient id="tabDeep" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={colors.pirateHull} />
                <Stop offset="0.55" stopColor="#0F2142" />
                <Stop offset="1" stopColor={colors.abyssalSea} />
              </LinearGradient>
              <LinearGradient id="tabRay" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={colors.ivory} stopOpacity={0.09} />
                <Stop offset="1" stopColor={colors.ivory} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect x={0} y={0} width={width} height={deepHeight} fill="url(#tabDeep)" />
            {RAYS.map((ray, index) => {
              const x = ray.x * width;
              return (
                <Polygon
                  key={index}
                  points={`${x},0 ${x + ray.top},0 ${x + RAY_SLANT + ray.bottom},${RAY_LENGTH} ${x + RAY_SLANT},${RAY_LENGTH}`}
                  fill="url(#tabRay)"
                />
              );
            })}
          </Svg>
          {BUBBLES.map((bubble, index) => (
            <Bubble
              key={index}
              bubble={bubble}
              phase={index / BUBBLES.length}
              clock={bubbleClock}
              lift={lift}
              width={width}
              reach={reach}
            />
          ))}
        </View>
      ) : null}
    </Animated.View>
  );
}

function TabButton<T extends string>({
  tab,
  index,
  tappedIndex,
  active,
  playSeq,
  tide,
  lift,
  surge,
  ride,
  badgeColor,
  onPress,
}: {
  tab: TabSpec<T>;
  index: number;
  tappedIndex: number;
  active: boolean;
  playSeq: number;
  tide: Readonly<SharedValue<number>>;
  lift: Readonly<SharedValue<number>>;
  surge: Readonly<SharedValue<number>>;
  /** The big wave's drawings: how many, their crest heights (sprite px) and the px-to-dp scale. */
  ride: { count: number; low: number; high: number; scale: number };
  badgeColor: string | null;
  onPress: () => void;
}) {
  // The tapped icon rides up on the big wave's crest; the others are flung up by the surge and
  // tipped away from it. The chosen icon rests a little higher, up into the waves
  const raised = active ? ACTIVE_RAISE : 0;
  const riding = index === tappedIndex;
  const bobStyle = useAnimatedStyle(() => {
    const { y, tilt } = iconBob(lift.get(), index, tappedIndex);
    if (!riding) {
      return { transform: [{ translateY: y - raised }, { rotate: `${tilt}deg` }] };
    }
    // Riding the crest: squashed as the sea gathers itself, stretched as it is flung up
    const s = surge.get();
    const crest = surgeHeight(s, ride.count, ride.low, ride.high);
    const up = (crest - ride.low) * ride.scale * RIDE + RIDE_EXTRA * Math.min(1, Math.max(0, s));
    const { sx, sy } = iconStretch(tide.get());
    return {
      transform: [{ translateY: y - raised - up }, { scaleX: sx }, { scaleY: sy }],
    };
  });
  return (
    <Pressable
      style={styles.tab}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={tab.label}
      android_ripple={{ color: 'rgba(255,255,255,0.06)', borderless: true, radius: 44 }}
    >
      <Animated.View style={[styles.iconBox, bobStyle]}>
        {active ? (
          <Sprite name={tab.sprite} width={38} playKey={playSeq} />
        ) : (
          <Sprite name={tab.sprite} width={30} frame={0} style={styles.iconIdle} />
        )}
        {badgeColor ? <View style={[styles.badge, { backgroundColor: badgeColor }]} /> : null}
      </Animated.View>
      <Text style={[styles.label, active && styles.labelActive]}>{tab.label}</Text>
    </Pressable>
  );
}

function Bubble({
  bubble,
  phase,
  clock,
  lift,
  width,
  reach,
}: {
  bubble: (typeof BUBBLES)[number];
  phase: number;
  clock: Readonly<SharedValue<number>>;
  lift: Readonly<SharedValue<number>>;
  width: number;
  reach: number;
}) {
  // Bubbles climb a little faster than the water carrying them, and keep climbing on their own,
  // swelling in and popping out of sight at the top of each climb
  const style = useAnimatedStyle(() => {
    const u = (clock.get() + phase) % 1;
    return {
      opacity: Math.sin(Math.PI * u),
      transform: [
        { translateY: -Math.max(0, lift.get()) * bubble.rise - u * BUBBLE_CLIMB },
        { translateX: Math.sin(u * 2 * Math.PI * 1.5 + phase * 6) * 4 },
      ],
    };
  });
  return (
    <Animated.View
      style={[
        styles.bubble,
        {
          left: bubble.x * width - bubble.size / 2,
          top: 24 + bubble.y * reach,
          width: bubble.size,
          height: bubble.size,
          borderRadius: bubble.size / 2,
        },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  // Hidden: out of the layout, so the screen above takes the whole height
  parked: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  row: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  dock: {
    flexDirection: 'row',
    backgroundColor: colors.pirateHull,
    paddingTop: 2,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 1,
    paddingBottom: 4,
  },
  iconBox: {
    height: 40,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  iconIdle: {
    opacity: 0.5,
  },
  badge: {
    position: 'absolute',
    top: 4,
    right: -6,
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.ink,
  },
  label: {
    ...type.label,
    fontSize: 12,
    lineHeight: 15,
    color: colors.slate,
  },
  labelActive: {
    color: colors.treasureGold,
  },
  // Tucked 2 dp under the dock so no sub-pixel seam opens between them
  deep: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '100%',
    marginTop: -2,
  },
  bubble: {
    position: 'absolute',
    borderWidth: 1.5,
    borderColor: 'rgba(255,249,236,0.55)',
    backgroundColor: 'rgba(255,249,236,0.08)',
  },
});
