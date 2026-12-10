import React, { useCallback, useState } from 'react';
import {
  Image,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { formatChartPrice } from '../charts/chartData';
import { pirateTheme } from '../../theme/pirateTheme';
import type { BlitzToken } from '../../types/api';
import { ART_WANTED } from './assets';
import { Sprite } from './Sprite';

export interface WantedPosterFrameProps {
  children: React.ReactNode;
  /** Hide the top brass tack (e.g. for background stack sheets). */
  showPin?: boolean;
  /** Slight visual dimming for stacked posters behind the top card. */
  dimmed?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}

/**
 * Weathered One Piece parchment bounty sheet backed by `poster-wanted.png`
 * (torn edges, tea stains, diagonal fold creases, and double sepia woodblock border).
 */
export function WantedPosterFrame({
  children,
  showPin = true,
  dimmed = false,
  style,
  contentStyle,
}: WantedPosterFrameProps) {
  const [frameSize, setFrameSize] = useState({ width: 340, height: 500 });

  const onFrameLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setFrameSize((prev) =>
        Math.abs(prev.width - width) > 2 || Math.abs(prev.height - height) > 2
          ? { width, height }
          : prev,
      );
    }
  }, []);

  // poster-wanted.png (640x900) places its inner double sepia border at x=40 (6.25%) and corner
  // brackets to x=54 (8.44%), y=40..54 (4.5..6%). Proportional insets guarantee content never
  // crosses the drawn frame at any mobile, tablet, or desktop web aspect ratio.
  const safeInsets: ViewStyle = {
    paddingHorizontal: Math.max(20, Math.round(frameSize.width * 0.09)),
    paddingTop: Math.max(14, Math.round(frameSize.height * 0.052)),
    paddingBottom: Math.max(16, Math.round(frameSize.height * 0.058)),
  };

  return (
    <View style={[styles.frameRoot, style]} onLayout={onFrameLayout}>
      <Image
        source={ART_WANTED.posterSheet}
        fadeDuration={0}
        resizeMode="stretch"
        style={[StyleSheet.absoluteFill, styles.fullImage, dimmed && styles.sheetDimmed]}
      />
      <View style={[styles.frameContent, safeInsets, contentStyle]}>{children}</View>
      {showPin ? <Image source={ART_WANTED.pin} fadeDuration={0} style={styles.pin} /> : null}
    </View>
  );
}

export interface BlitzWantedPosterProps {
  token: BlitzToken;
  index: number;
  total: number;
  formatUsd: (value: number) => string;
  formatPct: (pct: number) => string;
  truncateAddr: (address: string) => string;
  showPin?: boolean;
  dimmed?: boolean;
  /** Compact mode automatically trims vertical gaps on shorter displays while keeping the mugshot. */
  compact?: boolean;
}

/**
 * Authentic One Piece wanted-poster layout for a Blitz token:
 * WANTED header -> framed vintage mugshot -> PUMP OR DUMP -> $SYMBOL ->
 * compact 2-column token dossier -> Berry-emblem bounty reward -> RUGRUSH micro-footer.
 */
