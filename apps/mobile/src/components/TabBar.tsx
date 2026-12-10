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
import { barOffset, driftX, iconBob } from './art/tideLift';

const { colors, type } = pirateTheme;
const WAVE_TILE = 256;
/** One tile of drift takes this long: the near crests move faster than the far swell. */
const NEAR_DRIFT_MS = 14000;
const FAR_DRIFT_MS = 23000;
/** Extra dp each row is pushed along by the surge, at the top of the lift. */
const NEAR_SURGE = 90;
const FAR_SURGE = 40;
/** The far swell runs ahead of the near crests on the way up and down. */
const FAR_LEAD = 12;
/** Sea below the dock that is pulled into view as the bar rises, beyond its full reach. */
const DEEP_EXTRA = 160;
const PARK_MS = 380;
const ACTIVE_RAISE = 6;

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
  /** 0 at rest, 1 when the bar has risen over the whole screen (a tab change in progress). */
  lift: SharedValue<number>;
  /** Parked out of sight below the screen (the sign-in screen has no tab bar). */
  hidden?: boolean;
  /** Small status light on one tab (wallet connected). */
  badge?: { tab: T; color: string } | null;
}

/**
 * The dock is the waterline: two rows of hand-drawn sea drift along its top edge, the near
 * crests faster than the far swell, and the hull colour fills everything beneath. On a tab
 * change the whole bar, sea and icons, rises up over the screen on `lift`, dragging the deep
 * water up behind it, and settles back into the dock; the icons are flung up by the surge,
 * the tapped one highest. Each icon is a short animation that plays when its tab is chosen.
 */
export function TabBar<T extends string>({
  tabs,
  selected,
  onSelect,
  bottomInset,
  lift,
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

  // Parked below the screen while hidden, a little further than the bar is tall
  const rest = useSharedValue(hidden ? 2000 : 0);
  useEffect(() => {
    const target = hidden ? frame.height + 8 : 0;
    rest.set(
      reducedMotion || frame.height === 0 ? target : withTiming(target, { duration: PARK_MS }),
    );
  }, [frame.height, hidden, reducedMotion, rest]);

  const reach = frame.top;
  const barStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: barOffset(lift.get(), reach, rest.get()) }],
  }));
  const nearStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: driftX(nearClock.get(), WAVE_TILE, Math.max(0, lift.get()) * NEAR_SURGE),
      },
    ],
  }));
  const farStyle = useAnimatedStyle(() => {
    const l = Math.min(1, Math.max(0, lift.get()));
    return {
      transform: [
        { translateX: driftX(farClock.get(), WAVE_TILE, l * FAR_SURGE) },
        { translateY: -Math.sin(Math.PI * l) * FAR_LEAD },
      ],
    };
  });

  const tappedIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === selected),
  );
  const deepHeight = reach + DEEP_EXTRA;

  return (
    <Animated.View
      style={[hidden && styles.parked, barStyle]}
      onLayout={onLayout}
      pointerEvents={hidden ? 'none' : 'box-none'}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      accessibilityElementsHidden={hidden}
    >
      <View
        pointerEvents="none"
        style={[styles.waves, { height: stripHeight, marginBottom: -overlap }]}
      >
        <Animated.View style={[styles.row, farStyle]}>
          <Sprite name="seaSwell" width={WAVE_TILE} repeatX={tilesAcross} />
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
              lift={lift}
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
            <Bubble key={index} bubble={bubble} lift={lift} width={width} reach={reach} />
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
  lift,
  badgeColor,
  onPress,
}: {
  tab: TabSpec<T>;
  index: number;
  tappedIndex: number;
  active: boolean;
  playSeq: number;
  lift: SharedValue<number>;
  badgeColor: string | null;
  onPress: () => void;
}) {
  // Flung up by the surge and tipped away from the tab that started it; the chosen icon rides
  // a little higher, up into the waves
  const raised = active ? ACTIVE_RAISE : 0;
  const bobStyle = useAnimatedStyle(() => {
    const { y, tilt } = iconBob(lift.get(), index, tappedIndex);
    return { transform: [{ translateY: y - raised }, { rotate: `${tilt}deg` }] };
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
  lift,
  width,
  reach,
}: {
  bubble: (typeof BUBBLES)[number];
  lift: SharedValue<number>;
  width: number;
  reach: number;
}) {
  // Bubbles climb a little faster than the water carrying them
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.max(0, lift.get()) * bubble.rise }],
  }));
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
  waves: {
    overflow: 'hidden',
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
