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

  // Raw kraft parchment margins: keep ink safely inside the torn outer edge & shadow rim
  const safeInsets: ViewStyle = {
    paddingHorizontal: Math.max(18, Math.round(frameSize.width * 0.072)),
    paddingTop: Math.max(14, Math.round(frameSize.height * 0.044)),
    paddingBottom: Math.max(12, Math.round(frameSize.height * 0.038)),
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
  /** Highlights that calling DUMP on this flagged token earns +50% Rug Hunter Bonus points. */
  rugHunterEligible?: boolean;
  /** Selected round duration displayed in the classic Marine fine print. */
  durationSeconds?: number;
  /** Kept for compatibility; layout scales fluidly from actual rendered poster dimensions. */
  compact?: boolean;
}

/**
 * Authentic One Piece wanted-poster layout for a Blitz token:
 * Edge-to-edge woodblock Roman-serif WANTED -> generous framed Grand Line portrait photo ->
 * Roman-serif PUMP OR DUMP -> bold $SYMBOL -> dark-sepia Berry bounty (`฿ 0.095 SOL -`) ->
 * subtle vintage-ink token intel strip -> 2-line fine print + MARINE-style RUGRUSH stamp.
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
  rugHunterEligible = false,
  durationSeconds = 60,
}: BlitzWantedPosterProps) {
  const positive5m = token.price_change_5m >= 0;
  const highWhaleRisk = token.top_10_holders_pct > 50;
  const cardNumber = `${String(index + 1).padStart(2, '0')}/${String(total).padStart(2, '0')}`;

  return (
    <WantedPosterFrame showPin={showPin} dimmed={dimmed} contentStyle={styles.blitzContent}>
      {({ scale }) => {
        const s = (n: number) => Math.round(n * scale);
        const titleH = clamp(s(48), 34, 58);
        const subH = clamp(s(22), 16, 26);
        const symbolSize = clamp(s(28), 22, 32);
        const bountySize = clamp(s(24), 19, 28);
        const emblemSize = clamp(s(22), 18, 26);
        const marineH = clamp(s(17), 13, 20);
        const gap = Math.max(2, Math.round(4 * scale));

        return (
          <>
            {/* 1. Edge-to-edge classic One Piece woodblock WANTED masthead */}
            <View style={[styles.masthead, { marginBottom: gap }]}>
              <Image
                source={ART_WANTED.wantedTitle}
                fadeDuration={0}
                resizeMode="contain"
                style={[styles.wantedTitleArt, { height: titleH }]}
              />
              <Text style={styles.deckCounter}>{cardNumber}</Text>
            </View>

            {/* 2. Generous framed One Piece portrait photograph (only rectangular box on the poster) */}
            <MugshotFrame
              token={token}
              marginBottom={gap + 1}
              rugHunterEligible={rugHunterEligible}
            />

            {/* 3. Classic Roman-serif DEAD OR ALIVE cadence -> PUMP OR DUMP */}
            <View style={[styles.subWrap, { marginBottom: Math.max(1, gap - 2) }]}>
              <Image
                source={ART_WANTED.wantedSub}
                fadeDuration={0}
                resizeMode="contain"
                style={[styles.wantedSubArt, { height: subH }]}
              />
            </View>

            {/* 4. Target name printed bold directly onto the kraft paper */}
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

            {/* 5. Iconic One Piece Bounty row: dark sepia woodblock Berry symbol + reward + trailing dash */}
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
                  { fontSize: bountySize, lineHeight: bountySize + 3 },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {practiceMode ? '0 SOL DEMO —' : '0.095 SOL —'}
              </Text>
            </View>

            {/* 6. Subtle vintage-ink bounty intel (replaces heavy fintech table lines) */}
            <View style={[styles.intelStrip, { marginBottom: gap }]}>
              <View style={styles.intelRow}>
                <Text style={styles.intelPrice} numberOfLines={1}>
                  {formatChartPrice(token.price_usd)}
                </Text>
                <Text
                  style={[
                    styles.intelDelta,
                    { color: positive5m ? VINTAGE_EMERALD : VINTAGE_CRIMSON },
                  ]}
                  numberOfLines={1}
                >
                  {formatPct(token.price_change_5m)} (5m)
                </Text>
                <Text style={styles.intelDot}>·</Text>
                <Text style={styles.intelStat} numberOfLines={1}>
                  LIQ {formatUsd(token.liquidity_usd)}
                </Text>
              </View>

              <View style={styles.intelRow}>
                <Text style={styles.intelStat} numberOfLines={1}>
                  5M {token.buys_5m}B/{token.sells_5m}S
                </Text>
                <Text style={styles.intelDot}>·</Text>
                <Text
                  style={[
                    styles.intelStat,
                    highWhaleRisk && { color: VINTAGE_CRIMSON },
                  ]}
                  numberOfLines={1}
                >
                  T10 {token.top_10_holders_pct.toFixed(0)}%{highWhaleRisk ? ' !' : ''}
                </Text>
                <Text style={styles.intelDot}>·</Text>
                <VintageAuthMark label="MINT" revoked={token.mint_authority_revoked} />
                <VintageAuthMark label="FRZ" revoked={token.freeze_authority_revoked} />
              </View>
            </View>

            {/* 7. Classic One Piece bottom footer: 2-line fine print left + MARINE-style RUGRUSH stamp right */}
            <View style={styles.marineFooter}>
              <View style={styles.finePrintCol}>
                <Text style={styles.marineFinePrint} numberOfLines={1}>
                  KONO BOUNTY WA SOLANA DEVNET {durationSeconds}S CALL DESU.
                </Text>
                <Text style={styles.marineFinePrint} numberOfLines={1}>
                  SETTLED ON-CHAIN · PLAY RESPONSIBLY ON GRAND LINE.
                </Text>
              </View>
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
 * Framed Grand Line portrait photograph — the focal centerpiece of a One Piece wanted poster.
 */
