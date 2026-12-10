import React, { useEffect } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import sealArt from '../../assets/art/seal-verified.png';
import { ART_WANTED } from '../components/art/assets';
import { Sprite } from '../components/art/Sprite';
import { ChunkyButton } from '../components/ui/Buttons';
import { ScreenHeader } from '../components/ui/Hud';
import {
  IS_DEV_BUILD,
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { FAUCET_URL } from '../services/errors';
import { pirateTheme } from '../theme/pirateTheme';
import { formatSol } from '../utils/format';
import { SOLANA_CONSTANTS } from '../config/env';

const CONNECT_PHASE_LABEL = {
  idle: 'Connect wallet',
  nonce: 'Contacting server…',
  wallet: 'Approve in your wallet…',
  verify: 'Verifying signature…',
} as const;

export interface ConnectScreenProps {
  auth?: UseMwaAuthReturn;
}

function truncateWallet(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-6)}`;
}

function ConnectScreenContent({ auth }: { auth: UseMwaAuthReturn }) {
  const {
    user,
    walletAddress,
    isConnected,
    isRestoring,
    isConnecting,
    connectPhase,
    isTogglingSgt,
    hasSeekerSgt,
    debugSgtEnabled,
    practiceBlitzEnabled,
    error,
    solBalanceLamports,
    isRefreshingBalance,
    connectAndSignIn,
    cancelConnect,
    toggleDebugSgt,
    togglePracticeBlitz,
    refreshBalance,
    openFaucet,
    signOut,
    clearError,
  } = auth;

  // Balance can change outside the app (faucet, payouts): re-read it whenever this tab opens
  useEffect(() => {
    if (isConnected) void refreshBalance();
  }, [isConnected, refreshBalance]);

  const lowOnSol =
    solBalanceLamports !== null &&
    solBalanceLamports < SOLANA_CONSTANTS.BLITZ_MIN_BALANCE_LAMPORTS;

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {isConnected && walletAddress && user ? (
          <>
            <ScreenHeader title="Crew" />
            <View style={styles.poster}>
              <Image
                source={ART_WANTED.posterSheet}
                fadeDuration={0}
                resizeMode="stretch"
                style={[StyleSheet.absoluteFill, styles.posterSheet]}
              />
              <View style={styles.posterInner}>
                <Image
                  source={ART_WANTED.wantedTitle}
                  fadeDuration={0}
                  resizeMode="contain"
                  style={styles.posterMastheadArt}
                />
                <Text style={styles.posterKicker}>CAPTAIN · DEAD OR ALIVE</Text>
                <Text style={styles.posterWallet} numberOfLines={1} adjustsFontSizeToFit>
                  {truncateWallet(walletAddress)}
                </Text>
                {/* Selectable so it can be long-pressed and copied into the faucet */}
                <Text
                  style={styles.posterAddress}
                  selectable
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {walletAddress}
                </Text>

                <View style={styles.posterRule} />

                <View style={styles.balanceRow}>
                  <Sprite name="coinSpin" width={30} />
                  <Text style={[styles.balance, lowOnSol && styles.balanceLow]}>
                    {solBalanceLamports === null ? '—' : formatSol(solBalanceLamports)}
                  </Text>
                  <Text style={styles.balanceUnit}>SOL · Devnet</Text>
                  <View style={styles.grow} />
                  <Pressable
                    onPress={() => void refreshBalance()}
                    disabled={isRefreshingBalance}
                    hitSlop={12}
                    accessibilityRole="button"
                    accessibilityLabel="Refresh balance"
                  >
                    {isRefreshingBalance ? (
                      <Sprite name="helmSpin" width={24} />
                    ) : (
                      <Text style={styles.refreshGlyph}>↻</Text>
                    )}
                  </Pressable>
                </View>

                <View style={styles.statsRow}>
                  <Stat label="Bounty" value={`${user.total_points}`} withEmblem />
                  <View style={styles.statDivider} />
                  <Stat label="Streak" value={`${user.current_streak}`} />
                  <View style={styles.statDivider} />
                  <Stat label="Best" value={`${user.best_streak}`} />
                </View>

                <View style={styles.posterFooter}>
                  <Text style={styles.posterFinePrint}>SOLANA DEVNET</Text>
                  <Image
                    source={ART_WANTED.wantedMarine}
                    fadeDuration={0}
                    resizeMode="contain"
                    style={styles.posterMarineArt}
                  />
                </View>
              </View>
              <Image source={ART_WANTED.pin} fadeDuration={0} style={styles.pin} />
              <Image source={sealArt} fadeDuration={0} style={styles.seal} />
            </View>
          </>
        ) : (
          <View style={styles.hero}>
            <Sprite name="flagWave" width={132} />
            <Text style={styles.logo}>RugRush</Text>
            <Text style={styles.tagline}>Swipe memecoins. Dodge rugs.</Text>
          </View>
        )}

        {error ? (
          <Pressable
            onPress={clearError}
            style={styles.errorNote}
            accessibilityRole="button"
            accessibilityLabel={`${error}. Tap to dismiss`}
          >
            <Text style={styles.errorText}>{error}</Text>
            <Text style={styles.errorDismiss}>Dismiss</Text>
          </Pressable>
        ) : null}

        <View style={styles.settings}>
          <SettingRow
            title="Seeker perks"
            detail="Genesis Token holders earn double points and a free X-ray each session."
            trailing={
              <Text style={[styles.rowValue, hasSeekerSgt && styles.rowValueOn]}>
                {hasSeekerSgt ? '2× on' : 'Off'}
              </Text>
            }
          />
          <SettingRow
            title="Devnet perk override"
            detail="Switches the Seeker perks on for testing."
            trailing={
              <Switch
                value={debugSgtEnabled}
                onValueChange={(val) => void toggleDebugSgt(val)}
                disabled={isTogglingSgt}
                trackColor={{
                  false: pirateTheme.colors.hullHighlight,
                  true: pirateTheme.colors.seekerHakiViolet,
                }}
                thumbColor={
                  debugSgtEnabled ? pirateTheme.colors.treasureGold : pirateTheme.colors.slate
                }
                accessibilityLabel="Devnet perk override"
              />
            }
          />
          {IS_DEV_BUILD ? (
            <SettingRow
              title="Practice Blitz (0 SOL)"
              detail="Play full 60s Blitz rounds locally without Devnet SOL or wallet signing."
              trailing={
                <Switch
                  value={practiceBlitzEnabled}
                  onValueChange={(val) => void togglePracticeBlitz(val)}
                  trackColor={{
                    false: pirateTheme.colors.hullHighlight,
                    true: pirateTheme.colors.emeraldInk,
                  }}
                  thumbColor={
                    practiceBlitzEnabled
                      ? pirateTheme.colors.seaDevilEmerald
                      : pirateTheme.colors.slate
                  }
                  accessibilityLabel="Practice Blitz 0 SOL mode"
                />
              }
            />
          ) : null}
          <SettingRow
            title="Get Devnet SOL"
            detail={
              lowOnSol
                ? 'Your balance is below one 0.05 SOL wager. The faucet is free.'
                : `Free from ${FAUCET_URL.replace('https://', '')}. A Blitz wager costs 0.05 SOL.`
            }
            detailTone={lowOnSol ? 'warn' : 'muted'}
            onPress={() => void openFaucet()}
            accessibilityRole="link"
            trailing={<Text style={styles.rowChevron}>↗</Text>}
          />
          {isConnected ? (
            <SettingRow
              title="Sign out"
              destructive
              last
              onPress={() => void signOut()}
              accessibilityRole="button"
            />
          ) : null}
        </View>

        <Text style={styles.footnote}>Solana Devnet · Mobile Wallet Adapter</Text>
      </ScrollView>

      {/* Signing in is the one thing to do here until it is done: keep it under the thumb */}
      {!isConnected ? (
        <View style={styles.dock}>
          <Text style={styles.dockText}>
            {isRestoring
              ? 'Checking for a saved session…'
              : 'Sign in with your Solana wallet to place wagers and post a bounty.'}
          </Text>
          <ChunkyButton
            label={CONNECT_PHASE_LABEL[connectPhase]}
            onPress={() => void connectAndSignIn()}
            busy={isConnecting || isRestoring}
            accessibilityLabel="Connect Solana Wallet"
          />
          {connectPhase === 'wallet' ? (
            <Pressable
              onPress={cancelConnect}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Cancel sign in"
            >
              <Text style={styles.dockCancel}>Wallet not responding? Cancel</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Stat({
  label,
  value,
  withEmblem = false,
}: {
  label: string;
  value: string;
  withEmblem?: boolean;
}) {
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${label} ${value}`}>
      <Text style={styles.statLabel}>{label}</Text>
      <View style={styles.statValueRow}>
        {withEmblem ? (
          <Image
            source={ART_WANTED.bountyEmblem}
            fadeDuration={0}
            resizeMode="contain"
            style={styles.statEmblem}
          />
        ) : null}
        <Text style={styles.statValue}>{value}</Text>
      </View>
    </View>
  );
}

