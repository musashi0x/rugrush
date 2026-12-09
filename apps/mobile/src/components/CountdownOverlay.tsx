import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, G, Line, Polygon, Text as SvgText } from 'react-native-svg';
import { pirateTheme } from '../theme/pirateTheme';

export interface CountdownMetrics {
  clampedRemaining: number;
  progress: number; // 0..1 remaining fraction
  isUrgent: boolean;
  accentColor: string;
  label: string;
}

export function getCountdownMetrics(
  remainingSeconds: number,
  totalSeconds: number,
): CountdownMetrics {
  const safeTotal = totalSeconds > 0 ? totalSeconds : 1;
  const clampedRemaining = Math.max(0, Math.ceil(remainingSeconds));
  const progress = Math.max(0, Math.min(1, remainingSeconds / safeTotal));
  const isUrgent = clampedRemaining > 0 && clampedRemaining <= 5;
  const accentColor = isUrgent
    ? pirateTheme.colors.krakenCrimson
    : pirateTheme.colors.treasureGold;

  return {
    clampedRemaining,
    progress,
    isUrgent,
    accentColor,
    label: `${clampedRemaining}s`,
  };
}

export interface CountdownOverlayProps {
  remainingSeconds: number;
  totalSeconds: number;
  title?: string;
  size?: number;
  style?: StyleProp<ViewStyle>;
}

export function CountdownOverlay({
  remainingSeconds,
  totalSeconds,
  title,
  size = 104,
  style,
}: CountdownOverlayProps) {
  const metrics = getCountdownMetrics(remainingSeconds, totalSeconds);
  const strokeWidth = 8;
  const center = size / 2;
  const radius = center - strokeWidth - 6;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - metrics.progress);
  const needleAngleDeg = (1 - metrics.progress) * 360;

  return (
    <View
      style={[
        styles.container,
        metrics.isUrgent && styles.containerUrgent,
        style,
      ]}
      accessibilityRole="timer"
      accessibilityLabel={`${metrics.clampedRemaining} seconds remaining`}
    >
      <View style={[styles.compassWrap, { width: size, height: size }]}>
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          {/* Outer nautical brass/ink bezel */}
          <Circle
            cx={center}
            cy={center}
            r={center - 3}
            fill={pirateTheme.colors.abyssalSea}
            stroke={pirateTheme.colors.ink}
            strokeWidth={3}
          />

          {/* Track ring */}
          <Circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke={pirateTheme.colors.pirateHull}
            strokeWidth={strokeWidth}
          />

          {/* Progress ring starting at 12 o'clock */}
          <G rotation={-90} origin={`${center}, ${center}`}>
            <Circle
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke={metrics.accentColor}
              strokeWidth={strokeWidth}
              strokeDasharray={`${circumference} ${circumference}`}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
            />
          </G>

          {/* Compass cardinal markers */}
          <SvgText
            x={center}
            y={12}
            fill={pirateTheme.colors.parchment}
            fontSize={8}
            fontWeight="900"
            textAnchor="middle"
          >
            N
          </SvgText>
          <SvgText
            x={size - 8}
            y={center + 3}
            fill={pirateTheme.colors.slate}
            fontSize={7}
            fontWeight="800"
            textAnchor="middle"
          >
            E
          </SvgText>
          <SvgText
            x={center}
            y={size - 5}
            fill={pirateTheme.colors.slate}
            fontSize={7}
            fontWeight="800"
            textAnchor="middle"
          >
            S
          </SvgText>
          <SvgText
            x={8}
            y={center + 3}
            fill={pirateTheme.colors.slate}
            fontSize={7}
            fontWeight="800"
            textAnchor="middle"
          >
            W
          </SvgText>

          {/* Rotating compass needle */}
          <G rotation={needleAngleDeg} origin={`${center}, ${center}`}>
            <Line
              x1={center}
              y1={center + radius * 0.45}
              x2={center}
              y2={center - radius * 0.65}
              stroke={metrics.accentColor}
              strokeWidth={2}
              strokeOpacity={0.45}
            />
            <Polygon
              points={`${center},${center - radius * 0.72} ${center - 4},${center - radius * 0.48} ${center + 4},${center - radius * 0.48}`}
              fill={metrics.accentColor}
              opacity={0.7}
            />
          </G>

          {/* Inner hub */}
          <Circle
            cx={center}
            cy={center}
            r={radius - 9}
            fill={pirateTheme.colors.pirateHull}
            stroke={metrics.accentColor}
            strokeWidth={2}
          />
        </Svg>

        <View style={styles.centerOverlay} pointerEvents="none">
          <Text
            style={[
              styles.secondsText,
              { color: metrics.accentColor },
            ]}
          >
            {metrics.label}
          </Text>
          {metrics.isUrgent ? (
            <Text style={styles.urgentBadge}>FINAL 5S</Text>
          ) : null}
        </View>
      </View>

      {title ? (
        <Text
          style={[
            styles.titleText,
            metrics.isUrgent && { color: pirateTheme.colors.krakenCrimson },
          ]}
        >
          {title}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: pirateTheme.spacing.sm,
    paddingVertical: pirateTheme.spacing.xs,
    borderRadius: pirateTheme.radii.lg,
  },
  containerUrgent: {
    backgroundColor: 'rgba(255, 51, 88, 0.12)',
  },
  compassWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondsText: {
    fontSize: 22,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.5,
  },
  urgentBadge: {
    fontSize: 8,
    fontWeight: '900',
    letterSpacing: 0.8,
    color: pirateTheme.colors.ivory,
    backgroundColor: pirateTheme.colors.krakenCrimson,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    overflow: 'hidden',
    marginTop: 1,
  },
  titleText: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1,
    color: pirateTheme.colors.treasureGold,
    textTransform: 'uppercase',
  },
});
