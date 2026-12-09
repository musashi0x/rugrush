import React from 'react';
import Svg, { Circle, G, Line, Path, Polygon } from 'react-native-svg';
import { pirateColors } from '../theme/pirateTheme';

export interface OnePieceIconProps {
  size?: number;
  color?: string;
  accentColor?: string;
  inkColor?: string;
}

/**
 * Log Pose wrist compass (Arcade tab)
 */
export function LogPoseIcon({
  size = 22,
  color = pirateColors.logPoseCyan,
  accentColor = pirateColors.treasureGold,
  inkColor = pirateColors.ink,
}: OnePieceIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {/* Wrist band */}
      <Path
        d="M5 17.5C5 16.4 8 15.8 12 15.8C16 15.8 19 16.4 19 17.5V20.5C19 21.3 16 22 12 22C8 22 5 21.3 5 20.5V17.5Z"
        fill={accentColor}
        stroke={inkColor}
        strokeWidth={1.8}
      />
      {/* Glass dome */}
      <Circle
        cx={12}
        cy={10.5}
        r={7}
        fill={color}
        stroke={inkColor}
        strokeWidth={2}
      />
      {/* Inner compass dial */}
      <Circle
        cx={12}
        cy={10.5}
        r={4.2}
        fill={pirateColors.ivory}
        stroke={inkColor}
        strokeWidth={1.2}
      />
      {/* Magnetic needle */}
      <Polygon
        points="12,5.8 13.7,10.5 12,11.6 10.3,10.5"
        fill={pirateColors.strawHatRed}
        stroke={inkColor}
        strokeWidth={1}
      />
      <Circle cx={12} cy={10.5} r={1.2} fill={inkColor} />
    </Svg>
  );
}

/**
 * Haki Lightning Bolt (Blitz tab)
 */