function SettingRow({
  title,
  detail,
  detailTone = 'muted',
  trailing,
  onPress,
  destructive = false,
  last = false,
  accessibilityRole,
}: {
  title: string;
  detail?: string;
  detailTone?: 'muted' | 'warn';
  trailing?: React.ReactNode;
  onPress?: () => void;
  destructive?: boolean;
  last?: boolean;
  accessibilityRole?: 'button' | 'link';
}) {
  const body = (
    <>
      <View style={styles.rowText}>
        <Text style={[styles.rowTitle, destructive && styles.rowTitleDestructive]}>{title}</Text>
        {detail ? (
          <Text style={[styles.rowDetail, detailTone === 'warn' && styles.rowDetailWarn]}>
            {detail}
          </Text>
        ) : null}
      </View>
      {trailing}
    </>
  );
  const rowStyle = [styles.row, !last && styles.rowDivider];
  if (!onPress) return <View style={rowStyle}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={title}
      android_ripple={{ color: 'rgba(255,255,255,0.06)' }}
      style={rowStyle}
    >
      {body}
    </Pressable>
  );
}

function ConnectScreenStandalone() {
  const standaloneAuth = useMwaAuth();
  return <ConnectScreenContent auth={standaloneAuth} />;
}

export function ConnectScreen(props: ConnectScreenProps) {
  const contextAuth = useOptionalMwaAuthContext();
  const resolvedAuth = props.auth ?? contextAuth;

  if (resolvedAuth) {
    return <ConnectScreenContent auth={resolvedAuth} />;
  }

  return <ConnectScreenStandalone />;
}

