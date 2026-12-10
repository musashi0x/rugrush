import React, { useEffect, useMemo, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import { msUntilServerTime } from '../../services/serverClock';
import { pirateTheme } from '../../theme/pirateTheme';
import type { Direction } from '../../types/api';
import { Sprite } from '../art/Sprite';
import { SPRITES, type SpriteSheet } from '../art/sprites';
import {
  buildSparklineChartData,
  computeSafeYRange,
  formatChartPrice,
  getSparklineTrendColor,
  type PriceSample,
} from './chartData';

const { colors, type } = pirateTheme;
const SHIP = 58;
const PAD_TOP = 34;
const PAD_BOTTOM = 20;
const PAD_RIGHT = 34;
/** Room for the ship's bow at the start, so it never sails in half off the screen */
const PAD_LEFT = SHIP / 2 + 6;

export interface PriceVoyageProps {
  samples: PriceSample[];
  entryPrice?: number;
  direction?: Direction;
  /**
   * When the round opened, on the same clock as the samples. The left edge is this moment, so a
   * round picked up halfway through shows the ship halfway across. Defaults to the first sample.
   */
  startAt?: number;
  /** Length of the round; the line crosses the full width over this time. */
  windowMs?: number;
  /** Server expiry timestamp (ms); when set, the ship sails continuously across the sea in real time. */
  deadlineAt?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * The live round drawn as a voyage: the price line is the surface of the sea, a little ship
 * rides its leading edge from the left side of the screen to the right over the round duration,
 * and the entry price is a rope stretched across the water.
 */
export function PriceVoyage({
  samples,
  entryPrice,
  direction,
  startAt,
  windowMs = 5_000,
  deadlineAt,
  style,
}: PriceVoyageProps) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((prev) =>
      Math.abs(prev.width - width) > 1 || Math.abs(prev.height - height) > 1
        ? { width, height }
        : prev,
    );
  };

  const points = useMemo(() => buildSparklineChartData(samples, entryPrice), [samples, entryPrice]);
  const range = useMemo(() => computeSafeYRange(points, entryPrice), [points, entryPrice]);

  const geometry = useMemo(() => {
    const { width, height } = size;
    if (width <= 0 || height <= 0 || points.length === 0) return null;
    const plotWidth = width - PAD_LEFT - PAD_RIGHT;
    const plotHeight = height - PAD_TOP - PAD_BOTTOM;
    const t0 = startAt ?? points[0].timestamp;
    const span =
      startAt === undefined
        ? Math.max(windowMs, points[points.length - 1].timestamp - t0, 1)
        : Math.max(windowMs, 1);
    const yOf = (value: number) =>
      PAD_TOP + (1 - (value - range.min) / (range.max - range.min)) * plotHeight;
    const xy = points.map((p) => ({
      x: PAD_LEFT + Math.min(1, Math.max(0, (p.timestamp - t0) / span)) * plotWidth,
      y: yOf(p.value),
    }));

    // Calm water from the left edge to where the ship set sail, then rounded corners between
    // ticks so the surface reads as water, not a stock chart
    let line = `M 0 ${xy[0].y.toFixed(1)} L ${xy[0].x.toFixed(1)} ${xy[0].y.toFixed(1)}`;
    for (let i = 1; i < xy.length - 1; i += 1) {
      const midX = (xy[i].x + xy[i + 1].x) / 2;
      const midY = (xy[i].y + xy[i + 1].y) / 2;
      line += ` Q ${xy[i].x.toFixed(1)} ${xy[i].y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
    }
    const last = xy[xy.length - 1];
    line += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
    const area = `${line} L ${last.x.toFixed(1)} ${height} L 0 ${height} Z`;
    const entryY =
      typeof entryPrice === 'number' && Number.isFinite(entryPrice) ? yOf(entryPrice) : null;
    const gridYs = [0.22, 0.5, 0.78].map((t) => PAD_TOP + t * plotHeight);
    return { line, area, last, entryY, gridYs };
  }, [entryPrice, points, range.max, range.min, size, startAt, windowMs]);

  const latest = points.length > 0 ? points[points.length - 1].value : entryPrice;
  const stroke = getSparklineTrendColor(latest, entryPrice, direction);

  const shipSheet: SpriteSheet = SPRITES.shipRide;
  const anchorX = ((shipSheet.meta?.anchorX ?? shipSheet.frameWidth / 2) / shipSheet.frameWidth) * SHIP;
  const anchorY =
    ((shipSheet.meta?.anchorY ?? shipSheet.frameHeight * 0.72) / shipSheet.frameHeight) * SHIP;

  const reducedMotion = useReducedMotion();
  const shipX = useSharedValue(0);
  const shipY = useSharedValue(0);
  const bobY = useSharedValue(0);
  // The first position is a placement, not a voyage: the ship appears there without sailing
  const shipPlaced = useSharedValue(false);
  const lastX = geometry?.last.x;
  const lastY = geometry?.last.y;
  const plotWidth = size.width > 0 ? Math.max(0, size.width - PAD_LEFT - PAD_RIGHT) : 0;

  // Continuous real-time horizontal sprint across the sea synced to the round deadline
  useEffect(() => {
    if (deadlineAt === undefined || plotWidth <= 0) return;
    const safeWindow = Math.max(1, windowMs);
    const remaining = Math.max(0, msUntilServerTime(deadlineAt));
    const progress = Math.max(0, Math.min(1, 1 - remaining / safeWindow));
    const startX = PAD_LEFT + progress * plotWidth;
    const endX = PAD_LEFT + plotWidth;

    cancelAnimation(shipX);
    shipX.set(startX);
    if (remaining > 0) {
      shipX.set(withTiming(endX, { duration: remaining, easing: Easing.linear }));
    }
    return () => cancelAnimation(shipX);
  }, [deadlineAt, plotWidth, shipX, windowMs]);

  // Lively sea bobbing while the ship surges across the chart
  useEffect(() => {
    if (reducedMotion || plotWidth <= 0) {
      bobY.set(0);
      return;
    }
    const halfWaveMs = windowMs <= 5_000 ? 220 : 360;
    bobY.set(
      withRepeat(
        withSequence(
          withTiming(-3, { duration: halfWaveMs, easing: Easing.inOut(Easing.quad) }),
          withTiming(2.5, { duration: halfWaveMs, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        true,
      ),
    );
    return () => cancelAnimation(bobY);
  }, [bobY, plotWidth, reducedMotion, windowMs]);

  useEffect(() => {
    if (lastX === undefined || lastY === undefined) return;
    if (!shipPlaced.get()) {
      if (deadlineAt === undefined) shipX.set(lastX);
      shipY.set(lastY);
      shipPlaced.set(true);
      return;
    }
    const glideMs = windowMs <= 5_000 ? 240 : 480;
    const glide = { duration: glideMs, easing: Easing.out(Easing.quad) };
    if (deadlineAt === undefined) {
      shipX.set(withTiming(lastX, glide));
    }
    shipY.set(withTiming(lastY, glide));
  }, [deadlineAt, lastX, lastY, shipPlaced, shipX, shipY, windowMs]);

  const shipStyle = useAnimatedStyle(() => ({
    opacity: shipPlaced.value ? 1 : 0,
    transform: [
      { translateX: shipX.value - anchorX },
      { translateY: shipY.value - anchorY + bobY.value },
    ],
  }));

  return (
    <View style={[styles.box, style]} onLayout={onLayout}>
      {geometry ? (
        <>
          <Svg width={size.width} height={size.height}>
            <Defs>
              <LinearGradient id="voyageSea" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={stroke} stopOpacity={0.28} />
                <Stop offset="1" stopColor={colors.logPoseCyan} stopOpacity={0.02} />
              </LinearGradient>
            </Defs>
            {geometry.gridYs.map((gy, idx) => (
              <Line
                key={`vgrid-${idx}`}
                x1={0}
                x2={size.width}
                y1={gy}
                y2={gy}
                stroke={colors.slate}
                strokeOpacity={0.12}
                strokeWidth={1}
                strokeDasharray="2 6"
              />
            ))}
            <Path d={geometry.area} fill="url(#voyageSea)" />
            {geometry.entryY !== null ? (
              <Line
                x1={0}
                x2={size.width}
                y1={geometry.entryY}
                y2={geometry.entryY}
                stroke={colors.treasureGold}
                strokeWidth={2}
                strokeDasharray="8 6"
                strokeLinecap="round"
              />
            ) : null}
            <Path
              d={geometry.line}
              stroke={colors.ink}
              strokeWidth={7}
              strokeLinejoin="round"
              strokeLinecap="round"
              fill="none"
            />
            <Path
              d={geometry.line}
              stroke={stroke}
              strokeWidth={3.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              fill="none"
            />
            <Circle cx={geometry.last.x} cy={geometry.last.y} r={9} fill={stroke} fillOpacity={0.22} />
            <Circle
              cx={geometry.last.x}
              cy={geometry.last.y}
              r={4.5}
              fill={stroke}
              stroke={colors.ink}
              strokeWidth={2}
            />
          </Svg>
          {geometry.entryY !== null && typeof entryPrice === 'number' ? (
            <View
              pointerEvents="none"
              style={[
                styles.entryPill,
                // Sit above the rope, at the far end the ship sails towards, unless that would
                // leave the chart
                { top: geometry.entryY > 28 ? geometry.entryY - 24 : geometry.entryY + 6 },
              ]}
            >
              <Text style={styles.entryTag}>ENTRY {formatChartPrice(entryPrice)}</Text>
            </View>
          ) : null}
          <Animated.View pointerEvents="none" style={[styles.ship, shipStyle]}>
            <Sprite name="shipRide" width={SHIP} fps={windowMs <= 5_000 ? 15 : 10} />
          </Animated.View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flex: 1,
    overflow: 'hidden',
    borderRadius: 14,
    borderWidth: 2.5,
    borderColor: colors.ink,
    backgroundColor: 'rgba(14, 33, 64, 0.86)',
  },
  entryPill: {
    position: 'absolute',
    right: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(11, 26, 51, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255, 184, 0, 0.45)',
  },
  entryTag: {
    ...type.label,
    fontSize: 10.5,
    lineHeight: 14,
    letterSpacing: 0.6,
    color: colors.treasureGold,
    fontVariant: ['tabular-nums'],
  },
  ship: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
});
