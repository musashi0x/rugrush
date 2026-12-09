import React, { useMemo, useState } from 'react';
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';
import { pirateTheme } from '../../theme/pirateTheme';
import type { ArcadeCandle } from '../../types/api';
import { Sprite, spriteHeight } from '../art/Sprite';
import { buildCandlestickChartData, computeSafeCandleDomain } from './chartData';

const { colors } = pirateTheme;
const GUTTER = 76;
const PAD_Y = 14;
const PAD_LEFT = 8;
const FOG_WIDTH = 70;

export interface SealedCandlesProps {
  candles: ArcadeCandle[];
  /**
   * Set once the round is resolved: the fog lifts and candle 31 is drawn. Given as a percentage
   * move because the chart's prices are rebased by the server and do not match real prices.
   */
  outcome?: { movePct: number } | null;
  style?: StyleProp<ViewStyle>;
}

/**
 * Thirty candles and one sealed slot. The slot the player is betting on sits in its own
 * gutter under a bank of fog; resolving the round blows the fog away to show the candle.
 */
export function SealedCandles({ candles, outcome = null, style }: SealedCandlesProps) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((prev) =>
      Math.abs(prev.width - width) > 1 || Math.abs(prev.height - height) > 1
        ? { width, height }
        : prev,
    );
  };

  // 'sealed' -> (outcome arrives) 'lifting' -> (sprite ends) 'clear'
  const [fog, setFog] = useState<'sealed' | 'lifting' | 'clear'>(outcome ? 'clear' : 'sealed');
  const [hadOutcome, setHadOutcome] = useState(Boolean(outcome));
  if (Boolean(outcome) !== hadOutcome) {
    setHadOutcome(Boolean(outcome));
    setFog(outcome ? 'lifting' : 'sealed');
  }

  const data = useMemo(() => buildCandlestickChartData(candles), [candles]);

  const geometry = useMemo(() => {
    const { width, height } = size;
    if (width <= 0 || height <= 0 || data.length === 0) return null;
    const base = computeSafeCandleDomain(data) ?? [0, 1];
    let [min, max] = base;
    const lastClose = data[data.length - 1].close;
    const nextClose = outcome ? lastClose * (1 + outcome.movePct / 100) : lastClose;
    if (outcome) {
      const pad = (max - min) * 0.08;
      min = Math.min(min, nextClose - pad);
      max = Math.max(max, nextClose + pad);
    }
    const plotHeight = height - PAD_Y * 2;
    const yOf = (value: number) => PAD_Y + (1 - (value - min) / (max - min)) * plotHeight;
    const slot = (width - GUTTER - PAD_LEFT) / data.length;
    const body = Math.max(3, slot * 0.64);
    const bars = data.map((c, i) => {
      const cx = PAD_LEFT + slot * (i + 0.5);
      const top = yOf(Math.max(c.open, c.close));
      const bottom = yOf(Math.min(c.open, c.close));
      return {
        cx,
        wickTop: yOf(c.high),
        wickBottom: yOf(c.low),
        top,
        height: Math.max(1.5, bottom - top),
        up: c.close >= c.open,
      };
    });
    return {
      bars,
      body,
      lastCloseY: yOf(lastClose),
      lastX: PAD_LEFT + slot * (data.length - 0.5),
      sealX: width - GUTTER / 2,
      outcome: outcome ? { fromY: yOf(lastClose), toY: yOf(nextClose) } : null,
    };
  }, [data, outcome, size]);

  const fogHeight = spriteHeight('fog', FOG_WIDTH);
  const fogTop = geometry
    ? Math.max(2, Math.min(size.height - fogHeight - 2, geometry.lastCloseY - fogHeight / 2))
    : 0;

  return (
    <View style={[styles.box, style]} onLayout={onLayout}>
      {geometry ? (
        <>
          <Svg width={size.width} height={size.height}>
            <Line
              x1={size.width - GUTTER}
              x2={size.width - GUTTER}
              y1={6}
              y2={size.height - 6}
              stroke={colors.slate}
              strokeOpacity={0.35}
              strokeWidth={1.5}
              strokeDasharray="3 6"
            />
            {/* The level candle 31 has to beat */}
            <Line
              x1={geometry.lastX}
              x2={size.width}
              y1={geometry.lastCloseY}
              y2={geometry.lastCloseY}
              stroke={colors.treasureGold}
              strokeWidth={1.5}
              strokeDasharray="6 5"
            />
            {geometry.bars.map((bar, i) => {
              const color = bar.up ? colors.seaDevilEmerald : colors.krakenCrimson;
              return (
                <React.Fragment key={i}>
                  <Line
                    x1={bar.cx}
                    x2={bar.cx}
                    y1={bar.wickTop}
                    y2={bar.wickBottom}
                    stroke={color}
                    strokeWidth={1.5}
                  />
                  <Rect
                    x={bar.cx - geometry.body / 2}
                    y={bar.top}
                    width={geometry.body}
                    height={bar.height}
                    rx={1.5}
                    fill={color}
                  />
                </React.Fragment>
              );
            })}
            {geometry.outcome ? (
              <Rect
                x={geometry.sealX - 11}
                y={Math.min(geometry.outcome.fromY, geometry.outcome.toY)}
                width={22}
                height={Math.max(3, Math.abs(geometry.outcome.toY - geometry.outcome.fromY))}
                rx={3}
                fill={
                  geometry.outcome.toY <= geometry.outcome.fromY
                    ? colors.seaDevilEmerald
                    : colors.krakenCrimson
                }
                stroke={colors.ink}
                strokeWidth={2.5}
              />
            ) : null}
          </Svg>
          {fog !== 'clear' ? (
            <View
              pointerEvents="none"
              style={[styles.fog, { left: geometry.sealX - FOG_WIDTH / 2, top: fogTop }]}
            >
              {fog === 'sealed' ? (
                <Sprite name="fog" width={FOG_WIDTH} />
              ) : (
                <Sprite name="fogClear" width={FOG_WIDTH} onEnd={() => setFog('clear')} />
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
  );
}

const styles = StyleSheet.create({
  box: {
    flex: 1,
    overflow: 'hidden',
  },
  fog: {
    position: 'absolute',
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