function MugshotFrame({
  token,
  marginBottom,
  rugHunterEligible = false,
}: {
  token: BlitzToken;
  marginBottom: number;
  rugHunterEligible?: boolean;
}) {
  const [innerHeight, setInnerHeight] = useState(130);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(token.image_url) && failedUrl !== token.image_url;

  const onInnerLayout = useCallback((event: LayoutChangeEvent) => {
    const h = event.nativeEvent.layout.height;
    if (h > 0) {
      setInnerHeight((prev) => (Math.abs(prev - h) > 2 ? h : prev));
    }
  }, []);

  const badgeSize = clamp(Math.round(innerHeight * 0.74), 48, 108);
  const initialSize = Math.round(badgeSize * 0.54);

  return (
    <View style={[styles.mugshotFrame, { marginBottom }]}>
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
              borderWidth: badgeSize >= 66 ? 3 : 2.5,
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
        {rugHunterEligible ? (
          <View pointerEvents="none" style={styles.rugHunterStamp}>
            <Text style={styles.rugHunterStampText} numberOfLines={1}>
              RUG HUNTER · DUMP +50% PTS
            </Text>
          </View>
        ) : null}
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
const ONE_PIECE_MUTED = '#66482B';
const VINTAGE_EMERALD = '#146B4C';
const VINTAGE_CRIMSON = '#A1231E';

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

  // ---- Blitz authentic One Piece anatomy
  blitzContent: {
    justifyContent: 'space-between',
  },
  masthead: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  wantedTitleArt: {
    width: '94%',
  },
  deckCounter: {
    position: 'absolute',
    right: 0,
    top: -3,
    fontFamily: fonts.hudBold,
    fontSize: 9,
    lineHeight: 11,
    letterSpacing: 0.4,
    color: ONE_PIECE_MUTED,
    opacity: 0.78,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },

  // ---- Classic One Piece dark-umber framed portrait photograph
  mugshotFrame: {
    flex: 1,
    minHeight: 82,
    maxHeight: 270,
    borderWidth: 3.5,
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
  mugshotBadge: {
    borderColor: ONE_PIECE_INK,
    backgroundColor: '#EBD6A8',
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
  rugHunterStamp: {
    position: 'absolute',
    bottom: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: VINTAGE_CRIMSON,
    backgroundColor: 'rgba(244, 226, 184, 0.92)',
    transform: [{ rotate: '-2deg' }],
  },
  rugHunterStampText: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 13,
    letterSpacing: 0.7,
    color: VINTAGE_CRIMSON,
    includeFontPadding: false,
  },

  // ---- PUMP OR DUMP Roman serif banner
  subWrap: {
    alignItems: 'center',
  },
  wantedSubArt: {
    width: '80%',
  },

  // ---- Target name
  identityWrap: {
    alignItems: 'center',
  },
  tokenSymbol: {
    fontFamily: fonts.display,
    letterSpacing: 1.6,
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

  // ---- Iconic dark-sepia One Piece Bounty line
  bountyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  bountyAmount: {
    fontFamily: fonts.display,
    letterSpacing: 1.4,
    color: ONE_PIECE_INK,
    includeFontPadding: false,
  },

  // ---- Subtle vintage printed intel (no heavy fintech table boxes)
  intelStrip: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(51, 31, 18, 0.28)',
    paddingTop: 4,
    gap: 2,
  },
  intelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'nowrap',
    gap: 5,
  },
  intelPrice: {
    fontFamily: fonts.hudBold,
    fontSize: 13,
    lineHeight: 15,
    color: ONE_PIECE_INK,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  intelDelta: {
    fontFamily: fonts.hudBold,
    fontSize: 12.5,
    lineHeight: 15,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  intelStat: {
    fontFamily: fonts.hudBold,
    fontSize: 11.5,
    lineHeight: 14,
    letterSpacing: 0.3,
    color: ONE_PIECE_MUTED,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  intelDot: {
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 13,
    color: 'rgba(51, 31, 18, 0.45)',
    includeFontPadding: false,
  },
  vintageAuth: {
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.4,
    includeFontPadding: false,
  },

  // ---- Classic One Piece MARINE-style footer
  marineFooter: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 6,
  },
  finePrintCol: {
    flex: 1,
    gap: 1,
  },
  marineFinePrint: {
    fontFamily: fonts.hud,
    fontSize: 7.5,
    lineHeight: 9,
    letterSpacing: 0.3,
    color: ONE_PIECE_MUTED,
    opacity: 0.78,
    includeFontPadding: false,
  },
  marineStampArt: {
    width: 82,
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