export default ConnectScreen;

const { colors, type, fonts } = pirateTheme;

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    flexGrow: 1,
    paddingBottom: 20,
  },
  grow: {
    flex: 1,
  },

  // ---- signed out
  hero: {
    flexGrow: 1,
    minHeight: 250,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingTop: 24,
    paddingBottom: 12,
  },
  logo: {
    fontFamily: fonts.display,
    fontSize: 48,
    lineHeight: 58,
    color: colors.treasureGold,
    marginTop: 4,
  },
  tagline: {
    ...type.body,
    fontSize: 17,
    lineHeight: 23,
    color: colors.ivory,
    textAlign: 'center',
  },
  dock: {
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 14,
  },
  dockText: {
    ...type.body,
    color: colors.slate,
    textAlign: 'center',
  },
  dockCancel: {
    ...type.label,
    color: colors.ivory,
    textAlign: 'center',
    textDecorationLine: 'underline',
  },

  // ---- captain poster
  poster: {
    width: '90%',
    maxWidth: 440,
    alignSelf: 'center',
    marginTop: 14,
    position: 'relative',
    transform: [{ rotate: '-0.8deg' }],
  },
  posterInner: {
    paddingHorizontal: 26,
    paddingTop: 22,
    paddingBottom: 20,
  },
  posterSheet: {
    width: '100%',
    height: '100%',
  },
  pin: {
    position: 'absolute',
    top: -8,
    alignSelf: 'center',
    width: 24,
    height: 24,
  },
  seal: {
    position: 'absolute',
    top: 16,
    right: 16,
    width: 52,
    height: 52,
    transform: [{ rotate: '10deg' }],
  },
  posterMastheadArt: {
    width: '62%',
    height: 30,
    alignSelf: 'flex-start',
    marginBottom: 2,
  },
  posterKicker: {
    ...type.label,
    fontSize: 11,
    letterSpacing: 2,
    color: colors.sepiaMuted,
    marginBottom: 4,
  },
  posterWallet: {
    ...type.poster,
    color: colors.sepiaInk,
    marginRight: 64,
  },
  posterAddress: {
    ...type.mono,
    fontSize: 13,
    lineHeight: 17,
    color: colors.sepiaMuted,
    marginTop: 4,
  },
  posterRule: {
    height: 2.5,
    backgroundColor: colors.sepiaInk,
    marginVertical: 12,
  },
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  balance: {
    ...type.figure,
    fontSize: 36,
    lineHeight: 40,
    color: colors.sepiaInk,
  },
  balanceLow: {
    color: colors.strawHatRed,
  },
  balanceUnit: {
    ...type.label,
    color: colors.sepiaMuted,
    marginTop: 8,
  },
  refreshGlyph: {
    fontFamily: fonts.hudBold,
    fontSize: 26,
    lineHeight: 28,
    color: colors.sepiaInk,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1.5,
    borderTopColor: 'rgba(36, 23, 14, 0.35)',
  },
  stat: {
    flex: 1,
    alignItems: 'center',
  },
  statValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statEmblem: {
    width: 16,
    height: 16,
  },
  statDivider: {
    width: 1.5,
    height: 30,
    backgroundColor: 'rgba(36, 23, 14, 0.32)',
  },
  statLabel: {
    ...type.label,
    fontSize: 12,
    color: colors.sepiaMuted,
  },
  statValue: {
    ...type.value,
    fontSize: 24,
    lineHeight: 28,
    color: colors.sepiaInk,
  },
  posterFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(36, 23, 14, 0.28)',
  },
  posterFinePrint: {
    fontFamily: fonts.hud,
    fontSize: 9,
    letterSpacing: 1,
    color: colors.sepiaMuted,
  },
  posterMarineArt: {
    width: 78,
    height: 15,
  },

  // ---- messages
  errorNote: {
    marginHorizontal: 20,
    marginTop: 16,
    padding: 14,
    gap: 6,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.krakenCrimson,
    backgroundColor: 'rgba(255, 51, 88, 0.12)',
  },
  errorText: {
    ...type.body,
    color: colors.ivory,
  },
  errorDismiss: {
    ...type.label,
    color: colors.slate,
  },

  // ---- settings list
  settings: {
    width: '90%',
    maxWidth: 460,
    alignSelf: 'center',
    marginTop: 22,
    borderRadius: 16,
    backgroundColor: 'rgba(19, 39, 74, 0.86)',
    borderWidth: 1.5,
    borderColor: 'rgba(163, 184, 217, 0.2)',
    overflow: 'hidden',
  },
  row: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(163, 184, 217, 0.3)',
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    ...type.bodyBold,
    fontSize: 16,
    color: colors.ivory,
  },
  rowTitleDestructive: {
    color: colors.krakenCrimson,
  },
  rowDetail: {
    ...type.caption,
    fontSize: 13,
    lineHeight: 17,
    color: colors.slate,
  },
  rowDetailWarn: {
    color: colors.krakenCrimson,
  },
  rowValue: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 15,
    color: colors.slate,
  },
  rowValueOn: {
    color: colors.seekerHakiViolet,
  },
  rowChevron: {
    fontFamily: fonts.hudBold,
    fontSize: 20,
    color: colors.treasureGold,
  },
  footnote: {
    ...type.caption,
    color: colors.slate,
    textAlign: 'center',
    marginTop: 16,
    opacity: 0.8,
  },
});
