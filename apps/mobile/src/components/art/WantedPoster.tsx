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

export interface PosterMetrics {
  width: number;
  height: number;
  /** Fluid scale factor derived from poster height (0.74 on compact phones .. 1.06 on tall screens). */
  scale: number;
}

export interface WantedPosterFrameProps {
  children: React.ReactNode | ((metrics: PosterMetrics) => React.ReactNode);
  /** Hide the top brass tack (e.g. for background stack sheets). */
  showPin?: boolean;
  /** Slight visual dimming for stacked posters behind the top card. */
  dimmed?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Weathered One Piece parchment bounty sheet backed by `poster-wanted.png`
 * (torn edges, tea stains, diagonal fold creases, and double sepia woodblock border).
 * Computes proportional safe insets from the actual rendered frame so content never
 * collides with the drawn border or corner brackets on any phone, tablet, or web viewport.
 */
export function WantedPosterFrame({
  children,
  showPin = true,
  dimmed = false,
  style,
  contentStyle,
}: WantedPosterFrameProps) {
  const [frameSize, setFrameSize] = useState({ width: 340, height: 460 });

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

  // poster-wanted.png (640x900) draws its inner double sepia border at x=40 (6.25%) and corner
  // brackets to x=54 (8.44%), y=54 (6.0%) top & bottom. Keep all content strictly inside.
  const safeInsets: ViewStyle = {
    paddingHorizontal: Math.max(22, Math.round(frameSize.width * 0.092)),
    paddingTop: Math.max(18, Math.round(frameSize.height * 0.062)),
    paddingBottom: Math.max(20, Math.round(frameSize.height * 0.066)),
  };

  const metrics: PosterMetrics = {
    width: frameSize.width,
    height: frameSize.height,
    scale: clamp(frameSize.height / 470, 0.74, 1.06),
  };

  return (
    <View style={[styles.frameRoot, style]} onLayout={onFrameLayout}>
      <Image
        source={ART_WANTED.posterSheet}
        fadeDuration={0}
        resizeMode="stretch"
        style={[StyleSheet.absoluteFill, styles.fullImage, dimmed && styles.sheetDimmed]}
      />
      <View style={[styles.frameContent, safeInsets, contentStyle]}>
        {typeof children === 'function' ? children(metrics) : children}
      </View>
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
  /** Kept for compatibility; layout now scales fluidly from actual rendered poster dimensions. */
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
}: BlitzWantedPosterProps) {
  const positive5m = token.price_change_5m >= 0;
  const cardNumber = `${String(index + 1).padStart(2, '0')}/${String(total).padStart(2, '0')}`;

  return (
    <WantedPosterFrame showPin={showPin} dimmed={dimmed} contentStyle={styles.blitzContent}>
      {({ scale }) => {
        const s = (n: number) => Math.round(n * scale);
        const wantedSize = s(28);
        const symbolSize = s(26);
        const priceSize = s(24);
        const bountySize = s(23);
        const emblemSize = s(21);
        const gapSm = Math.max(2, Math.round(4 * scale));

        return (
          <>
            {/* Classic bold WANTED masthead, inset away from top corner brackets */}
            <View style={[styles.masthead, { marginBottom: gapSm }]}>
              <Text
                style={[
                  styles.wantedTitle,
                  {
                    fontSize: wantedSize,
                    lineHeight: wantedSize + 3,
                    letterSpacing: Number((4.4 * scale).toFixed(1)),
                  },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                WANTED
              </Text>
              <Text style={styles.deckCounter}>{cardNumber}</Text>
            </View>

            {/* Framed Grand Line vintage mugshot */}
            <MugshotFrame token={token} marginBottom={gapSm} />

            {/* Classic DEAD OR ALIVE cadence -> PUMP OR DUMP */}
            <View style={[styles.verdictBanner, { marginBottom: Math.max(1, gapSm - 2) }]}>
              <View style={styles.bannerFlourish} />
              <Text
                style={[
                  styles.verdictBannerText,
                  {
                    fontSize: Math.max(11, s(14)),
                    lineHeight: Math.max(13, s(17)),
                    letterSpacing: Number((3.0 * scale).toFixed(1)),
                  },
                ]}
              >
                PUMP OR DUMP
              </Text>
              <View style={styles.bannerFlourish} />
            </View>

            {/* Target identity */}
            <View style={{ marginBottom: gapSm }}>
              <Text
                style={[
                  styles.tokenSymbol,
                  { fontSize: symbolSize, lineHeight: symbolSize + 3 },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                ${token.symbol}
              </Text>
              <Text style={styles.tokenSub} numberOfLines={1}>
                {token.name} · {truncateAddr(token.token_address)}
              </Text>
            </View>

            {/* Price & 5m change band */}
            <View
              style={[
                styles.priceBand,
                { paddingVertical: Math.max(2, s(4)), marginBottom: gapSm },
              ]}
            >
              <Text
                style={[
                  styles.priceValue,
                  { fontSize: priceSize, lineHeight: priceSize + 3 },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {formatChartPrice(token.price_usd)}
              </Text>
              <Text
                style={[
                  styles.priceDelta,
                  {
                    fontSize: Math.max(13, s(16)),
                    lineHeight: Math.max(16, s(19)),
                    color: positive5m ? colors.emeraldInk : colors.strawHatRed,
                  },
                ]}
              >
                {formatPct(token.price_change_5m)} · 5m
              </Text>
            </View>

            {/* Compact 2-column token dossier */}
            <View style={[styles.dossier, { gap: Math.max(2, s(4)), marginBottom: gapSm }]}>
              <View style={styles.dossierRow}>
                <DossierCell label="LIQ" value={formatUsd(token.liquidity_usd)} scale={scale} />
                <View style={styles.dossierDivider} />
                <DossierCell
                  label="5M B/S"
                  value={`${token.buys_5m} / ${token.sells_5m}`}
                  scale={scale}
                />
              </View>
              <View style={styles.dossierRow}>
                <DossierCell
                  label="TOP 10"
                  value={`${token.top_10_holders_pct.toFixed(1)}%`}
                  scale={scale}
                />
                <View style={styles.dossierDivider} />
                <View style={styles.authorityCell}>
                  <AuthorityPill label="MINT" revoked={token.mint_authority_revoked} />
                  <AuthorityPill label="FRZ" revoked={token.freeze_authority_revoked} />
                </View>
              </View>
            </View>

            {/* One Piece Bounty row with hand-inked Berry-style currency emblem */}
            <View
              style={[
                styles.bountyRow,
                { paddingVertical: Math.max(2, s(4)), marginBottom: Math.max(2, gapSm - 1) },
              ]}
            >
              <Image
                source={ART_WANTED.bountyEmblem}
                fadeDuration={0}
                resizeMode="contain"
                style={{ width: emblemSize, height: emblemSize }}
              />
              <Text
                style={[
                  styles.bountyAmount,
                  { fontSize: bountySize, lineHeight: bountySize + 3 },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                0.095 SOL
              </Text>
            </View>

            {/* Classic MARINE-style micro-footer, inset cleanly inside lower corner brackets */}
            <View style={styles.marineFooter}>
              <Text style={styles.marineFinePrint} numberOfLines={1}>
                DEVNET BOUNTY · 60S CALL
              </Text>
              <Text style={styles.marineStamp}>RUGRUSH</Text>
            </View>
          </>
        );
      }}
    </WantedPosterFrame>
  );
}

/**
 * Framed Grand Line mugshot whose circular token portrait scales dynamically from the real
 * rendered height of the frame, so the circle always has clean sky & cloud breathing room.
 */
function MugshotFrame({ token, marginBottom }: { token: BlitzToken; marginBottom: number }) {
  const [innerHeight, setInnerHeight] = useState(96);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(token.image_url) && failedUrl !== token.image_url;

  const onInnerLayout = useCallback((event: LayoutChangeEvent) => {
    const h = event.nativeEvent.layout.height;
    if (h > 0) {
      setInnerHeight((prev) => (Math.abs(prev - h) > 2 ? h : prev));
    }
  }, []);

  const badgeSize = clamp(Math.round(innerHeight * 0.72), 38, 86);
  const initialSize = Math.round(badgeSize * 0.52);

  return (
    <View style={[styles.mugshotOuter, { marginBottom }]}>
      <View style={styles.mugshotInner} onLayout={onInnerLayout}>
        <Image
          source={ART_WANTED.mugshotBg}
          fadeDuration={0}
          resizeMode="cover"
          style={[StyleSheet.absoluteFill, styles.fullImage]}
        />
        <View
          style={[
            styles.mugshotBadge,
            {
              width: badgeSize,
              height: badgeSize,
              borderRadius: badgeSize / 2,
              borderWidth: badgeSize >= 60 ? 3 : 2,
            },
          ]}
        >
          {showImage && token.image_url ? (
            <Image
              source={{ uri: token.image_url }}
              style={styles.mugshotImage}
              onError={() => setFailedUrl(token.image_url)}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <Text
              style={[
                styles.mugshotInitial,
                { fontSize: initialSize, lineHeight: initialSize + 4 },
              ]}
            >
              {(token.symbol.trim()[0] ?? '?').toUpperCase()}
            </Text>
          )}
        </View>
      </View>
    </View>
  );
}

function DossierCell({
  label,
  value,
  scale,
}: {
  label: string;
  value: string;
  scale: number;
}) {
  const valueSize = Math.max(12, Math.round(14.5 * scale));
  return (
    <View style={styles.dossierCell}>
      <Text style={styles.dossierLabel}>{label}</Text>
      <Text
        style={[styles.dossierValue, { fontSize: valueSize, lineHeight: valueSize + 3 }]}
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
 * - `fxWindGust` sweeps across in the direction the poster flies away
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

  const gustWidth = Math.max(260, Math.round(width * 1.18));
  const slamWidth = Math.max(200, Math.round(width * 0.78));
  const speedWidth = Math.max(300, Math.round(width * 1.2));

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
        <View style={[styles.fxCenter, wind.side === -1 ? styles.flipX : undefined]}>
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
  masthead: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  wantedTitle: {
    fontFamily: fonts.display,
    color: colors.sepiaInk,
    textAlign: 'center',
    includeFontPadding: false,
  },
  deckCounter: {
    position: 'absolute',
    right: 8,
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
    minHeight: 54,
    maxHeight: 250,
    borderWidth: 2.5,
    borderColor: colors.sepiaInk,
    backgroundColor: colors.parchmentEdge,
    padding: 2.5,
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
    borderColor: colors.sepiaInk,
    backgroundColor: colors.parchment,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  mugshotImage: {
    width: '100%',
    height: '100%',
  },
  mugshotInitial: {
    fontFamily: fonts.display,
    color: colors.sepiaInk,
    includeFontPadding: false,
  },

  // ---- PUMP OR DUMP banner
  verdictBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  bannerFlourish: {
    flex: 1,
    height: 2,
    backgroundColor: colors.sepiaInk,
    opacity: 0.72,
  },
  verdictBannerText: {
    fontFamily: fonts.hudBold,
    color: colors.sepiaInk,
    includeFontPadding: false,
  },

  // ---- Token title
  tokenSymbol: {
    fontFamily: fonts.display,
    letterSpacing: 0.8,
    color: colors.sepiaInk,
    textAlign: 'center',
    includeFontPadding: false,
  },
  tokenSub: {
    ...type.caption,
    fontSize: 11,
    lineHeight: 14,
    color: colors.sepiaMuted,
    textAlign: 'center',
    includeFontPadding: false,
  },

  // ---- Price & 5m delta
  priceBand: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    borderTopWidth: 2,
    borderBottomWidth: 1.5,
    borderColor: colors.sepiaInk,
  },
  priceValue: {
    ...type.figure,
    color: colors.sepiaInk,
    includeFontPadding: false,
  },
  priceDelta: {
    ...type.value,
    includeFontPadding: false,
  },

  // ---- 2-column compact dossier
  dossier: {},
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
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 0.8,
    color: colors.sepiaMuted,
    includeFontPadding: false,
  },
  dossierValue: {
    fontFamily: fonts.hudBold,
    color: colors.sepiaInk,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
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
  },
  bountyAmount: {
    fontFamily: fonts.display,
    letterSpacing: 0.8,
    color: colors.strawHatRed,
    includeFontPadding: false,
  },

  // ---- MARINE-style micro-footer, safely inset from lower corner ornaments
  marineFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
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
