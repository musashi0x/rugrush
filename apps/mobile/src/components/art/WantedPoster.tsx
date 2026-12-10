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
  /** Fluid scale factor derived from poster height (0.76 on compact phones .. 1.08 on tall screens). */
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

  // Raw kraft parchment margins: keep ink safely inside the torn outer edges & bottom drop shadow
  const safeInsets: ViewStyle = {
    paddingHorizontal: Math.max(20, Math.round(frameSize.width * 0.076)),
    paddingTop: Math.max(14, Math.round(frameSize.height * 0.044)),
    paddingBottom: Math.max(24, Math.round(frameSize.height * 0.068)),
  };

  const metrics: PosterMetrics = {
    width: frameSize.width,
    height: frameSize.height,
    scale: clamp(frameSize.height / 470, 0.76, 1.08),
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
 * Authentic One Piece wanted-poster layout for a Blitz token, restructured into 3 scannable tiers:
 * 1. Woodblock WANTED masthead + deck counter stamp
 * 2. Framed Grand Line portrait with corner risk stamp, Rug Hunter bonus stamp & live price ticker
 * 3. Compact PUMP OR DUMP sub-banner, $SYMBOL identity, meaningful Berry bounty, 5m Buy/Sell
 *    pressure bar + 3-column stat grid, and a clean 1-line Marine footer well inside the torn edge.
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
        const titleH = clamp(s(40), 28, 48);
        const subH = clamp(s(16), 12, 20);
        const symbolSize = clamp(s(26), 20, 30);
        const bountySize = clamp(s(22), 18, 25);
        const emblemSize = clamp(s(20), 16, 24);
        const marineH = clamp(s(15), 12, 18);
        const mugshotMaxH = clamp(s(168), 112, 186);
        const gap = Math.max(2, Math.round(4 * scale));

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

            {/* 2. Framed portrait with risk verdict, Rug Hunter stamp, and price/5m caption bar */}
            <MugshotFrame
              token={token}
              formatPct={formatPct}
              risk={risk}
              maxHeight={mugshotMaxH}
              marginBottom={gap}
              rugHunterEligible={rugHunterEligible}
            />

            {/* 3a. Compact PUMP OR DUMP serif cadence */}
            <View style={[styles.subWrap, { marginBottom: Math.max(1, gap - 2) }]}>
              <Image
                source={ART_WANTED.wantedSub}
                fadeDuration={0}
                resizeMode="contain"
                style={[styles.wantedSubArt, { height: subH }]}
              />
            </View>

            {/* 3b. Target identity */}
            <View style={[styles.identityWrap, { marginBottom: Math.max(1, gap - 1) }]}>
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

            {/* 3d. Scannable vintage trading intel: 5m Buy/Sell pressure bar + 3-col stat grid */}
            <View style={[styles.intelPanel, { marginBottom: gap }]}>
              <View style={styles.flowSection}>
                <View style={styles.flowLabelRow}>
                  <Text style={styles.flowBuyText} numberOfLines={1}>
                    ▲ {token.buys_5m}B ({flow.buyPct}%)
                  </Text>
                  <Text style={styles.flowCenterText} numberOfLines={1}>
                    5M FLOW
                  </Text>
                  <Text style={styles.flowSellText} numberOfLines={1}>
                    ({flow.sellPct}%) {token.sells_5m}S ▼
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

            {/* 3e. Clean 1-line Marine footer safely above the torn parchment bottom */}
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
 * Framed Grand Line portrait photograph — anchors the token avatar with corner risk/bonus
 * stamps and a high-contrast caption plate for live price & 5m momentum.
 */
function MugshotFrame({
  token,
  formatPct,
  risk,
  maxHeight,
  marginBottom,
  rugHunterEligible = false,
}: {
  token: BlitzToken;
  formatPct: (pct: number) => string;
  risk: { level: PosterRiskLevel; label: string };
  maxHeight: number;
  marginBottom: number;
  rugHunterEligible?: boolean;
}) {
  const [innerHeight, setInnerHeight] = useState(124);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(token.image_url) && failedUrl !== token.image_url;
  const positive5m = token.price_change_5m >= 0;

  const onInnerLayout = useCallback((event: LayoutChangeEvent) => {
    const h = event.nativeEvent.layout.height;
    if (h > 0) {
      setInnerHeight((prev) => (Math.abs(prev - h) > 2 ? h : prev));
    }
  }, []);

  const badgeSize = clamp(Math.round(innerHeight * 0.56), 46, 82);
  const initialSize = Math.round(badgeSize * 0.52);

  const riskColor =
    risk.level === 'HIGH'
      ? VINTAGE_CRIMSON
      : risk.level === 'MEDIUM'
        ? VINTAGE_AMBER
        : VINTAGE_EMERALD;

  return (
    <View style={[styles.mugshotFrame, { maxHeight, marginBottom }]}>
      <View style={styles.mugshotInner} onLayout={onInnerLayout}>
        <Image
          source={ART_WANTED.mugshotBg}
          fadeDuration={0}
          resizeMode="cover"
          style={[StyleSheet.absoluteFill, styles.fullImage]}
        />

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

        {/* Centered circular token portrait, lifted slightly above the price caption bar */}
        <View
          style={[
            styles.mugshotBadge,
            {
              width: badgeSize,
              height: badgeSize,
              borderRadius: badgeSize / 2,
              borderWidth: badgeSize >= 60 ? 3 : 2.5,
              marginBottom: 18,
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

        {/* High-contrast bottom caption plate: live price + 5m change */}
        <View pointerEvents="none" style={styles.pricePlate}>
          <Text style={styles.pricePlatePrice} numberOfLines={1}>
            {formatChartPrice(token.price_usd)}
          </Text>
          <View
            style={[
              styles.priceDeltaPill,
              positive5m ? styles.priceDeltaPillUp : styles.priceDeltaPillDown,
            ]}
          >
            <Text
              style={[
                styles.priceDeltaText,
                {
                  color: positive5m
                    ? pirateTheme.colors.seaDevilEmerald
                    : pirateTheme.colors.krakenCrimson,
                },
              ]}
              numberOfLines={1}
            >
              {positive5m ? '▲' : '▼'} {formatPct(token.price_change_5m)} (5M)
            </Text>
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
      {label}
      {revoked ? '✓' : '!'}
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

const { fonts, colors } = pirateTheme;
const ONE_PIECE_INK = '#331F12';
const ONE_PIECE_MUTED = '#66482B';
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
    top: 2,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: 'rgba(102, 72, 43, 0.36)',
    backgroundColor: 'rgba(244, 226, 184, 0.65)',
  },
  deckCounter: {
    fontFamily: fonts.hudBold,
    fontSize: 9.5,
    lineHeight: 11,
    letterSpacing: 0.5,
    color: ONE_PIECE_INK,
    opacity: 0.82,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },

  // ---- Tier 2: Framed Grand Line Mugshot + Badges + Price Caption Plate
  mugshotFrame: {
    flex: 1,
    minHeight: 94,
    borderWidth: 3,
    borderColor: ONE_PIECE_INK,
    backgroundColor: '#D6B882',
    padding: 2,
  },
  mugshotInner: {
    flex: 1,
    borderWidth: 1,
    borderColor: 'rgba(51, 31, 18, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  cornerStamp: {
    position: 'absolute',
    top: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1.5,
    backgroundColor: 'rgba(244, 226, 184, 0.94)',
  },
  riskStampPos: {
    left: 6,
    transform: [{ rotate: '-1.5deg' }],
  },
  rugHunterStampPos: {
    right: 6,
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
    fontSize: 9.5,
    lineHeight: 12,
    letterSpacing: 0.6,
    includeFontPadding: false,
  },
  mugshotBadge: {
    borderColor: ONE_PIECE_INK,
    backgroundColor: '#EBD6A8',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowColor: ONE_PIECE_INK,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 2,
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
  pricePlate: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 9,
    paddingVertical: 4,
    backgroundColor: 'rgba(34, 21, 13, 0.88)',
    borderTopWidth: 1.5,
    borderTopColor: ONE_PIECE_INK,
    gap: 6,
  },
  pricePlatePrice: {
    fontFamily: fonts.hudBold,
    fontSize: 15,
    lineHeight: 18,
    letterSpacing: 0.3,
    color: colors.ivory,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  priceDeltaPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 4,
    borderWidth: 1,
  },
  priceDeltaPillUp: {
    borderColor: 'rgba(0, 229, 160, 0.45)',
    backgroundColor: 'rgba(0, 229, 160, 0.14)',
  },
  priceDeltaPillDown: {
    borderColor: 'rgba(255, 51, 88, 0.45)',
    backgroundColor: 'rgba(255, 51, 88, 0.16)',
  },
  priceDeltaText: {
    fontFamily: fonts.hudBold,
    fontSize: 11.5,
    lineHeight: 14,
    letterSpacing: 0.4,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },

  // ---- Tier 3: Sub-banner, Identity, Bounty & Trading Intel
  subWrap: {
    alignItems: 'center',
  },
  wantedSubArt: {
    width: '68%',
  },
  identityWrap: {
    alignItems: 'center',
  },
  tokenSymbol: {
    fontFamily: fonts.display,
    letterSpacing: 1.4,
    color: ONE_PIECE_INK,
    textAlign: 'center',
    includeFontPadding: false,
  },
  tokenSub: {
    fontFamily: fonts.body,
    fontSize: 10.5,
    lineHeight: 13,
    color: ONE_PIECE_MUTED,
    textAlign: 'center',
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
    letterSpacing: 1.1,
    color: ONE_PIECE_INK,
    includeFontPadding: false,
  },

  // ---- Vintage printed ledger panel (Buy/Sell flow bar + 3-col stat grid)
  intelPanel: {
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: 'rgba(51, 31, 18, 0.34)',
    backgroundColor: 'rgba(51, 31, 18, 0.065)',
    paddingHorizontal: 9,
    paddingVertical: 6,
    gap: 6,
  },
  flowSection: {
    gap: 3,
  },
  flowLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  flowBuyText: {
    fontFamily: fonts.hudBold,
    fontSize: 10.5,
    lineHeight: 13,
    color: VINTAGE_EMERALD,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  flowCenterText: {
    fontFamily: fonts.hudBold,
    fontSize: 9,
    lineHeight: 11,
    letterSpacing: 0.9,
    color: ONE_PIECE_MUTED,
    opacity: 0.8,
    includeFontPadding: false,
  },
  flowSellText: {
    fontFamily: fonts.hudBold,
    fontSize: 10.5,
    lineHeight: 13,
    color: VINTAGE_CRIMSON,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  flowBarTrack: {
    position: 'relative',
    height: 7,
    flexDirection: 'row',
    borderRadius: 4,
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
    paddingTop: 5,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 1,
  },
  statCellAuth: {
    flex: 1.25,
  },
  statDivider: {
    width: 1,
    height: 22,
    backgroundColor: 'rgba(51, 31, 18, 0.22)',
  },
  statLabel: {
    fontFamily: fonts.hudBold,
    fontSize: 8.5,
    lineHeight: 10,
    letterSpacing: 0.7,
    color: ONE_PIECE_MUTED,
    opacity: 0.85,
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
    gap: 5,
  },
  vintageAuth: {
    fontFamily: fonts.hudBold,
    fontSize: 11.5,
    lineHeight: 15,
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
    fontSize: 8.5,
    lineHeight: 10,
    letterSpacing: 0.6,
    color: ONE_PIECE_MUTED,
    opacity: 0.82,
    includeFontPadding: false,
  },
  marineStampArt: {
    width: 74,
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
