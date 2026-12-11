import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Line, Rect } from 'react-native-svg';
import { pirateTheme } from '../../theme/pirateTheme';
import type { ArcadeCandle, Direction } from '../../types/api';
import { formatMovePct } from '../../utils/format';
import { Sprite, spriteHeight } from '../art/Sprite';
import {
  buildCandlestickChartData,
  computeSafeCandleDomain,
  formatChartPrice,
} from './chartData';

const { colors, fonts, type } = pirateTheme;
const GUTTER = 82;
const PAD_TOP = 24;
const PAD_BOTTOM = 24;
const PAD_LEFT = 10;

/** Number of rapid ticks during the ~420ms Candle 31 live battle before final slam. */
const BATTLE_TICK_INTERVAL_MS = 78;
const BATTLE_TICKS = 5;

export interface SealedCandlesProps {
  candles: ArcadeCandle[];
  /** Changes each round so fog and live-candle animation cleanly reset. */
  roundKey?: string;
  /** Timeframe label shown in the chart telemetry strip (e.g. '1M' or '15M'). */
  timeframeLabel?: string;
  /** Revealed token badge shown in the top telemetry strip once Candle 31 slams. */
  revealedSymbol?: string | null;
  /** Set while the player's call is locking in / awaiting server verdict to start the battle early. */
  pendingCall?: Direction | null;
  /**
   * Set once the round is resolved: the fog blasts open, Candle 31 battles live for ~420ms,
   * and then slams into its real close price.
   */
  outcome?: { movePct: number } | null;
  /**
   * Set only once the run is lost and the chart's source is revealed: after Candle 31 slams, the
   * scale shows real prices in place of relative moves and the strip shows when the chart ran.
   */
  realScale?: { priceFactor: number; rangeLabel: string } | null;
  /** Forces the battle to finish immediately (e.g. when player taps to skip). */
  skipReveal?: boolean;
  /** Optional subtle atmospheric aura color during Fever / Overdrive tiers. */
  feverGlow?: string;
  /** Fires on each tick of the Candle 31 battle (drives ticker SFX & light haptics). */
  onBattleTick?: (step: number) => void;
  /** Fires once the moment Candle 31 slams into its final close price. */
  onRevealSlam?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * Thirty candles and one sealed slot with volume histogram, relative % range markers from
 * Candle 30's close, and a live-ticking Candle 31 battle reveal.
 */
export function SealedCandles({
  candles,
  roundKey,
  timeframeLabel,
  revealedSymbol = null,
  pendingCall = null,
  outcome = null,
  realScale = null,
  skipReveal = false,
  feverGlow,
  onBattleTick,
  onRevealSlam,
  style,
}: SealedCandlesProps) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const reducedMotion = useReducedMotion();

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((prev) =>
      Math.abs(prev.width - width) > 1 || Math.abs(prev.height - height) > 1
        ? { width, height }
        : prev,
    );
  };

  // Keyed by activeKey so switching rounds resets fog & reveal state automatically with zero effect setState
  const activeKey = roundKey ?? `${candles.length}:${candles[0]?.[1] ?? 0}`;
  const [fogClearedKey, setFogClearedKey] = useState<string | null>(null);
  const [slammedKey, setSlammedKey] = useState<string | null>(null);

  const fog: 'sealed' | 'lifting' | 'clear' =
    fogClearedKey === activeKey ? 'clear' : pendingCall || outcome ? 'lifting' : 'sealed';
  const revealStage: 'idle' | 'battling' | 'slammed' =
    slammedKey === activeKey ? 'slammed' : pendingCall || outcome ? 'battling' : 'idle';

  const slammedRoundRef = useRef<string | null>(null);
  const onBattleTickRef = useRef(onBattleTick);
  const onRevealSlamRef = useRef(onRevealSlam);
  useEffect(() => {
    onBattleTickRef.current = onBattleTick;
    onRevealSlamRef.current = onRevealSlam;
  }, [onBattleTick, onRevealSlam]);

  const data = useMemo(() => buildCandlestickChartData(candles), [candles]);

  const chartStats = useMemo(() => {
    if (data.length === 0) return null;
    const firstOpen = data[0].open;
    const lastClose = data[data.length - 1].close;
    let maxHigh = -Infinity;
    let minLow = Infinity;
    for (const c of data) {
      if (c.high > maxHigh) maxHigh = c.high;
      if (c.low < minLow) minLow = c.low;
    }
    const trendPct = firstOpen > 0 ? ((lastClose - firstOpen) / firstOpen) * 100 : 0;
    const swingPct = minLow > 0 ? ((maxHigh - minLow) / minLow) * 100 : 0;
    return {
      trendPct,
      trendLabel: formatMovePct(trendPct),
      isTrendUp: trendPct >= 0,
      swingLabel: `${swingPct >= 10 ? swingPct.toFixed(0) : swingPct.toFixed(1)}%`,
    };
  }, [data]);

  const geometry = useMemo(() => {
    const { width, height } = size;
    if (width <= 0 || height <= 0 || data.length === 0) return null;
    const base = computeSafeCandleDomain(data) ?? [0, 1];
    let [min, max] = base;
    const lastClose = data[data.length - 1].close;
    const nextClose = outcome ? lastClose * (1 + outcome.movePct / 100) : lastClose;
    if (outcome) {
      const pad = (max - min) * 0.09;
      min = Math.min(min, nextClose - pad);
      max = Math.max(max, nextClose + pad);
    }

    // Reserve the bottom ~16% of the plot canvas for crisp volume histogram bars
    const volumeZoneHeight = Math.max(20, Math.min(44, Math.round(height * 0.16)));
    const plotTop = PAD_TOP;
    const plotBottom = Math.max(plotTop + 40, height - PAD_BOTTOM - volumeZoneHeight * 0.55);
    const plotHeight = plotBottom - plotTop;
    const yOf = (value: number) => plotTop + (1 - (value - min) / (max - min)) * plotHeight;

    const maxVol = Math.max(...data.map((c) => c.volume ?? 0), 1);
    const slot = (width - GUTTER - PAD_LEFT) / data.length;
    const body = Math.max(3.5, slot * 0.68);
    const bars = data.map((c, i) => {
      const cx = PAD_LEFT + slot * (i + 0.5);
      const top = yOf(Math.max(c.open, c.close));
      const bottom = yOf(Math.min(c.open, c.close));
      const volHeight = Math.max(2, ((c.volume ?? 0) / maxVol) * volumeZoneHeight);
      return {
        cx,
        wickTop: yOf(c.high),
        wickBottom: yOf(c.low),
        top,
        height: Math.max(2, bottom - top),
        volHeight,
        volY: height - 4 - volHeight,
        up: c.close >= c.open,
      };
    });

    const gutterX = width - GUTTER;
    const gridLevels = [
      { y: plotTop + plotHeight * 0.12, val: max - (max - min) * 0.12 },
      { y: plotTop + plotHeight * 0.5, val: (max + min) / 2 },
      { y: plotTop + plotHeight * 0.88, val: min + (max - min) * 0.12 },
    ].map((g) => ({
      y: g.y,
      val: g.val,
      pctLabel:
        lastClose > 0 ? formatMovePct(((g.val - lastClose) / lastClose) * 100) : '',
    }));

    return {
      bars,
      body,
      gridLevels,
      gutterX,
      plotTop,
      plotBottom,
      plotHeight,
      lastCloseY: yOf(lastClose),
      lastX: PAD_LEFT + slot * (data.length - 0.5),
      sealX: width - GUTTER / 2,
      outcome: outcome
        ? {
            fromY: yOf(lastClose),
            toY: yOf(nextClose),
            up: nextClose >= lastClose,
            moveLabel: formatMovePct(outcome.movePct),
          }
        : null,
    };
  }, [data, outcome, size]);

  // UI-thread animated Candle 31 tip Y, visibility, slam flash, and move pill scale
  const anchorY = useSharedValue(0);
  const liveTipY = useSharedValue(0);
  const candleVisible = useSharedValue(0);
  const slamFlash = useSharedValue(0);
  const tagScale = useSharedValue(0);

  // Reset UI-thread shared values whenever a new round is dealt
  useEffect(() => {
    slammedRoundRef.current = null;
    cancelAnimation(liveTipY);
    cancelAnimation(candleVisible);
    cancelAnimation(slamFlash);
    cancelAnimation(tagScale);
    candleVisible.set(0);
    slamFlash.set(0);
    tagScale.set(0);
  }, [activeKey, candleVisible, liveTipY, slamFlash, tagScale]);

  // Pre-outcome live jitter while awaiting server verdict
  useEffect(() => {
    if (!geometry || !pendingCall || outcome) return;
    anchorY.set(geometry.lastCloseY);
    liveTipY.set(geometry.lastCloseY);
    candleVisible.set(1);

    if (reducedMotion) return;

    const maxSwing = Math.max(22, Math.min(54, geometry.plotHeight * 0.24));
    let step = 0;
    const tick = () => {
      const sign = step % 2 === 0 ? (pendingCall === 'PUMP' ? -1 : 1) : pendingCall === 'PUMP' ? 1 : -1;
      const mag = maxSwing * (0.45 + ((step * 37) % 55) / 100);
      const target = Math.max(
        geometry.plotTop + 4,
        Math.min(geometry.plotBottom - 4, geometry.lastCloseY + sign * mag),
      );
      liveTipY.set(withTiming(target, { duration: 68, easing: Easing.out(Easing.quad) }));
      onBattleTickRef.current?.(step);
      step += 1;
    };
    tick();
    const interval = setInterval(tick, BATTLE_TICK_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [anchorY, candleVisible, geometry, liveTipY, outcome, pendingCall, reducedMotion]);

  // Outcome battle sequence (~400ms live tug-of-war) -> final slam into outcome.toY
  useEffect(() => {
    if (!geometry || !geometry.outcome) return;
    const { fromY, toY, up } = geometry.outcome;
    anchorY.set(fromY);
    candleVisible.set(1);

    // If this round already slammed and the chart just resized, immediately re-sync coordinates
    if (slammedRoundRef.current === activeKey) {
      liveTipY.set(toY);
      tagScale.set(1);
      return;
    }

    const finalizeSlam = () => {
      if (slammedRoundRef.current === activeKey) {
        liveTipY.set(toY);
        tagScale.set(1);
        return;
      }
      slammedRoundRef.current = activeKey;
      setSlammedKey(activeKey);
      if (reducedMotion) {
        liveTipY.set(toY);
        tagScale.set(1);
      } else {
        liveTipY.set(withSpring(toY, { damping: 10, stiffness: 430, mass: 0.65 }));
        slamFlash.set(
          withSequence(
            withTiming(0.85, { duration: 45, easing: Easing.out(Easing.quad) }),
            withTiming(0, { duration: 240, easing: Easing.out(Easing.cubic) }),
          ),
        );
        tagScale.set(
          withSequence(
            withTiming(1.18, { duration: 110, easing: Easing.out(Easing.quad) }),
            withSpring(1, { damping: 13, stiffness: 320 }),
          ),
        );
      }
      onRevealSlamRef.current?.();
    };

    if (reducedMotion || skipReveal) {
      const immediate = setTimeout(finalizeSlam, 0);
      return () => clearTimeout(immediate);
    }

    const moveSpan = Math.max(26, Math.abs(toY - fromY));
    const maxSwing = Math.max(28, Math.min(72, Math.max(moveSpan * 0.9, geometry.plotHeight * 0.28)));
    const finalSign = up ? -1 : 1;
    const offsets = [
      finalSign * maxSwing * 0.55,
      -finalSign * maxSwing * 0.65,
      finalSign * maxSwing * 0.85,
      -finalSign * maxSwing * 0.45,
      finalSign * maxSwing * 0.35,
    ];

    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let i = 0; i < BATTLE_TICKS; i++) {
      timers.push(
        setTimeout(() => {
          const target = Math.max(
            geometry.plotTop + 4,
            Math.min(geometry.plotBottom - 4, fromY + offsets[i]),
          );
          liveTipY.set(
            withTiming(target, {
              duration: BATTLE_TICK_INTERVAL_MS - 12,
              easing: Easing.out(Easing.quad),
            }),
          );
          onBattleTickRef.current?.(i);
        }, i * BATTLE_TICK_INTERVAL_MS),
      );
    }
    timers.push(setTimeout(finalizeSlam, BATTLE_TICKS * BATTLE_TICK_INTERVAL_MS));

    return () => {
      for (const t of timers) clearTimeout(t);
    };
  }, [
    activeKey,
    anchorY,
    candleVisible,
    geometry,
    liveTipY,
    reducedMotion,
    skipReveal,
    slamFlash,
    tagScale,
  ]);

  const liveBodyStyle = useAnimatedStyle(() => {
    const isUp = liveTipY.value <= anchorY.value;
    const top = Math.min(anchorY.value, liveTipY.value);
    const height = Math.max(5, Math.abs(liveTipY.value - anchorY.value));
    return {
      opacity: candleVisible.value,
      top,
      height,
      backgroundColor: isUp ? colors.seaDevilEmerald : colors.krakenCrimson,
    };
  });

  const liveGlowStyle = useAnimatedStyle(() => {
    const isUp = liveTipY.value <= anchorY.value;
    const top = Math.min(anchorY.value, liveTipY.value) - 6;
    const height = Math.max(5, Math.abs(liveTipY.value - anchorY.value)) + 12;
    return {
      opacity: candleVisible.value * 0.32,
      top,
      height,
      backgroundColor: isUp ? colors.seaDevilEmerald : colors.krakenCrimson,
    };
  });

  const liveWickStyle = useAnimatedStyle(() => {
    const isUp = liveTipY.value <= anchorY.value;
    const top = Math.min(anchorY.value, liveTipY.value) - 8;
    const height = Math.max(5, Math.abs(liveTipY.value - anchorY.value)) + 16;
    return {
      opacity: candleVisible.value,
      top,
      height,
      backgroundColor: isUp ? colors.seaDevilEmerald : colors.krakenCrimson,
    };
  });

  const slamFlashStyle = useAnimatedStyle(() => ({
    opacity: slamFlash.value,
  }));

  const tagAnimStyle = useAnimatedStyle(() => ({
    opacity: tagScale.value > 0.05 ? 1 : 0,
    transform: [{ scale: tagScale.value }],
  }));

  // Real prices and times appear only with the revealed candle, never while the round is on
  const shownRealScale = revealStage === 'slammed' ? realScale : null;

  // Adapt fog size to available chart height so it never obscures PUMP ▲ / DUMP ▼ labels
  const fogWidth = size.height > 0 ? Math.min(72, Math.max(48, Math.round(size.height * 0.28))) : 66;
  const fogHeight = spriteHeight('fog', fogWidth);
  const fogTop = geometry
    ? Math.max(22, Math.min(size.height - fogHeight - 22, geometry.lastCloseY - fogHeight / 2))
    : 0;

  return (
    <View style={[styles.container, style]}>
      {/* Prominent Chart Info Telemetry Strip */}
      {chartStats ? (
        <View style={styles.telemetryStrip}>
          <View style={styles.telemetryLeft}>
            <View style={styles.tfBadge}>
              <Text style={styles.tfBadgeText}>{timeframeLabel ?? '15M'}</Text>
            </View>
            <Text style={styles.telemetryMeta} numberOfLines={1}>
              {shownRealScale ? shownRealScale.rangeLabel : '30 CANDLES'}
            </Text>
            <Text
              style={[
                styles.telemetryDelta,
                { color: chartStats.isTrendUp ? colors.seaDevilEmerald : colors.krakenCrimson },
              ]}
            >
              {chartStats.trendLabel}
            </Text>
          </View>
          <View style={styles.telemetryRight}>
            {revealStage === 'slammed' && revealedSymbol ? (
              <Text style={styles.revealedChip} numberOfLines={1}>
                ${revealedSymbol}
              </Text>
            ) : (
              <Text style={styles.swingChip}>SWING {chartStats.swingLabel}</Text>
            )}
          </View>
        </View>
      ) : null}

      <View style={styles.box} onLayout={onLayout}>
        {feverGlow && feverGlow !== 'transparent' ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: feverGlow, opacity: 0.2 }]}
          />
        ) : null}

        {geometry ? (
          <>
            <Svg width={size.width} height={size.height}>
              {/* Subtle horizontal chart gridlines */}
              {geometry.gridLevels.map((grid, idx) => (
                <Line
                  key={`grid-${idx}`}
                  x1={PAD_LEFT}
                  x2={geometry.gutterX - 4}
                  y1={grid.y}
                  y2={grid.y}
                  stroke={colors.slate}
                  strokeOpacity={0.16}
                  strokeWidth={1}
                  strokeDasharray="2 6"
                />
              ))}

              {/* Sealed Candle 31 directional target zones (PUMP above, DUMP below) */}
              <Rect
                x={geometry.gutterX}
                y={0}
                width={GUTTER}
                height={Math.max(0, geometry.lastCloseY)}
                fill={colors.seaDevilEmerald}
                fillOpacity={revealStage === 'slammed' ? 0.07 : 0.13}
              />
              <Rect
                x={geometry.gutterX}
                y={geometry.lastCloseY}
                width={GUTTER}
                height={Math.max(0, size.height - geometry.lastCloseY)}
                fill={colors.krakenCrimson}
                fillOpacity={revealStage === 'slammed' ? 0.07 : 0.13}
              />
              <Line
                x1={geometry.gutterX}
                x2={geometry.gutterX}
                y1={4}
                y2={size.height - 4}
                stroke={colors.slate}
                strokeOpacity={0.45}
                strokeWidth={1.5}
                strokeDasharray="3 5"
              />

              {/* Volume histogram along bottom of chart */}
              {geometry.bars.map((bar, i) => (
                <Rect
                  key={`vol-${i}`}
                  x={bar.cx - geometry.body / 2}
                  y={bar.volY}
                  width={geometry.body}
                  height={bar.volHeight}
                  rx={1}
                  fill={bar.up ? colors.seaDevilEmerald : colors.krakenCrimson}
                  fillOpacity={0.22}
                />
              ))}

              {/* Bright gold entry line that Candle 31 must beat */}
              <Line
                x1={PAD_LEFT}
                x2={size.width}
                y1={geometry.lastCloseY}
                y2={geometry.lastCloseY}
                stroke={colors.treasureGold}
                strokeOpacity={0.32}
                strokeWidth={1}
                strokeDasharray="3 5"
              />
              <Line
                x1={geometry.lastX}
                x2={size.width}
                y1={geometry.lastCloseY}
                y2={geometry.lastCloseY}
                stroke={colors.treasureGold}
                strokeWidth={2}
                strokeDasharray="6 4"
              />

              {/* 30 Candlesticks */}
              {geometry.bars.map((bar, i) => {
                const color = bar.up ? colors.seaDevilEmerald : colors.krakenCrimson;
                const isLast = i === geometry.bars.length - 1;
                return (
                  <React.Fragment key={i}>
                    <Line
                      x1={bar.cx}
                      x2={bar.cx}
                      y1={bar.wickTop}
                      y2={bar.wickBottom}
                      stroke={color}
                      strokeWidth={isLast ? 2.2 : 1.6}
                    />
                    <Rect
                      x={bar.cx - geometry.body / 2}
                      y={bar.top}
                      width={geometry.body}
                      height={bar.height}
                      rx={1.5}
                      fill={color}
                      stroke={isLast ? colors.treasureGold : undefined}
                      strokeWidth={isLast ? 1.4 : 0}
                    />
                  </React.Fragment>
                );
              })}
            </Svg>

            {/* Relative % scale ticks (anchored to C30 = 0%) so players read move scale cleanly */}
            {geometry.gridLevels.map((grid, idx) =>
              idx !== 1 && grid.pctLabel ? (
                <Text
                  key={`scale-${idx}`}
                  pointerEvents="none"
                  style={[styles.scaleLabel, { top: Math.max(4, grid.y - 13) }]}
                >
                  {shownRealScale
                    ? formatChartPrice(grid.val * shownRealScale.priceFactor)
                    : grid.pctLabel}
                </Text>
              ) : null,
            )}

            {/* Current-close threshold badge right on the divider line */}
            <View
              pointerEvents="none"
              style={[
                styles.c30Badge,
                {
                  right: Math.max(4, size.width - geometry.gutterX + 3),
                  top: Math.max(4, Math.min(size.height - 20, geometry.lastCloseY - 9)),
                },
              ]}
            >
              <Text style={styles.c30BadgeText}>NOW</Text>
            </View>

            {/* Live-ticking & slamming Candle 31 rendered on UI thread for 60-120fps overshoot */}
            {revealStage !== 'idle' ? (
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <Animated.View
                  style={[styles.liveWick, { left: geometry.sealX - 1.5 }, liveWickStyle]}
                />
                <Animated.View
                  style={[styles.liveGlow, { left: geometry.sealX - 17 }, liveGlowStyle]}
                />
                <Animated.View
                  style={[styles.liveBody, { left: geometry.sealX - 11 }, liveBodyStyle]}
                />
                <Animated.View
                  style={[
                    styles.slamFlash,
                    { left: geometry.gutterX, width: GUTTER },
                    slamFlashStyle,
                  ]}
                />
              </View>
            ) : null}

            {/* Directional target labels inside the sealed Candle 31 lane */}
            {revealStage !== 'slammed' ? (
              <>
                <Text
                  pointerEvents="none"
                  style={[styles.zoneTag, styles.zoneTagPump, { left: geometry.gutterX }]}
                >
                  PUMP ▲
                </Text>
                <Text
                  pointerEvents="none"
                  style={[styles.zoneTag, styles.zoneTagDump, { left: geometry.gutterX }]}
                >
                  DUMP ▼
                </Text>
              </>
            ) : geometry.outcome ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.outcomeTag,
                  {
                    left: geometry.gutterX + 4,
                    width: GUTTER - 8,
                    top: geometry.outcome.up ? 6 : undefined,
                    bottom: geometry.outcome.up ? undefined : 6,
                    borderColor: geometry.outcome.up
                      ? colors.seaDevilEmerald
                      : colors.krakenCrimson,
                  },
                  tagAnimStyle,
                ]}
              >
                <Text
                  style={[
                    styles.outcomeTagText,
                    {
                      color: geometry.outcome.up
                        ? colors.seaDevilEmerald
                        : colors.krakenCrimson,
                    },
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {geometry.outcome.moveLabel}
                </Text>
              </Animated.View>
            ) : null}

            {fog !== 'clear' ? (
              <View
                pointerEvents="none"
                style={[styles.fog, { left: geometry.sealX - fogWidth / 2, top: fogTop }]}
              >
                {fog === 'sealed' ? (
                  <Sprite name="fog" width={fogWidth} />
                ) : (
                  <Sprite
                    name="fogClear"
                    width={fogWidth}
                    onEnd={() => setFogClearedKey(activeKey)}
                  />
                )}
              </View>
            ) : null}
          </>
        ) : (
          <View style={styles.loading}>
            <Sprite name="helmSpin" width={56} />
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  telemetryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: 'rgba(8, 19, 38, 0.86)',
    borderBottomWidth: 1.5,
    borderBottomColor: 'rgba(163, 184, 217, 0.16)',
  },
  telemetryLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
  },
  tfBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    backgroundColor: 'rgba(255, 184, 0, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 184, 0, 0.55)',
  },
  tfBadgeText: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 13,
    color: colors.treasureGold,
    letterSpacing: 0.6,
  },
  telemetryMeta: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 13,
    color: colors.slate,
    letterSpacing: 0.7,
    flexShrink: 1,
  },
  telemetryDelta: {
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    fontVariant: ['tabular-nums'],
  },
  telemetryRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  swingChip: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 13,
    color: colors.ivory,
    opacity: 0.78,
    letterSpacing: 0.5,
    fontVariant: ['tabular-nums'],
  },
  revealedChip: {
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    color: colors.treasureGold,
    letterSpacing: 0.5,
  },
  box: {
    flex: 1,
    overflow: 'hidden',
  },
  scaleLabel: {
    position: 'absolute',
    left: 8,
    fontFamily: fonts.hudBold,
    fontSize: 9,
    lineHeight: 11,
    color: colors.slate,
    opacity: 0.68,
    fontVariant: ['tabular-nums'],
  },
  c30Badge: {
    position: 'absolute',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: colors.treasureGold,
    borderWidth: 1,
    borderColor: colors.ink,
  },
  c30BadgeText: {
    fontFamily: fonts.hudBold,
    fontSize: 8,
    lineHeight: 10,
    color: colors.ink,
    letterSpacing: 0.4,
  },
  fog: {
    position: 'absolute',
  },
  liveWick: {
    position: 'absolute',
    width: 3,
    borderRadius: 1.5,
  },
  liveGlow: {
    position: 'absolute',
    width: 34,
    borderRadius: 8,
  },
  liveBody: {
    position: 'absolute',
    width: 22,
    borderRadius: 4,
    borderWidth: 2.5,
    borderColor: colors.ink,
  },
  slamFlash: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: '#FFFFFF',
  },
  zoneTag: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 0.8,
    position: 'absolute',
    width: GUTTER,
    textAlign: 'center',
  },
  zoneTagPump: {
    top: 6,
    color: colors.seaDevilEmerald,
    opacity: 0.88,
  },
  zoneTagDump: {
    bottom: 6,
    color: colors.krakenCrimson,
    opacity: 0.88,
  },
  outcomeTag: {
    position: 'absolute',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1.5,
    backgroundColor: 'rgba(11, 26, 51, 0.94)',
  },
  outcomeTagText: {
    fontFamily: fonts.hudBold,
    fontSize: 12,
    lineHeight: 14,
    fontVariant: ['tabular-nums'],
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
