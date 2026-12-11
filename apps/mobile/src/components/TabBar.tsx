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
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { playSmallButtonTap } from '../services/arcadeSfx';
import { pirateTheme } from '../theme/pirateTheme';
import { Sprite, spriteHeight } from './art/Sprite';
import { type SpriteName } from './art/sprites';
import { driftX, iconBob, iconStretch, lap, surge, swash, washReach } from './art/tideLift';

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
const ACTIVE_RAISE = 4;
/**
 * The fringe of foam behind the front: where its line of foam lies against the front's, in dp
 * (their drawings put it 0.6 dp lower), how far ahead it laps at rest, and how far ahead it is
 * thrown as the water runs.
 */
const CREST_ALIGN = -0.6;
const CREST_LAP_DP = 4;
const CREST_SURGE_DP = 12;
/**
 * As the water runs, every 0-1 of the way it goes (up or back) carries the foam this many tiles
 * sideways, and the fringe behind it that many the other way, so the edge keeps changing shape.
 */
const FLOW_FRONT = 0.18;
const FLOW_CREST = 0.3;
/**
 * The light on the water: how strong it is, how far (dp) it streams back through the water for
 * every 0-1 of the way the water goes, and how slowly it slides along (once across a tile).
 */
const RIPPLE_OPACITY = 0.55;
const RIPPLE_FLOW_DP = 140;
const RIPPLE_DRIFT_MS = 21000;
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
 * a wet sheen on the new screen. All the while the water is alive: a fringe of foam behind the
 * front slides against it, thrown ahead as the water runs, and light streams through the water.
 * Each icon is a short animation that plays when its tab is chosen.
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

  // The foam's and the light's drift (whole tiles) and the edge's idle lapping (whole laps)
  const foamClock = useSharedValue(0);
  const rippleClock = useSharedValue(0);
  const lapClock = useSharedValue(0);
  useEffect(() => {
    if (reducedMotion) return;
    const loop = (ms: number) =>
      withRepeat(withTiming(1, { duration: ms, easing: Easing.linear }), -1, false);
    foamClock.set(loop(FOAM_DRIFT_MS));
    rippleClock.set(loop(RIPPLE_DRIFT_MS));
    lapClock.set(loop(LAP_MS));
    return () => {
      cancelAnimation(foamClock);
      cancelAnimation(rippleClock);
      cancelAnimation(lapClock);
    };
  }, [foamClock, rippleClock, lapClock, reducedMotion]);

  // How far the water has run all told, up and back: the foam and the light on the water are
  // carried along by it, so they only ever move on, whatever the tide does
  const flow = useSharedValue(0);
  useAnimatedReaction(
    () => swash(tide.get()).front,
    (now, before) => {
      if (before !== null) flow.set(flow.get() + Math.abs(now - before));
    },
  );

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
  // The light on the water, from just behind the foam to the bottom of the water
  const rippleHeight = spriteHeight('swashRipple', FOAM_TILE);
  const rippleTop = Math.round(foamHeight / 2);
  const rippleSpan = foamHeight + bodyHeight - rippleTop;
  const rippleRows = Math.ceil(rippleSpan / rippleHeight) + 1;
  // Tiles are moved by whole pixels: at a fraction of one, each tile's edge is blended half away
  const pixel = PixelRatio.get();
  const snap = (dp: number) => {
    'worklet';
    return Math.round(dp * pixel) / pixel;
  };
  // The water moves by whole pixels too, so the foam's last row meets the body exactly
  const sheetStyle = useAnimatedStyle(() => {
    const { front, dip } = swash(tide.get());
    const lapping = LAP_DP * lap(lapClock.get()) * (1 - front);
    return { transform: [{ translateY: snap(-front * (travel + rest.get()) + dip - lapping) }] };
  });
  const foamStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: snap(driftX(foamClock.get() + FLOW_FRONT * flow.get(), FOAM_TILE)) },
    ],
  }));
  // The fringe behind it slides the other way and laps out of step with it, thrown ahead as the
  // water runs
  const crestStyle = useAnimatedStyle(() => {
    const lead = CREST_LAP_DP * lap(lapClock.get() + 0.5) + CREST_SURGE_DP * surge(tide.get());
    return {
      transform: [
        { translateX: snap(driftX(-foamClock.get() - FLOW_CREST * flow.get(), FOAM_TILE)) },
        { translateY: CREST_ALIGN - lead },
      ],
    };
  });
  // The light streams back through the water as it runs, and slides slowly along it
  const rippleStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: snap(driftX(rippleClock.get(), FOAM_TILE)) },
      { translateY: snap(driftX((RIPPLE_FLOW_DP * flow.get()) / rippleHeight, rippleHeight)) },
    ],
  }));
  const wetStyle = useAnimatedStyle(() => ({ opacity: swash(tide.get()).wet }));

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
            <View pointerEvents="none" style={{ marginTop: foamHeight }}>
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
              </Svg>
            </View>
            <View
              pointerEvents="none"
              style={[styles.ripple, { top: rippleTop, width, height: rippleSpan }]}
            >
              <Animated.View style={[{ width: tilesAcross * FOAM_TILE }, rippleStyle]}>
                {Array.from({ length: rippleRows }, (_, row) => (
                  <Sprite key={row} name="swashRipple" width={FOAM_TILE} repeatX={tilesAcross} />
                ))}
              </Animated.View>
            </View>
            <Animated.View pointerEvents="none" style={[styles.row, crestStyle]}>
              <Sprite name="swashCrest" width={FOAM_TILE} repeatX={tilesAcross} />
            </Animated.View>
            <Animated.View pointerEvents="none" style={[styles.row, foamStyle]}>
              <Sprite name="swashFront" width={FOAM_TILE} repeatX={tilesAcross} />
            </Animated.View>
          </Animated.View>
        </>
      ) : null}
      {/* Where the foam lies at rest, above the dock */}
      <View pointerEvents="none" style={{ height: LIP }} />
      <View
        style={[styles.dock, { paddingBottom: Math.max(bottomInset - 2, 4) }]}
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
        <View style={styles.dockInner}>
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
                  void Haptics.selectionAsync().catch(() => {});
                  setPlaySeq((n) => n + 1);
                  onSelect(tab.id);
                }}
              />
            );
          })}
        </View>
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
      onPressIn={playSmallButtonTap}
      style={styles.tab}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={tab.label}
      android_ripple={{ color: 'rgba(255,255,255,0.06)', borderless: true, radius: 44 }}
    >
      <Animated.View style={[styles.iconBox, bobStyle]}>
        {active ? (
          <Sprite name={tab.sprite} width={30} playKey={playSeq} />
        ) : (
          <Sprite name={tab.sprite} width={24} frame={0} style={styles.iconIdle} />
        )}
        {badgeColor ? <View style={[styles.badge, { backgroundColor: badgeColor }]} /> : null}
      </Animated.View>
      <Text style={[styles.label, active && styles.labelActive]}>{tab.label}</Text>
      <View style={[styles.keel, active && styles.keelActive]} />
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
  ripple: {
    position: 'absolute',
    left: 0,
    overflow: 'hidden',
    opacity: RIPPLE_OPACITY,
  },
  dock: {
    paddingTop: 0,
    alignItems: 'center',
  },
  dockInner: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 540,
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
    paddingBottom: 1,
  },
  iconBox: {
    height: 30,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  iconIdle: {
    opacity: 0.52,
  },
  badge: {
    position: 'absolute',
    top: 2,
    right: -5,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.ink,
  },
  label: {
    ...type.label,
    fontSize: 10.5,
    lineHeight: 13,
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
  keel: {
    width: 20,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: 'transparent',
    marginTop: 1,
  },
  keelActive: {
    backgroundColor: colors.treasureGold,
  },
});
