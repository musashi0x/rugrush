import type { TextStyle, ViewStyle } from 'react-native';

export const pirateColors = {
  abyssalSea: '#0B1020',
  pirateHull: '#161E35',
  parchment: '#F4E4BC',
  parchmentEdge: '#DFC994',
  ink: '#1A1412',
  treasureGold: '#FFB800',
  seaDevilEmerald: '#00E5A0',
  krakenCrimson: '#FF3358',
  seekerHakiViolet: '#9945FF',
  ivory: '#F8F4EC',
  slate: '#9BA8C7',
} as const;

export const pirateSpacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const pirateRadii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

export function celBorder(width = 3, color: string = pirateColors.ink): ViewStyle {
  return {
    borderWidth: width,
    borderColor: color,
  };
}

export function celShadow(
  offsetX = 4,
  offsetY = 4,
  shadowColor: string = pirateColors.ink,
): ViewStyle {
  return {
    shadowColor,
    shadowOffset: { width: offsetX, height: offsetY },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: Math.max(2, Math.round((Math.abs(offsetX) + Math.abs(offsetY)) / 2)),
  };
}

export const pirateSurfaces = {
  hullCard: {
    backgroundColor: pirateColors.pirateHull,
    borderRadius: pirateRadii.lg,
    ...celBorder(3, pirateColors.ink),
    ...celShadow(4, 4, pirateColors.ink),
  } satisfies ViewStyle,
  wantedPoster: {
    backgroundColor: pirateColors.parchment,
    borderRadius: pirateRadii.lg,
    ...celBorder(3, pirateColors.ink),
    ...celShadow(6, 6, pirateColors.ink),
  } satisfies ViewStyle,
  goldAction: {
    backgroundColor: pirateColors.treasureGold,
    borderRadius: pirateRadii.md,
    ...celBorder(3, pirateColors.ink),
    ...celShadow(4, 4, pirateColors.ink),
  } satisfies ViewStyle,
  emeraldAction: {
    backgroundColor: pirateColors.seaDevilEmerald,
    borderRadius: pirateRadii.md,
    ...celBorder(3, pirateColors.ink),
    ...celShadow(4, 4, pirateColors.ink),
  } satisfies ViewStyle,
  crimsonAction: {
    backgroundColor: pirateColors.krakenCrimson,
    borderRadius: pirateRadii.md,
    ...celBorder(3, pirateColors.ink),
    ...celShadow(4, 4, pirateColors.ink),
  } satisfies ViewStyle,
  hakiBadge: {
    backgroundColor: pirateColors.seekerHakiViolet,
    borderRadius: pirateRadii.pill,
    ...celBorder(2, pirateColors.ink),
    ...celShadow(2, 2, pirateColors.ink),
  } satisfies ViewStyle,
} as const;

export const pirateTypography = {
  heroTitle: {
    fontSize: 30,
    fontWeight: '900',
    letterSpacing: 1.2,
    color: pirateColors.ivory,
    textTransform: 'uppercase',
  } satisfies TextStyle,
  posterTitle: {
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: 1.5,
    color: pirateColors.ink,
    textTransform: 'uppercase',
  } satisfies TextStyle,
  sectionHeading: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: pirateColors.treasureGold,
    textTransform: 'uppercase',
  } satisfies TextStyle,
  body: {
    fontSize: 14,
    fontWeight: '600',
    color: pirateColors.ivory,
  } satisfies TextStyle,
  muted: {
    fontSize: 13,
    fontWeight: '500',
    color: pirateColors.slate,
  } satisfies TextStyle,
  mono: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    color: pirateColors.ivory,
  } satisfies TextStyle,
} as const;

export const pirateTheme = {
  colors: pirateColors,
  spacing: pirateSpacing,
  radii: pirateRadii,
  surfaces: pirateSurfaces,
  typography: pirateTypography,
  celBorder,
  celShadow,
} as const;

export type PirateTheme = typeof pirateTheme;