export function HakiBoltIcon({
  size = 22,
  color = pirateColors.treasureGold,
  accentColor = pirateColors.seekerHakiViolet,
  inkColor = pirateColors.ink,
}: OnePieceIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M13.8 2L4.5 13.2H11.2L9.8 22L19.5 10.5H12.8L13.8 2Z"
        fill={color}
        stroke={inkColor}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path
        d="M17.8 4.2L20.2 3.2M19.5 7.5L21.8 7.2M4.5 16.8L2.5 18"
        stroke={accentColor}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/**
 * Straw Hat Jolly Roger (Bounties / Leaderboard tab & Treasure win)
 */
export function JollyRogerIcon({
  size = 22,
  color = pirateColors.ivory,
  accentColor = pirateColors.strawHatRed,
  inkColor = pirateColors.ink,
}: OnePieceIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {/* Crossbones */}
      <Line
        x1={4}
        y1={4.5}
        x2={20}
        y2={20.5}
        stroke={inkColor}
        strokeWidth={3.4}
        strokeLinecap="round"
      />
      <Line
        x1={4}
        y1={4.5}
        x2={20}
        y2={20.5}
        stroke={color}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      <Line
        x1={20}
        y1={4.5}
        x2={4}
        y2={20.5}
        stroke={inkColor}
        strokeWidth={3.4}
        strokeLinecap="round"
      />
      <Line
        x1={20}
        y1={4.5}
        x2={4}
        y2={20.5}
        stroke={color}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      {/* Skull */}
      <Circle
        cx={12}
        cy={12.8}
        r={5.4}
        fill={color}
        stroke={inkColor}
        strokeWidth={1.8}
      />
      {/* Eyes */}
      <Circle cx={10.1} cy={12.4} r={1.15} fill={inkColor} />
      <Circle cx={13.9} cy={12.4} r={1.15} fill={inkColor} />
      {/* Jaw teeth */}
      <Path
        d="M9.6 16.2H14.4"
        stroke={inkColor}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      {/* Mini Straw Hat crown + band */}
      <Path
        d="M7.2 9.2C7.8 6.4 9.7 5.2 12 5.2C14.3 5.2 16.2 6.4 16.8 9.2Z"
        fill={pirateColors.treasureGold}
        stroke={inkColor}
        strokeWidth={1.5}
      />
      <Path
        d="M7.4 8.2H16.6"
        stroke={accentColor}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      <Path
        d="M5.2 9.4H18.8"
        stroke={pirateColors.treasureGold}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
      <Path
        d="M5.2 9.4H18.8"
        stroke={inkColor}
        strokeWidth={1.1}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/**
 * Iconic Straw Hat (Crew / Connect tab)
 */
export function StrawHatIcon({
  size = 22,
  color = pirateColors.treasureGold,
  accentColor = pirateColors.strawHatRed,
  inkColor = pirateColors.ink,
}: OnePieceIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {/* Hat crown */}
      <Path
        d="M6.2 13.5C6.8 8.2 9.1 6.2 12 6.2C14.9 6.2 17.2 8.2 17.8 13.5Z"
        fill={color}
        stroke={inkColor}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      {/* Red ribbon band */}
      <Path
        d="M6.5 11.8H17.5V13.9H6.5V11.8Z"
        fill={accentColor}
        stroke={inkColor}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      {/* Brim */}
      <Path
        d="M2.2 14.8C5.5 16.9 18.5 16.9 21.8 14.8C20.5 13.3 17.5 13.2 12 13.2C6.5 13.2 3.5 13.3 2.2 14.8Z"
        fill={color}
        stroke={inkColor}
        strokeWidth={2}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/**
 * Mera-Mera Devil Fruit Flame (Streak icon, replaces 🔥)
 */
export function MeraFlameIcon({
  size = 18,
  color = pirateColors.strawHatRed,
  accentColor = pirateColors.treasureGold,
  inkColor = pirateColors.ink,
}: OnePieceIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12.5 2.5C12.5 2.5 17.5 6.8 17.5 12.2C17.5 13.4 17.1 14.4 16.6 15.3C17.6 14.6 18.3 13.4 18.5 12C19.6 13.3 20 14.9 20 16.4C20 19.6 16.5 22 12 22C7.5 22 4 19.4 4 15.8C4 12.8 6.2 10.6 7.8 9.2C7.6 10.7 8.1 11.7 9 12.3C8.7 9.4 10.2 5.4 12.5 2.5Z"
        fill={color}
        stroke={inkColor}
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
      <Path
        d="M12 12.5C12 12.5 14.5 14.4 14.5 16.8C14.5 18.4 13.4 19.5 12 19.5C10.6 19.5 9.5 18.4 9.5 16.8C9.5 15.1 10.8 13.7 12 12.5Z"
        fill={accentColor}
        stroke={inkColor}
        strokeWidth={1.2}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/**
 * Crossed Cutlasses (Direct Hit / Win, replaces ⚔️)
 */
export function CutlassIcon({
  size = 18,
  color = pirateColors.ivory,
  accentColor = pirateColors.treasureGold,
  inkColor = pirateColors.ink,
}: OnePieceIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <G stroke={inkColor} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <Path d="M4 19L18.5 4.5L20 6L6 20L4 19Z" fill={color} />
        <Path d="M20 19L5.5 4.5L4 6L18 20L20 19Z" fill={color} />
        <Line x1={5} y1={15} x2={9} y2={19} stroke={accentColor} strokeWidth={2.5} />
        <Line x1={19} y1={15} x2={15} y2={19} stroke={accentColor} strokeWidth={2.5} />
      </G>
    </Svg>
  );
}

/**
 * Rugged Skull Cross (Loss / Rugged Call, replaces 💀)
 */
export function SkullCrossIcon({
  size = 18,
  color = pirateColors.ivory,
  accentColor = pirateColors.krakenCrimson,
  inkColor = pirateColors.ink,
}: OnePieceIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle
        cx={12}
        cy={11}
        r={7}
        fill={color}
        stroke={inkColor}
        strokeWidth={2}
      />
      <Path
        d="M8.5 9.5L10.8 11.8M10.8 9.5L8.5 11.8M13.2 9.5L15.5 11.8M15.5 9.5L13.2 11.8"
        stroke={accentColor}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      <Path
        d="M9.5 16.5V20H14.5V16.5"
        fill={color}
        stroke={inkColor}
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
      <Line x1={12} y1={16.8} x2={12} y2={19.8} stroke={inkColor} strokeWidth={1.4} />
    </Svg>
  );
}
