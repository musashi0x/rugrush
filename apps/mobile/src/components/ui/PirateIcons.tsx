import React from 'react';
import Svg, { Circle, Line, Path, Polygon, Rect } from 'react-native-svg';
import { pirateTheme } from '../../theme/pirateTheme';

const { colors } = pirateTheme;
const INK = colors.ink;

export interface IconProps {
  size?: number;
}

/**
 * Cel-shaded pirate scroll with red wax seal & golden dispatch arrow (Share Wanted Poster).
 * Drawn with bold `#14110F` ink outlines to match `assets/art/` sprites.
 */
export function ShareIcon({ size = 34 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      {/* Aged parchment scroll body */}
      <Rect
        x="7"
        y="12"
        width="20"
        height="22"
        rx="3.5"
        fill={colors.parchment}
        stroke={INK}
        strokeWidth={2.6}
      />
      {/* Top & bottom wooden scroll rollers */}
      <Rect
        x="4.5"
        y="9.5"
        width="25"
        height="5"
        rx="2.5"
        fill={colors.parchmentDeep}
        stroke={INK}
        strokeWidth={2.4}
      />
      <Rect
        x="4.5"
        y="31.5"
        width="25"
        height="5"
        rx="2.5"
        fill={colors.parchmentDeep}
        stroke={INK}
        strokeWidth={2.4}
      />
      {/* Ink lines on scroll */}
      <Line x1="11.5" y1="19" x2="22" y2="19" stroke={colors.sepiaInk} strokeWidth={2.2} strokeLinecap="round" />
      <Line x1="11.5" y1="24" x2="18.5" y2="24" stroke={colors.sepiaMuted} strokeWidth={2.2} strokeLinecap="round" />
      {/* Crimson wax seal */}
      <Circle cx="13.5" cy="28" r="3" fill={colors.strawHatRed} stroke={INK} strokeWidth={1.8} />
      {/* Bold golden dispatch arrow sweeping up-right */}
      <Path d="M21 21L33 9" stroke={INK} strokeWidth={6.4} strokeLinecap="round" />
      <Path
        d="M24 9H33V18"
        stroke={INK}
        strokeWidth={6.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M21 21L33 9" stroke={colors.treasureGold} strokeWidth={3.2} strokeLinecap="round" />
      <Path
        d="M24 9H33V18"
        stroke={colors.treasureGold}
        strokeWidth={3.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/**
 * Cel-shaded pirate ship sail surging forward with sea-wind speed lines (Next Token / Sail On).
 */
export function NextArrowIcon({ size = 36 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 44 40" fill="none">
      {/* Wind speed streaks trailing behind the ship */}
      <Line x1="3" y1="14" x2="9" y2="14" stroke={INK} strokeWidth={2.4} strokeLinecap="round" />
      <Line x1="2" y1="20" x2="7.5" y2="20" stroke={INK} strokeWidth={2.4} strokeLinecap="round" />
      {/* Mast */}
      <Line x1="17" y1="5" x2="17" y2="27" stroke={INK} strokeWidth={3} strokeLinecap="round" />
      {/* Red pirate pennant streaming right */}
      <Polygon
        points="17,5 28,8.5 17,11.5"
        fill={colors.strawHatRed}
        stroke={INK}
        strokeWidth={2.2}
        strokeLinejoin="round"
      />
      {/* Billowing ivory mainsail */}
      <Path
        d="M17 11.5C25 11.5 31 16 32.5 24.5H14.5C16.5 20.5 17 16 17 11.5Z"
        fill={colors.ivory}
        stroke={INK}
        strokeWidth={2.5}
        strokeLinejoin="round"
      />
      {/* Bold Straw Hat red band across sail */}
      <Path
        d="M16.8 18.2C22 18.2 27.2 19.6 30.2 21.6"
        stroke={colors.strawHatRed}
        strokeWidth={3.2}
        strokeLinecap="round"
      />
      {/* Wooden pirate hull pointing forward */}
      <Path
        d="M9.5 25H34.5L38 25L33 32.5H13.5L9.5 25Z"
        fill="#A85D24"
        stroke={INK}
        strokeWidth={2.5}
        strokeLinejoin="round"
      />
      {/* Gold hull trim */}
      <Line x1="12.5" y1="28.5" x2="34.5" y2="28.5" stroke={colors.treasureGold} strokeWidth={2.2} strokeLinecap="round" />
      {/* Ocean wave crest underneath */}
      <Path
        d="M6 34.5C10 32.2 14 36.8 18 34.5C22 32.2 26 36.8 30 34.5C34 32.2 37 36 40 34.5"
        stroke={colors.logPoseCyan}
        strokeWidth={2.8}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/**
 * Cel-shaded sea-wind gust + golden chevron (Skip to next wanted poster).
 */
export function SkipIcon({ size = 26 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      {/* Sea-wind swirl */}
      <Path
        d="M5 13H17C19.5 13 21 11.2 21 9.2C21 7.2 19.4 6 17.5 6C15.8 6 14.8 7 14.5 8.2"
        stroke={colors.logPoseCyan}
        strokeWidth={2.8}
        strokeLinecap="round"
      />
      <Path d="M4 19H19" stroke={colors.ivory} strokeWidth={2.6} strokeLinecap="round" />
      <Path
        d="M7 25H16C18.2 25 19.5 26.5 19.5 28.2C19.5 29.8 18 31 16.2 31"
        stroke={colors.logPoseCyan}
        strokeWidth={2.6}
        strokeLinecap="round"
      />
      {/* Bold golden pirate skip arrowhead */}
      <Polygon
        points="21,11 32,18 21,25"
        fill={colors.treasureGold}
        stroke={INK}
        strokeWidth={2.4}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/**
 * Cel-shaded double golden cannon-wind chevrons (Settle practice round immediately).
 */
export function FastForwardIcon({ size = 28 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      <Polygon
        points="5,9 17,18 5,27"
        fill={colors.treasureGold}
        stroke={INK}
        strokeWidth={2.4}
        strokeLinejoin="round"
      />
      <Polygon
        points="16,9 28,18 16,27"
        fill={colors.seaDevilEmerald}
        stroke={INK}
        strokeWidth={2.4}
        strokeLinejoin="round"
      />
      <Rect
        x="28.5"
        y="9.5"
        width="4"
        height="17"
        rx="2"
        fill={colors.ivory}
        stroke={INK}
        strokeWidth={2.2}
      />
    </Svg>
  );
}

/**
 * Cel-shaded golden ship's helm wheel (Refresh / Retry).
 */
export function RefreshIcon({ size = 28 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      {/* 8 Wooden helm handles */}
      <Line x1="18" y1="3" x2="18" y2="33" stroke={INK} strokeWidth={5.2} strokeLinecap="round" />
      <Line x1="3" y1="18" x2="33" y2="18" stroke={INK} strokeWidth={5.2} strokeLinecap="round" />
      <Line x1="7.5" y1="7.5" x2="28.5" y2="28.5" stroke={INK} strokeWidth={4.8} strokeLinecap="round" />
      <Line x1="28.5" y1="7.5" x2="7.5" y2="28.5" stroke={INK} strokeWidth={4.8} strokeLinecap="round" />

      <Line x1="18" y1="4" x2="18" y2="32" stroke="#B66B2B" strokeWidth={2.6} strokeLinecap="round" />
      <Line x1="4" y1="18" x2="32" y2="18" stroke="#B66B2B" strokeWidth={2.6} strokeLinecap="round" />
      <Line x1="8.2" y1="8.2" x2="27.8" y2="27.8" stroke="#B66B2B" strokeWidth={2.4} strokeLinecap="round" />
      <Line x1="27.8" y1="8.2" x2="8.2" y2="27.8" stroke="#B66B2B" strokeWidth={2.4} strokeLinecap="round" />

      {/* Outer golden helm rim */}
      <Circle cx="18" cy="18" r="10.5" stroke={INK} strokeWidth={5.2} />
      <Circle cx="18" cy="18" r="10.5" stroke={colors.treasureGold} strokeWidth={2.6} />

      {/* Brass hub */}
      <Circle cx="18" cy="18" r="4" fill={colors.treasureGold} stroke={INK} strokeWidth={2.2} />
      <Circle cx="18" cy="18" r="1.4" fill={colors.ivory} />
    </Svg>
  );
}

/**
 * Cel-shaded pirate feather quill (Edit Captain Name).
 */
export function EditIcon({ size = 28 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      {/* Crimson & ivory feather plume */}
      <Path
        d="M29 5C21 6 14 11.5 11.5 21L15 24.5C24.5 22 30 15 31 7L29 5Z"
        fill={colors.ivory}
        stroke={INK}
        strokeWidth={2.5}
        strokeLinejoin="round"
      />
      <Path
        d="M29.5 6.5C24.5 8 20 11 17 15.5L20.5 19C25 16 28 11.5 29.5 6.5Z"
        fill={colors.strawHatRed}
      />
      {/* Quill spine */}
      <Path d="M27 9L9 27" stroke={INK} strokeWidth={2.4} strokeLinecap="round" />
      {/* Golden nib */}
      <Polygon
        points="11.5,21 15,24.5 6.5,29.5"
        fill={colors.treasureGold}
        stroke={INK}
        strokeWidth={2.3}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/**
 * Two overlapping parchment sheets (Copy the wallet address).
 */
export function CopyIcon({ size = 26 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      {/* The sheet behind */}
      <Rect
        x={12}
        y={4}
        width={19}
        height={23}
        rx={3.5}
        fill={colors.parchmentDeep}
        stroke={INK}
        strokeWidth={2.5}
      />
      {/* The copy in front */}
      <Rect
        x={5}
        y={10}
        width={19}
        height={23}
        rx={3.5}
        fill={colors.ivory}
        stroke={INK}
        strokeWidth={2.5}
      />
      <Line x1="10" y1="17.5" x2="19" y2="17.5" stroke={INK} strokeWidth={2.2} strokeLinecap="round" />
      <Line x1="10" y1="22.5" x2="19" y2="22.5" stroke={INK} strokeWidth={2.2} strokeLinecap="round" />
      <Line
        x1="10"
        y1="27.5"
        x2="15"
        y2="27.5"
        stroke={colors.strawHatRed}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/**
 * Cel-shaded emerald pirate wax seal with bold checkmark (Shared / Copied confirmation).
 */
export function CheckIcon({ size = 32 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      <Circle
        cx="18"
        cy="18"
        r="14"
        fill={colors.seaDevilEmerald}
        stroke={INK}
        strokeWidth={2.8}
      />
      <Circle cx="18" cy="18" r="10.2" stroke={INK} strokeOpacity={0.22} strokeWidth={1.6} />
      <Path
        d="M11.5 18.5L16 23L25 13.5"
        stroke={INK}
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** Cel-shaded bold cross icon (Close sheet). */
export function CloseIcon({ size = 18 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M6 6L18 18M18 6L6 18" stroke={colors.ivory} strokeWidth={3} strokeLinecap="round" />
    </Svg>
  );
}

/**
 * Cel-shaded pirate treasure chest (Connect Wallet / Treasury).
 */
export function WalletIcon({ size = 26 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      {/* Chest lid */}
      <Path
        d="M5 15C5 10.5 8.5 8 18 8C27.5 8 31 10.5 31 15H5Z"
        fill={colors.strawHatRed}
        stroke={INK}
        strokeWidth={2.4}
        strokeLinejoin="round"
      />
      {/* Chest base */}
      <Rect
        x="5"
        y="15"
        width="26"
        height="14"
        rx="2.5"
        fill="#A85D24"
        stroke={INK}
        strokeWidth={2.4}
      />
      {/* Gold straps */}
      <Rect x="9" y="9" width="3.5" height="20" fill={colors.treasureGold} stroke={INK} strokeWidth={1.8} />
      <Rect x="23.5" y="9" width="3.5" height="20" fill={colors.treasureGold} stroke={INK} strokeWidth={1.8} />
      {/* Center gold lock */}
      <Rect
        x="14.5"
        y="13"
        width="7"
        height="8"
        rx="2"
        fill={colors.treasureGold}
        stroke={INK}
        strokeWidth={2.2}
      />
      <Circle cx="18" cy="17" r="1.3" fill={INK} />
    </Svg>
  );
}

/**
 * Cel-shaded brass speaker emitting sound waves (Arcade SFX unmuted).
 */
export function SoundOnIcon({ size = 20 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 28 28" fill="none">
      <Path
        d="M5 10.5H9.5L15.5 5.5V22.5L9.5 17.5H5C4.2 17.5 3.5 16.8 3.5 16V12C3.5 11.2 4.2 10.5 5 10.5Z"
        fill={colors.treasureGold}
        stroke={INK}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path
        d="M19 10.5C20.5 12 20.5 16 19 17.5"
        stroke={colors.ivory}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
      <Path
        d="M22.2 7.5C25 10.5 25 17.5 22.2 20.5"
        stroke={colors.treasureGold}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/**
 * Muted speaker with crimson slash (Arcade SFX muted).
 */
export function SoundOffIcon({ size = 20 }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 28 28" fill="none">
      <Path
        d="M5 10.5H9.5L15.5 5.5V22.5L9.5 17.5H5C4.2 17.5 3.5 16.8 3.5 16V12C3.5 11.2 4.2 10.5 5 10.5Z"
        fill={colors.slate}
        stroke={INK}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Line
        x1="19"
        y1="10"
        x2="25"
        y2="18"
        stroke={colors.krakenCrimson}
        strokeWidth={2.5}
        strokeLinecap="round"
      />
      <Line
        x1="25"
        y1="10"
        x2="19"
        y2="18"
        stroke={colors.krakenCrimson}
        strokeWidth={2.5}
        strokeLinecap="round"
      />
    </Svg>
  );
}
