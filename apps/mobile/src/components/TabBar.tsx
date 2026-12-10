import React, { useCallback, useEffect, useState } from 'react';
import {
  PixelRatio,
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
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { pirateTheme } from '../theme/pirateTheme';
import { Sprite, spriteHeight } from './art/Sprite';
import { type SpriteName } from './art/sprites';
import { driftX, iconBob, iconStretch, lap, swash, washReach } from './art/tideLift';

const { colors, type } = pirateTheme;
/**
 * One tile of the foam along the water's edge, in dp: a whole number of pixels at every common
 * density (840 px at 2.625), so the tiles meet without a seam.
 */
const FOAM_TILE = 320;
/** How far the foam's top lies above the dock: the rest of it runs down into the dock's fade. */
const LIP = 30;
/** The foam slides slowly along the edge of the water. */
const FOAM_DRIFT_MS = 9000;
/** At rest the edge laps up this many dp and back, once every LAP_MS. */
const LAP_DP = 6;
const LAP_MS = 3400;
const PARK_MS = 380;
/** How far the dock's fill runs on below the bar, in dp. */
const DOCK_SPILL = 48;
const ACTIVE_RAISE = 6;
/** The foam's mark lies this far below the top of the foam at the water's highest. */
const LACE_DROP = 4;
/** The wet sheen the draining water leaves just above itself: how tall, in dp, and its colour. */
const WET_HEIGHT = 90;
const WET = '#8FC3EE';
/**
 * The body of the running water, from just behind the foam down to the dock: shallow and clear
 * at the front, deeper behind. Its first stop is exactly the foam drawing's last rows.
 */
const WATER = [
  { offset: 0, color: '#4FAEE3', opacity: 0.62 },
  { offset: 0.3, color: '#2E86CC', opacity: 0.72 },
  { offset: 1, color: '#163A6E', opacity: 0.88 },
] as const;
/**
 * Light on the water's surface, carried up and down with it: where it starts and how long it is
 * (0-1 of the width), and how far behind the foam it lies, in dp.
 */
const STREAKS = [
  { x: 0.08, length: 0.34, y: 40 },
  { x: 0.55, length: 0.28, y: 66 },
  { x: 0.22, length: 0.4, y: 126 },
  { x: 0.68, length: 0.22, y: 188 },
  { x: 0.04, length: 0.25, y: 262 },
  { x: 0.45, length: 0.36, y: 336 },
] as const;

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
   * The tab change tide (see `swash`): from 0 to 1 the sea runs up the screen out of the dock,
   * from 1 to 2 it drains back. 0 and 2 are both rest.
   */
  tide: SharedValue<number>;
  /** Parked out of sight below the screen (the sign-in screen has no tab bar). */
  hidden?: boolean;
  /** Small status light on one tab (wallet connected). */
  badge?: { tab: T; color: string } | null;
}

