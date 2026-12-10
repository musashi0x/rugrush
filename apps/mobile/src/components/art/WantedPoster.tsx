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
  /** Fluid scale factor derived from poster height (0.74 on compact phones .. 1.08 on tall screens). */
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

type PosterRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

function getPosterRisk(token: BlitzToken): { level: PosterRiskLevel; label: string } {
  let flags = 0;
  if (!token.mint_authority_revoked) flags += 2;
  if (!token.freeze_authority_revoked) flags += 2;
  if (token.top_10_holders_pct > 50) flags += 2;
  else if (token.top_10_holders_pct > 35) flags += 1;
  if (token.liquidity_usd < 25_000) flags += 1;

  if (flags >= 3) return { level: 'HIGH', label: 'RUG RISK' };
  if (flags >= 1) return { level: 'MEDIUM', label: 'CAUTION' };
  return { level: 'LOW', label: 'CLEAN' };
}

function getPosterBuySellPct(buys: number, sells: number): { buyPct: number; sellPct: number } {
  const safeBuys = Number.isFinite(buys) && buys > 0 ? buys : 0;
  const safeSells = Number.isFinite(sells) && sells > 0 ? sells : 0;
  const total = safeBuys + safeSells;
  if (total === 0) return { buyPct: 50, sellPct: 50 };
  const buyPct = Math.round((safeBuys / total) * 100);
  return { buyPct, sellPct: 100 - buyPct };
}

/**
 * Weathered One Piece kraft-parchment bounty sheet backed by `poster-wanted.png`:
 * raw aged paper with torn edge nicks, stains, and fold creases (no outer box border,
 * matching Eiichiro Oda's bounty posters).
 */