export function BlitzWantedPoster({
  token,
  index,
  total,
  formatUsd,
  formatPct,
  truncateAddr,
  showPin = true,
  dimmed = false,
  compact = false,
}: BlitzWantedPosterProps) {
  const positive5m = token.price_change_5m >= 0;
  const cardNumber = `${String(index + 1).padStart(2, '0')}/${String(total).padStart(2, '0')}`;

  return (
    <WantedPosterFrame
      showPin={showPin}
      dimmed={dimmed}
      contentStyle={[styles.blitzContent, compact && styles.blitzContentCompact]}
    >
      {/* Classic bold WANTED masthead */}
      <View style={styles.masthead}>
        <Text
          style={[styles.wantedTitle, compact && styles.wantedTitleCompact]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          WANTED
        </Text>
        <Text style={styles.deckCounter}>{cardNumber}</Text>
      </View>

      {/* Framed Grand Line vintage mugshot */}
      <View style={[styles.mugshotOuter, compact && styles.mugshotOuterCompact]}>
        <View style={styles.mugshotInner}>
          <Image
            source={ART_WANTED.mugshotBg}
            fadeDuration={0}
            resizeMode="cover"
            style={[StyleSheet.absoluteFill, styles.fullImage]}
          />
          <TokenMugshot token={token} compact={compact} />
        </View>
      </View>

      {/* Classic DEAD OR ALIVE cadence -> PUMP OR DUMP */}
      <View style={styles.verdictBanner}>
        <View style={styles.bannerFlourish} />
        <Text style={[styles.verdictBannerText, compact && styles.verdictBannerTextCompact]}>
          PUMP OR DUMP
        </Text>
        <View style={styles.bannerFlourish} />
      </View>

      {/* Target identity */}
      <Text
        style={[styles.tokenSymbol, compact && styles.tokenSymbolCompact]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        ${token.symbol}
      </Text>
      <Text style={styles.tokenSub} numberOfLines={1}>
        {token.name} · {truncateAddr(token.token_address)}
      </Text>

      {/* Price & 5m change band */}
      <View style={[styles.priceBand, compact && styles.priceBandCompact]}>
        <Text
          style={[styles.priceValue, compact && styles.priceValueCompact]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {formatChartPrice(token.price_usd)}
        </Text>
        <Text
          style={[
            styles.priceDelta,
            { color: positive5m ? colors.emeraldInk : colors.strawHatRed },
          ]}
        >
          {formatPct(token.price_change_5m)} · 5m
        </Text>
      </View>

      {/* Compact 2-column token dossier so every stat + mugshot fits on every phone */}
      <View style={[styles.dossier, compact && styles.dossierCompact]}>
        <View style={styles.dossierRow}>
          <DossierCell label="LIQ" value={formatUsd(token.liquidity_usd)} compact={compact} />
          <View style={styles.dossierDivider} />
          <DossierCell
            label="5M B/S"
            value={`${token.buys_5m} / ${token.sells_5m}`}
            compact={compact}
          />
        </View>
        <View style={styles.dossierRow}>
          <DossierCell
            label="TOP 10"
            value={`${token.top_10_holders_pct.toFixed(1)}%`}
            compact={compact}
          />
          <View style={styles.dossierDivider} />
          <View style={styles.authorityCell}>
            <AuthorityPill label="MINT" revoked={token.mint_authority_revoked} />
            <AuthorityPill label="FRZ" revoked={token.freeze_authority_revoked} />
          </View>
        </View>
      </View>

      {/* One Piece Bounty row with hand-inked Berry-style currency emblem */}
      <View style={[styles.bountyRow, compact && styles.bountyRowCompact]}>
        <Image
          source={ART_WANTED.bountyEmblem}
          fadeDuration={0}
          resizeMode="contain"
          style={[styles.bountyEmblem, compact && styles.bountyEmblemCompact]}
        />
        <Text
          style={[styles.bountyAmount, compact && styles.bountyAmountCompact]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          0.095 SOL
        </Text>
      </View>

      {/* Classic MARINE-style micro-footer */}
      <View style={styles.marineFooter}>
        <Text style={styles.marineFinePrint} numberOfLines={1}>
          DEVNET BOUNTY · 60S CALL
        </Text>
        <Text style={styles.marineStamp}>RUGRUSH</Text>
      </View>
    </WantedPosterFrame>
  );
}

function TokenMugshot({ token, compact }: { token: BlitzToken; compact: boolean }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(token.image_url) && failedUrl !== token.image_url;
  return (
    <View style={[styles.mugshotBadge, compact && styles.mugshotBadgeCompact]}>
      {showImage && token.image_url ? (
        <Image
          source={{ uri: token.image_url }}
          style={styles.mugshotImage}
          onError={() => setFailedUrl(token.image_url)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Text style={[styles.mugshotInitial, compact && styles.mugshotInitialCompact]}>
          {(token.symbol.trim()[0] ?? '?').toUpperCase()}
        </Text>
      )}
    </View>
  );
}

function DossierCell({
  label,
  value,
  compact = false,
}: {
  label: string;
  value: string;
  compact?: boolean;
}) {
  return (
    <View style={styles.dossierCell}>
      <Text style={[styles.dossierLabel, compact && styles.dossierLabelCompact]}>{label}</Text>
      <Text
        style={[styles.dossierValue, compact && styles.dossierValueCompact]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>
    </View>
  );
}

function AuthorityPill({ label, revoked }: { label: string; revoked: boolean }) {
  return (
    <View
      style={styles.authPill}
      accessible
      accessibilityLabel={`${label} authority ${revoked ? 'revoked' : 'active'}`}
    >
      <View
        style={[
          styles.authDot,
          { backgroundColor: revoked ? colors.emeraldInk : colors.strawHatRed },
        ]}
      >
        <Text style={styles.authGlyph}>{revoked ? '✓' : '!'}</Text>
      </View>
      <Text style={styles.authLabel}>{label}</Text>
    </View>
  );
}

export interface WantedDeckFxProps {
  /** Deck width in dp so sprites scale cleanly to the poster stage. */
  width: number;
  wind: { seq: number; side: 1 | -1 } | null;
  slamSeq: number;
  speedlinesSeq: number;
}

/**
 * Hand-drawn cel-shaded FX overlay for the Wanted Poster deck:
 * - `fxWindGust` sweeps across in the direction the skipped poster blows away
 * - `fxPosterSlam` bursts at the top pin when the next poster settles in
 * - `fxSpeedlinesBurst` flashes manga action lines on PUMP / DUMP launch
 */
export function WantedDeckFx({ width, wind, slamSeq, speedlinesSeq }: WantedDeckFxProps) {
  const [doneWind, setDoneWind] = useState<number | null>(null);
  const [doneSlam, setDoneSlam] = useState(0);
  const [doneSpeed, setDoneSpeed] = useState(0);

  const showWind = Boolean(wind && wind.seq !== doneWind);
  const showSlam = slamSeq > 0 && slamSeq !== doneSlam;
  const showSpeed = speedlinesSeq > 0 && speedlinesSeq !== doneSpeed;

  if (!showWind && !showSlam && !showSpeed) return null;

  const gustWidth = Math.max(260, Math.round(width * 1.16));
  const slamWidth = Math.max(200, Math.round(width * 0.78));
  const speedWidth = Math.max(300, Math.round(width * 1.18));

  return (
    <View pointerEvents="none" style={styles.fxOverlay}>
      {showSpeed ? (
        <View style={styles.fxCenter}>
          <Sprite
            key={`speed-${speedlinesSeq}`}
            name="fxSpeedlinesBurst"
            width={speedWidth}
            onEnd={() => setDoneSpeed(speedlinesSeq)}
          />
        </View>
      ) : null}

      {showSlam ? (
        <View style={styles.fxTopPin}>
          <Sprite
            key={`slam-${slamSeq}`}
            name="fxPosterSlam"
            width={slamWidth}
            onEnd={() => setDoneSlam(slamSeq)}
          />
        </View>
      ) : null}

      {showWind && wind ? (
        <View
          style={[
            styles.fxCenter,
            wind.side === -1 ? styles.flipX : undefined,
          ]}
        >
          <Sprite
            key={`wind-${wind.seq}`}
            name="fxWindGust"
            width={gustWidth}
            onEnd={() => setDoneWind(wind.seq)}
          />
        </View>
      ) : null}
    </View>
  );
}

const { colors, type, fonts } = pirateTheme;

const styles = StyleSheet.create({
  frameRoot: {
    flex: 1,
    position: 'relative',
  },
  fullImage: {
    width: '100%',
    height: '100%',
  },
  sheetDimmed: {
    opacity: 0.9,
  },
  frameContent: {
    flex: 1,
    overflow: 'hidden',
  },
  pin: {
    position: 'absolute',
    top: -5,
    alignSelf: 'center',
    width: 24,
    height: 24,
  },

  // ---- Blitz One Piece poster layout
  blitzContent: {
    justifyContent: 'space-between',
  },
  blitzContentCompact: {
    justifyContent: 'space-between',
  },
  masthead: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 3,
  },
  wantedTitle: {
    fontFamily: fonts.display,
    fontSize: 28,
    lineHeight: 32,
    letterSpacing: 4.4,
    color: colors.sepiaInk,
    textAlign: 'center',
    includeFontPadding: false,
  },
  wantedTitleCompact: {
    fontSize: 21,
    lineHeight: 24,
    letterSpacing: 3.4,
  },
  deckCounter: {
    position: 'absolute',
    right: 2,
    top: 3,
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 0.5,
    color: colors.sepiaMuted,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },

  // ---- Mugshot portrait frame
  mugshotOuter: {
    flex: 1,
    minHeight: 74,
    maxHeight: 250,
    borderWidth: 2.5,
    borderColor: colors.sepiaInk,
    backgroundColor: colors.parchmentEdge,
    padding: 3,
    marginBottom: 5,
  },
  mugshotOuterCompact: {
    minHeight: 48,
    maxHeight: 128,
    padding: 2,
    marginBottom: 3,
  },
  mugshotInner: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: colors.sepiaInk,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  mugshotBadge: {
    width: 82,
    height: 82,
    borderRadius: 41,
    borderWidth: 3,
    borderColor: colors.sepiaInk,
    backgroundColor: colors.parchment,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  mugshotBadgeCompact: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 2.5,
  },
  mugshotImage: {
    width: '100%',
    height: '100%',
  },
  mugshotInitial: {
    fontFamily: fonts.display,
    fontSize: 42,
    lineHeight: 48,
    color: colors.sepiaInk,
    includeFontPadding: false,
  },
  mugshotInitialCompact: {
    fontSize: 26,
    lineHeight: 30,
  },

  // ---- PUMP OR DUMP banner
  verdictBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 1,
  },
  bannerFlourish: {
    flex: 1,
    height: 2,
    backgroundColor: colors.sepiaInk,
    opacity: 0.72,
  },
  verdictBannerText: {
    fontFamily: fonts.hudBold,
    fontSize: 14,
    lineHeight: 17,
    letterSpacing: 3.2,
    color: colors.sepiaInk,
    includeFontPadding: false,
  },
  verdictBannerTextCompact: {
    fontSize: 11,
    lineHeight: 13,
    letterSpacing: 2.4,
  },

  // ---- Token title
  tokenSymbol: {
    fontFamily: fonts.display,
    fontSize: 26,
    lineHeight: 30,
    letterSpacing: 0.8,
    color: colors.sepiaInk,
    textAlign: 'center',
    includeFontPadding: false,
  },
  tokenSymbolCompact: {
    fontSize: 20,
    lineHeight: 23,
  },
  tokenSub: {
    ...type.caption,
    fontSize: 11,
    lineHeight: 14,
    color: colors.sepiaMuted,
    textAlign: 'center',
    marginBottom: 4,
    includeFontPadding: false,
  },

  // ---- Price & 5m delta
  priceBand: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingVertical: 4,
    borderTopWidth: 2,
    borderBottomWidth: 1.5,
    borderColor: colors.sepiaInk,
    marginBottom: 5,
  },
  priceBandCompact: {
    paddingVertical: 2,
    marginBottom: 3,
  },
  priceValue: {
    ...type.figure,
    fontSize: 25,
    lineHeight: 28,
    color: colors.sepiaInk,
    includeFontPadding: false,
  },
  priceValueCompact: {
    fontSize: 19,
    lineHeight: 22,
  },
  priceDelta: {
    ...type.value,
    fontSize: 16,
    lineHeight: 19,
    includeFontPadding: false,
  },

  // ---- 2-column compact dossier
  dossier: {
    gap: 4,
    marginBottom: 5,
  },
  dossierCompact: {
    gap: 2,
    marginBottom: 3,
  },
  dossierRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dossierCell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 4,
  },
  dossierDivider: {
    width: 1.5,
    height: 13,
    backgroundColor: colors.sepiaInk,
    opacity: 0.32,
    marginHorizontal: 8,
  },
  dossierLabel: {
    fontFamily: fonts.hud,
    fontSize: 11,
    lineHeight: 13,
    letterSpacing: 0.8,
    color: colors.sepiaMuted,
    includeFontPadding: false,
  },
  dossierLabelCompact: {
    fontSize: 10,
    lineHeight: 12,
  },
  dossierValue: {
    fontFamily: fonts.hudBold,
    fontSize: 14,
    lineHeight: 17,
    color: colors.sepiaInk,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  dossierValueCompact: {
    fontSize: 13,
    lineHeight: 15,
  },
  authorityCell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 7,
  },
  authPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  authDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  authGlyph: {
    fontFamily: fonts.hudBold,
    fontSize: 9,
    lineHeight: 11,
    color: colors.parchment,
    includeFontPadding: false,
  },
  authLabel: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 0.5,
    color: colors.sepiaInk,
    includeFontPadding: false,
  },

  // ---- One Piece Berry-style Bounty row
  bountyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderTopWidth: 2,
    borderBottomWidth: 1.5,
    borderColor: colors.sepiaInk,
    paddingVertical: 4,
    marginBottom: 3,
  },
  bountyRowCompact: {
    paddingVertical: 2,
    marginBottom: 2,
  },
  bountyEmblem: {
    width: 22,
    height: 22,
  },
  bountyEmblemCompact: {
    width: 17,
    height: 17,
  },
  bountyAmount: {
    fontFamily: fonts.display,
    fontSize: 24,
    lineHeight: 28,
    letterSpacing: 0.8,
    color: colors.strawHatRed,
    includeFontPadding: false,
  },
  bountyAmountCompact: {
    fontSize: 18,
    lineHeight: 21,
  },

  // ---- MARINE-style micro-footer
  marineFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  marineFinePrint: {
    fontFamily: fonts.hud,
    fontSize: 9,
    lineHeight: 11,
    letterSpacing: 0.7,
    color: colors.sepiaMuted,
    opacity: 0.82,
    includeFontPadding: false,
  },
  marineStamp: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 2,
    color: colors.sepiaInk,
    includeFontPadding: false,
  },

  // ---- Deck FX overlay
  fxOverlay: {
    ...StyleSheet.absoluteFill,
    overflow: 'visible',
  },
  fxCenter: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fxTopPin: {
    position: 'absolute',
    top: -42,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  flipX: {
    transform: [{ scaleX: -1 }],
  },
});