/**
 * The dock is the sea and the screen is its beach: a line of hand-drawn foam laps at the dock's
 * top edge, the shallow water behind it deepening into the hull colour under the icons. On a tab
 * change that same edge draws back, then washes straight up the screen like a wave running up a
 * beach, the icons floating up on it; it slows near the top and drains back to the dock, leaving
 * a mark of foam and a wet sheen on the new screen. Each icon is a short animation that plays
 * when its tab is chosen.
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
  // Where the bar sits on the screen, so the water knows how far it has to run
  const [frame, setFrame] = useState({ top: 0, height: 0 });
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    setFrame((prev) =>
      Math.abs(prev.top - y) < 1 && Math.abs(prev.height - height) < 1
        ? prev
        : { top: y, height },
    );
  }, []);

  const tilesAcross = Math.ceil(width / FOAM_TILE) + 1;

  // The foam's drift (whole tiles) and the edge's idle lapping (whole laps)
  const foamClock = useSharedValue(0);
  const lapClock = useSharedValue(0);
  useEffect(() => {
    if (reducedMotion) return;
    const loop = (ms: number) =>
      withRepeat(withTiming(1, { duration: ms, easing: Easing.linear }), -1, false);
    foamClock.set(loop(FOAM_DRIFT_MS));
    lapClock.set(loop(LAP_MS));
    return () => {
      cancelAnimation(foamClock);
      cancelAnimation(lapClock);
    };
  }, [foamClock, lapClock, reducedMotion]);

  // Parked below the screen while hidden, a little further than the bar is tall
  const rest = useSharedValue(hidden ? 2000 : 0);
  useEffect(() => {
    const target = hidden ? frame.height + 8 : 0;
    rest.set(
      reducedMotion || frame.height === 0 ? target : withTiming(target, { duration: PARK_MS }),
    );
  }, [frame.height, hidden, reducedMotion, rest]);

  const barStyle = useAnimatedStyle(() => ({ transform: [{ translateY: rest.get() }] }));

  // The water: its edge is the bar's top edge at rest and runs up to just short of the top of
  // the screen (from wherever the bar is parked); the body behind it always reaches back under
  // the dock
  const foamHeight = spriteHeight('swashFront', FOAM_TILE);
  const travel = washReach(frame.top);
  const bodyHeight = travel + frame.height + 48;
  const sheetStyle = useAnimatedStyle(() => {
    const { front, dip } = swash(tide.get());
    const lapping = LAP_DP * lap(lapClock.get()) * (1 - front);
    return { transform: [{ translateY: -front * (travel + rest.get()) + dip - lapping }] };
  });
  // Moved by whole pixels: at a fraction of one, each tile's edge is blended half away
  const pixel = PixelRatio.get();
  const foamStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.round(driftX(foamClock.get(), FOAM_TILE) * pixel) / pixel }],
  }));
  const wetStyle = useAnimatedStyle(() => ({ opacity: swash(tide.get()).wet }));
  // The mark the water leaves where it stopped: still, under the water until it drains off it
  const laceStyle = useAnimatedStyle(() => ({
    opacity: swash(tide.get()).lace,
    transform: [{ translateY: LACE_DROP - (travel + rest.get()) }],
  }));

  const tappedIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === selected),
  );

  return (
    <Animated.View
      style={[hidden && styles.parked, barStyle]}
      onLayout={onLayout}
      pointerEvents={hidden ? 'none' : 'box-none'}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      accessibilityElementsHidden={hidden}
    >
      {travel > 0 ? (
        <>
          {/* The foam left on the screen as the water drains */}
          <Animated.View pointerEvents="none" style={[styles.row, laceStyle]}>
            <Sprite name="swashLace" width={FOAM_TILE} repeatX={tilesAcross} />
          </Animated.View>
          {/* The water itself, behind the dock. It swallows touches, so nothing on the screen
              under it can be pressed blind */}
          <Animated.View
            style={[styles.sheet, { top: 0, height: foamHeight + bodyHeight }, sheetStyle]}
          >
            <Animated.View
              pointerEvents="none"
              style={[styles.wet, { top: -WET_HEIGHT, height: WET_HEIGHT }, wetStyle]}
            >
              <Svg width={width} height={WET_HEIGHT}>
                <Defs>
                  <LinearGradient id="tabWet" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={WET} stopOpacity={0} />
                    <Stop offset="1" stopColor={WET} stopOpacity={0.24} />
                  </LinearGradient>
                </Defs>
                <Rect x={0} y={0} width={width} height={WET_HEIGHT} fill="url(#tabWet)" />
                <Rect
                  x={0}
                  y={WET_HEIGHT * 0.72}
                  width={width}
                  height={1.5}
                  fill={colors.ivory}
                  opacity={0.16}
                />
              </Svg>
            </Animated.View>
            <View pointerEvents="none" style={{ marginTop: foamHeight - 1 }}>
              <Svg width={width} height={bodyHeight}>
                <Defs>
                  <LinearGradient id="tabWater" x1="0" y1="0" x2="0" y2="1">
                    {WATER.map((stop) => (
                      <Stop
                        key={stop.offset}
                        offset={stop.offset}
                        stopColor={stop.color}
                        stopOpacity={stop.opacity}
                      />
                    ))}
                  </LinearGradient>
                </Defs>
                <Rect x={0} y={0} width={width} height={bodyHeight} fill="url(#tabWater)" />
                {STREAKS.map((streak, index) => (
                  <Rect
                    key={index}
                    x={streak.x * width}
                    y={streak.y}
                    width={streak.length * width}
                    height={2}
                    rx={1}
                    fill={colors.ivory}
                    opacity={0.14}
                  />
                ))}
              </Svg>
            </View>
            <Animated.View pointerEvents="none" style={[styles.row, foamStyle]}>
              <Sprite name="swashFront" width={FOAM_TILE} repeatX={tilesAcross} />
            </Animated.View>
          </Animated.View>
        </>
      ) : null}
      {/* Where the foam lies at rest, above the dock */}
      <View pointerEvents="none" style={{ height: LIP }} />
      <View
        style={[styles.dock, { paddingBottom: Math.max(bottomInset, 6) }]}
        accessibilityRole="tablist"
      >
        {/* The shallow water behind the foam deepening into the hull colour under the icons */}
        <View pointerEvents="none" style={styles.dockFill}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="tabDock" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={colors.pirateHull} stopOpacity={0} />
                <Stop offset="0.45" stopColor={colors.pirateHull} stopOpacity={0.94} />
                <Stop offset="1" stopColor={colors.pirateHull} stopOpacity={1} />
              </LinearGradient>
            </Defs>
            <Rect x={0} y={0} width="100%" height="100%" fill="url(#tabDock)" />
          </Svg>
        </View>
        {/* ...and on past the bottom of the bar, so none of the water behind shows below it */}
        <View pointerEvents="none" style={styles.dockSpill} />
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
  badgeColor,
  onPress,
}: {
  tab: TabSpec<T>;
  index: number;
  tappedIndex: number;
  active: boolean;
  playSeq: number;
  tide: Readonly<SharedValue<number>>;
  badgeColor: string | null;
  onPress: () => void;
}) {
  // The icons float up on the water rushing out of the dock, the tapped one highest, the others
  // tipped away from it; the tapped one is squashed as the sea draws back and stretched as it
  // shoots out. The chosen icon rests a little higher, up into the waves
  const raised = active ? ACTIVE_RAISE : 0;
  const tapped = index === tappedIndex;
  const bobStyle = useAnimatedStyle(() => {
    const t = tide.get();
    const { y, tilt } = iconBob(swash(t).front, index, tappedIndex);
    if (!tapped) {
      return { transform: [{ translateY: y - raised }, { rotate: `${tilt}deg` }] };
    }
    const { sx, sy } = iconStretch(t);
    return { transform: [{ translateY: y - raised }, { scaleX: sx }, { scaleY: sy }] };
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
    paddingTop: 2,
  },
  dockFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  dockSpill: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -DOCK_SPILL,
    height: DOCK_SPILL,
    backgroundColor: colors.pirateHull,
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
  // The running water and the foam it leaves: behind the sea rows, under the dock at rest
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  wet: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
});