export function WantedPosterFrame({
  children,
  showPin = true,
  dimmed = false,
  style,
  contentStyle,
}: WantedPosterFrameProps) {
  const [frameSize, setFrameSize] = useState({ width: 340, height: 420 });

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

  // Raw kraft parchment margins: keep ink safely inside the torn outer edges & bottom drop shadow
  const safeInsets: ViewStyle = {
    paddingHorizontal: Math.max(18, Math.round(frameSize.width * 0.072)),
    paddingTop: Math.max(12, Math.round(frameSize.height * 0.04)),
    paddingBottom: Math.max(20, Math.round(frameSize.height * 0.056)),
  };

  const metrics: PosterMetrics = {
    width: frameSize.width,
    height: frameSize.height,
    scale: clamp(frameSize.height / 450, 0.74, 1.08),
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
  /** Dev-only 0-SOL practice mode label for the bounty line. */
  practiceMode?: boolean;
  /** Active Seeker SGT bounty multiplier (1x or 2x), reflected in practice bounty points. */
  seekerMultiplier?: 1 | 2;
  /** Highlights that calling DUMP on this flagged token earns +50% Rug Hunter Bonus points. */
  rugHunterEligible?: boolean;
  /** Selected round duration displayed in the footer. */
  durationSeconds?: number;
  /** Kept for compatibility; layout scales fluidly from actual rendered poster dimensions. */
  compact?: boolean;
}

/**
 * Authentic One Piece wanted-poster layout for a Blitz token, structured into 3 balanced tiers:
 * 1. Woodblock WANTED masthead + deck counter stamp
 * 2. Hero framed portrait photograph with blurred token-color atmosphere, corner photo mounts,
 *    large cel-shaded token portrait, and clean corner risk/bonus stamps
 * 3. Compact PUMP OR DUMP cadence, split $SYMBOL + live price/5m row, meaningful Berry bounty,
 *    5m Buy/Sell pressure bar + 3-col stat grid, and a 1-line Marine footer well above the tear.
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
  practiceMode = false,
  seekerMultiplier = 1,
  rugHunterEligible = false,
  durationSeconds = 30,
}: BlitzWantedPosterProps) {
  const positive5m = token.price_change_5m >= 0;
  const highWhaleRisk = token.top_10_holders_pct > 50;
  const medWhaleRisk = token.top_10_holders_pct > 35 && !highWhaleRisk;
  const lowLiquidity = token.liquidity_usd < 25_000;
  const risk = getPosterRisk(token);
  const flow = getPosterBuySellPct(token.buys_5m, token.sells_5m);
  const cardNumber = `${String(index + 1).padStart(2, '0')}/${String(total).padStart(2, '0')}`;
  const practicePoints = 100 * seekerMultiplier;

  return (
    <WantedPosterFrame showPin={showPin} dimmed={dimmed} contentStyle={styles.blitzContent}>
      {({ scale }) => {
        const s = (n: number) => Math.round(n * scale);
        const titleH = clamp(s(36), 26, 44);
        const subH = clamp(s(16), 13, 19);
        const symbolSize = clamp(s(24), 19, 27);
        const priceSize = clamp(s(16), 14, 18);
        const bountySize = clamp(s(20), 17, 23);
        const emblemSize = clamp(s(18), 15, 22);
        const marineH = clamp(s(14), 11, 16);
        const gap = Math.max(2, Math.round(3.5 * scale));

        return (
          <>
            {/* 1. Woodblock WANTED masthead + crisp deck counter */}
            <View style={[styles.masthead, { marginBottom: gap }]}>
              <Image
                source={ART_WANTED.wantedTitle}
                fadeDuration={0}
                resizeMode="contain"
                style={[styles.wantedTitleArt, { height: titleH }]}
              />
              <View style={styles.deckCounterPill}>
                <Text style={styles.deckCounter}>{cardNumber}</Text>
              </View>
            </View>

            {/* 2. Unobstructed hero portrait photograph (full focal space for token artwork) */}
            <MugshotFrame
              token={token}
              risk={risk}
              marginBottom={gap}
              rugHunterEligible={rugHunterEligible}
            />

            {/* 3a. Compact PUMP OR DUMP serif cadence */}
            <View style={[styles.subWrap, { marginBottom: Math.max(1, gap - 1) }]}>
              <Image
                source={ART_WANTED.wantedSub}
                fadeDuration={0}
                resizeMode="contain"
                style={[styles.wantedSubArt, { height: subH }]}
              />
            </View>

            {/* 3b. Split identity + live price/5m row (keeps mugshot unobstructed & scannable) */}
            <View style={[styles.identityPriceRow, { marginBottom: gap }]}>
              <View style={styles.identityLeft}>
                <Text
                  style={[
                    styles.tokenSymbol,
                    { fontSize: symbolSize, lineHeight: symbolSize + 2 },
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

              <View style={styles.priceRight}>
                <Text
                  style={[
                    styles.livePriceText,
                    { fontSize: priceSize, lineHeight: priceSize + 2 },
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {formatChartPrice(token.price_usd)}
                </Text>
                <View
                  style={[
                    styles.deltaPill,
                    positive5m ? styles.deltaPillUp : styles.deltaPillDown,
                  ]}
                >
                  <Text
                    style={[
                      styles.deltaPillText,
                      { color: positive5m ? VINTAGE_EMERALD : VINTAGE_CRIMSON },
                    ]}
                    numberOfLines={1}
                  >
                    {positive5m ? '▲' : '▼'} {formatPct(token.price_change_5m)} (5M)
                  </Text>
                </View>
              </View>
            </View>

            {/* 3c. Meaningful One Piece Berry bounty: live SOL win payout or demo points reward */}
            <View style={[styles.bountyRow, { marginBottom: gap }]}>
              <Image
                source={ART_WANTED.bountyEmblem}
                fadeDuration={0}
                resizeMode="contain"
                style={{ width: emblemSize, height: emblemSize }}
              />
              <Text
                style={[
                  styles.bountyAmount,
                  { fontSize: bountySize, lineHeight: bountySize + 2 },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {practiceMode ? `+${practicePoints} PTS —` : '0.095 SOL —'}
              </Text>
            </View>

            {/* 3d. Compact vintage trading intel: 5m Buy/Sell pressure bar + 3-col stat grid */}
            <View style={[styles.intelPanel, { marginBottom: gap }]}>
              <View style={styles.flowSection}>
                <View style={styles.flowLabelRow}>
                  <Text
                    style={styles.flowBuyText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                  >
                    ▲ {token.buys_5m} BUY ({flow.buyPct}%)
                  </Text>
                  <Text style={styles.flowCenterText} numberOfLines={1}>
                    5M FLOW
                  </Text>
                  <Text
                    style={styles.flowSellText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                  >
                    ({flow.sellPct}%) {token.sells_5m} SELL ▼
                  </Text>
                </View>
                <View style={styles.flowBarTrack}>
                  <View style={[styles.flowBarBuy, { flex: Math.max(2, flow.buyPct) }]} />
                  <View style={[styles.flowBarSell, { flex: Math.max(2, flow.sellPct) }]} />
                  <View pointerEvents="none" style={styles.flowBarMidTick} />
                </View>
              </View>

              <View style={styles.statGrid}>
                <View style={styles.statCell}>
                  <Text style={styles.statLabel}>LIQUIDITY</Text>
                  <Text
                    style={[styles.statValue, lowLiquidity && { color: VINTAGE_CRIMSON }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {formatUsd(token.liquidity_usd)}
                  </Text>
                </View>

                <View style={styles.statDivider} />

                <View style={styles.statCell}>
                  <Text style={styles.statLabel}>TOP 10</Text>
                  <Text
                    style={[
                      styles.statValue,
                      highWhaleRisk
                        ? { color: VINTAGE_CRIMSON }
                        : medWhaleRisk
                          ? { color: VINTAGE_AMBER }
                          : undefined,
                    ]}
                    numberOfLines={1}
                  >
                    {token.top_10_holders_pct.toFixed(0)}%{highWhaleRisk ? ' !' : ''}
                  </Text>
                </View>

                <View style={styles.statDivider} />

                <View style={[styles.statCell, styles.statCellAuth]}>
                  <Text style={styles.statLabel}>SAFETY</Text>
                  <View style={styles.authInlineRow}>
                    <VintageAuthMark label="MINT" revoked={token.mint_authority_revoked} />
                    <VintageAuthMark label="FRZ" revoked={token.freeze_authority_revoked} />
                  </View>
                </View>
              </View>
            </View>

            {/* 3e. Clean 1-line Marine footer safely inside the torn parchment bottom */}
            <View style={styles.marineFooter}>
              <Text style={styles.marineFinePrint} numberOfLines={1}>
                {practiceMode
                  ? `PRACTICE · ${durationSeconds}S LIVE PRICE`
                  : `SOLANA DEVNET · ${durationSeconds}S CALL`}
              </Text>
              <Image
                source={ART_WANTED.wantedMarine}
                fadeDuration={0}
                resizeMode="contain"
                style={[styles.marineStampArt, { height: marineH }]}
              />
            </View>
          </>
        );
      }}
    </WantedPosterFrame>
  );
}

/**
 * Framed Grand Line portrait photograph — showcases the token artwork at generous scale
 * with a soft ambient color echo from the token image, vintage corner photo brackets,
 * a cel-shaded double-matted portrait frame, and unobtrusive corner risk/bonus stamps.
 */
function MugshotFrame({
  token,
  risk,
  marginBottom,
  rugHunterEligible = false,
}: {
  token: BlitzToken;
  risk: { level: PosterRiskLevel; label: string };
  marginBottom: number;
  rugHunterEligible?: boolean;
}) {
  const [innerSize, setInnerSize] = useState({ width: 260, height: 132 });
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(token.image_url) && failedUrl !== token.image_url;

  const onInnerLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setInnerSize((prev) =>
        Math.abs(prev.width - width) > 2 || Math.abs(prev.height - height) > 2
          ? { width, height }
          : prev,
      );
    }
  }, []);

  // Generous framed portrait sized to command the mugshot stage with crisp clarity
  const portraitSize = clamp(
    Math.round(Math.min(innerSize.height * 0.84, innerSize.width * 0.54)),
    76,
    138,
  );
  const portraitRadius = Math.round(portraitSize * 0.2);
  const initialSize = Math.round(portraitSize * 0.48);

  const riskColor =
    risk.level === 'HIGH'
      ? VINTAGE_CRIMSON
      : risk.level === 'MEDIUM'
        ? VINTAGE_AMBER
        : VINTAGE_EMERALD;

  return (
    <View style={[styles.mugshotFrame, { marginBottom }]}>
      <View style={styles.mugshotInner} onLayout={onInnerLayout}>
        {/* Vintage sepia clouds backdrop */}
        <Image
          source={ART_WANTED.mugshotBg}
          fadeDuration={0}
          resizeMode="cover"
          style={[StyleSheet.absoluteFill, styles.fullImage]}
        />

        {/* Soft blurred token-artwork echo fills the wide frame with cohesive color */}
        {showImage && token.image_url ? (
          <Image
            source={{ uri: token.image_url }}
            blurRadius={16}
            resizeMode="cover"
            style={[StyleSheet.absoluteFill, styles.mugshotAmbient]}
            accessibilityIgnoresInvertColors
          />
        ) : null}

        {/* Warm sepia print wash keeps the ambient backdrop unified with the kraft poster */}
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.mugshotWash]} />

        {/* Subtle vintage photo-mount corner brackets */}
        <View pointerEvents="none" style={[styles.photoCorner, styles.photoCornerTL]} />
        <View pointerEvents="none" style={[styles.photoCorner, styles.photoCornerTR]} />
        <View pointerEvents="none" style={[styles.photoCorner, styles.photoCornerBL]} />
        <View pointerEvents="none" style={[styles.photoCorner, styles.photoCornerBR]} />

        {/* Top-left vintage rubber stamp: risk verdict */}
        <View
          pointerEvents="none"
          style={[styles.cornerStamp, styles.riskStampPos, { borderColor: riskColor }]}
        >
          <View style={[styles.riskDot, { backgroundColor: riskColor }]} />
          <Text style={[styles.cornerStampText, { color: riskColor }]} numberOfLines={1}>
            {risk.label}
          </Text>
        </View>

        {/* Top-right stamp when DUMP pays +50% Rug Hunter bonus */}
        {rugHunterEligible ? (
          <View pointerEvents="none" style={[styles.cornerStamp, styles.rugHunterStampPos]}>
            <Text style={[styles.cornerStampText, { color: VINTAGE_CRIMSON }]} numberOfLines={1}>
              DUMP +50%
            </Text>
          </View>
        ) : null}

        {/* Hero cel-shaded framed token portrait with hard ink offset shadow */}
        <View style={styles.portraitWrap}>
          <View
            pointerEvents="none"
            style={[
              styles.portraitShadow,
              {
                width: portraitSize,
                height: portraitSize,
                borderRadius: portraitRadius,
              },
            ]}
          />
          <View
            style={[
              styles.portraitOuter,
              {
                width: portraitSize,
                height: portraitSize,
                borderRadius: portraitRadius,
              },
            ]}
          >
            <View
              style={[
                styles.portraitInner,
                { borderRadius: Math.max(8, portraitRadius - 4) },
              ]}
            >
              {showImage && token.image_url ? (
                <Image
                  source={{ uri: token.image_url }}
                  resizeMode="cover"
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
      </View>
    </View>
  );
}

function VintageAuthMark({ label, revoked }: { label: string; revoked: boolean }) {
  return (
    <Text
      style={[
        styles.vintageAuth,
        { color: revoked ? VINTAGE_EMERALD : VINTAGE_CRIMSON },
      ]}
      accessible
      accessibilityLabel={`${label} authority ${revoked ? 'revoked' : 'active'}`}
    >
      {label} {revoked ? '✓' : '!'}
    </Text>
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

const { fonts } = pirateTheme;
const ONE_PIECE_INK = '#331F12';
const ONE_PIECE_MUTED = '#52371E';
const VINTAGE_EMERALD = '#116B4A';
const VINTAGE_AMBER = '#9A5800';
const VINTAGE_CRIMSON = '#A81F1A';
const BAR_EMERALD = '#158C60';
const BAR_CRIMSON = '#C92B38';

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
    top: -6,
    alignSelf: 'center',
    width: 22,
    height: 22,
  },

  // ---- Tier 1: Masthead
  blitzContent: {
    justifyContent: 'space-between',
  },
  masthead: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  wantedTitleArt: {
    width: '84%',
  },
  deckCounterPill: {
    position: 'absolute',
    right: 0,
    top: 1,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: 'rgba(102, 72, 43, 0.36)',
    backgroundColor: 'rgba(244, 226, 184, 0.65)',
  },
  deckCounter: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 0.5,
    color: ONE_PIECE_INK,
    opacity: 1,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },

  // ---- Tier 2: Hero Grand Line Mugshot Photograph
  mugshotFrame: {
    flex: 1,
    minHeight: 118,
    maxHeight: 250,
    borderWidth: 3,
    borderColor: ONE_PIECE_INK,
    backgroundColor: '#D6B882',
    padding: 2.5,
  },
  mugshotInner: {
    flex: 1,
    borderWidth: 1,
    borderColor: 'rgba(51, 31, 18, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  mugshotAmbient: {
    width: '100%',
    height: '100%',
    opacity: 0.28,
    transform: [{ scale: 1.25 }],
  },
  mugshotWash: {
    backgroundColor: 'rgba(224, 196, 142, 0.24)',
  },
  photoCorner: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderColor: 'rgba(51, 31, 18, 0.42)',
  },
  photoCornerTL: {
    top: 5,
    left: 5,
    borderTopWidth: 2,
    borderLeftWidth: 2,
  },
  photoCornerTR: {
    top: 5,
    right: 5,
    borderTopWidth: 2,
    borderRightWidth: 2,
  },
  photoCornerBL: {
    bottom: 5,
    left: 5,
    borderBottomWidth: 2,
    borderLeftWidth: 2,
  },
  photoCornerBR: {
    bottom: 5,
    right: 5,
    borderBottomWidth: 2,
    borderRightWidth: 2,
  },
  cornerStamp: {
    position: 'absolute',
    top: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1.5,
    backgroundColor: 'rgba(244, 226, 184, 0.94)',
    zIndex: 2,
  },
  riskStampPos: {
    left: 7,
    transform: [{ rotate: '-1.5deg' }],
  },
  rugHunterStampPos: {
    right: 7,
    borderColor: VINTAGE_CRIMSON,
    transform: [{ rotate: '1.5deg' }],
  },
  riskDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  cornerStampText: {
    fontFamily: fonts.hudBold,
    fontSize: 10.5,
    lineHeight: 13,
    letterSpacing: 0.6,
    includeFontPadding: false,
  },
  portraitWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  portraitShadow: {
    position: 'absolute',
    top: 4,
    left: 4,
    backgroundColor: 'rgba(51, 31, 18, 0.34)',
  },
  portraitOuter: {
    borderWidth: 2.5,
    borderColor: ONE_PIECE_INK,
    backgroundColor: '#F6E7C1',
    padding: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  portraitInner: {
    width: '100%',
    height: '100%',
    borderWidth: 1,
    borderColor: 'rgba(51, 31, 18, 0.35)',
    backgroundColor: '#EFE0B8',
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
    color: ONE_PIECE_INK,
    includeFontPadding: false,
  },

  // ---- Tier 3: Sub-banner, Identity + Live Price, Bounty & Trading Intel
  subWrap: {
    alignItems: 'center',
  },
  wantedSubArt: {
    width: '68%',
  },
  identityPriceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  identityLeft: {
    flex: 1,
    alignItems: 'flex-start',
  },
  tokenSymbol: {
    fontFamily: fonts.display,
    letterSpacing: 1,
    color: ONE_PIECE_INK,
    includeFontPadding: false,
  },
  tokenSub: {
    fontFamily: fonts.bodyBold,
    fontSize: 11,
    lineHeight: 13.5,
    color: ONE_PIECE_MUTED,
    includeFontPadding: false,
  },
  priceRight: {
    alignItems: 'flex-end',
    gap: 2,
    flexShrink: 0,
  },
  livePriceText: {
    fontFamily: fonts.hudBold,
    letterSpacing: 0.2,
    color: ONE_PIECE_INK,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  deltaPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 4,
    borderWidth: 1.2,
  },
  deltaPillUp: {
    borderColor: 'rgba(17, 107, 74, 0.45)',
    backgroundColor: 'rgba(17, 107, 74, 0.12)',
  },
  deltaPillDown: {
    borderColor: 'rgba(168, 31, 26, 0.45)',
    backgroundColor: 'rgba(168, 31, 26, 0.12)',
  },
  deltaPillText: {
    fontFamily: fonts.hudBold,
    fontSize: 10.5,
    lineHeight: 13,
    letterSpacing: 0.3,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  bountyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  bountyAmount: {
    fontFamily: fonts.display,
    letterSpacing: 1,
    color: ONE_PIECE_INK,
    includeFontPadding: false,
  },

  // ---- Compact vintage printed ledger panel (Buy/Sell flow bar + 3-col stat grid)
  intelPanel: {
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: 'rgba(51, 31, 18, 0.34)',
    backgroundColor: 'rgba(51, 31, 18, 0.065)',
    paddingHorizontal: 8,
    paddingVertical: 5,
    gap: 4,
  },
  flowSection: {
    gap: 2.5,
  },
  flowLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  flowBuyText: {
    flexShrink: 1,
    fontFamily: fonts.hudBold,
    fontSize: 10.5,
    lineHeight: 13,
    color: VINTAGE_EMERALD,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  flowCenterText: {
    fontFamily: fonts.hudBold,
    fontSize: 9.5,
    lineHeight: 11.5,
    letterSpacing: 0.7,
    color: ONE_PIECE_MUTED,
    includeFontPadding: false,
  },
  flowSellText: {
    flexShrink: 1,
    fontFamily: fonts.hudBold,
    fontSize: 10.5,
    lineHeight: 13,
    color: VINTAGE_CRIMSON,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  flowBarTrack: {
    position: 'relative',
    height: 6,
    flexDirection: 'row',
    borderRadius: 3,
    borderWidth: 1.5,
    borderColor: ONE_PIECE_INK,
    backgroundColor: '#D6B882',
    overflow: 'hidden',
  },
  flowBarBuy: {
    backgroundColor: BAR_EMERALD,
  },
  flowBarSell: {
    backgroundColor: BAR_CRIMSON,
  },
  flowBarMidTick: {
    position: 'absolute',
    left: '50%',
    top: 0,
    bottom: 0,
    width: 1.5,
    marginLeft: -0.75,
    backgroundColor: 'rgba(244, 226, 184, 0.8)',
  },
  statGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: 'rgba(51, 31, 18, 0.18)',
    paddingTop: 4,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 0.5,
  },
  statCellAuth: {
    flex: 1.35,
  },
  statDivider: {
    width: 1,
    height: 20,
    backgroundColor: 'rgba(51, 31, 18, 0.22)',
  },
  statLabel: {
    fontFamily: fonts.hudBold,
    fontSize: 9.5,
    lineHeight: 11,
    letterSpacing: 0.6,
    color: ONE_PIECE_MUTED,
    includeFontPadding: false,
  },
  statValue: {
    fontFamily: fonts.hudBold,
    fontSize: 12.5,
    lineHeight: 15,
    color: ONE_PIECE_INK,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  authInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  vintageAuth: {
    fontFamily: fonts.hudBold,
    fontSize: 11.5,
    lineHeight: 14,
    letterSpacing: 0.2,
    includeFontPadding: false,
  },

  // ---- Clean 1-line Marine footer
  marineFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  marineFinePrint: {
    flex: 1,
    fontFamily: fonts.hudBold,
    fontSize: 9.5,
    lineHeight: 11.5,
    letterSpacing: 0.5,
    color: ONE_PIECE_MUTED,
    includeFontPadding: false,
  },
  marineStampArt: {
    width: 70,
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
