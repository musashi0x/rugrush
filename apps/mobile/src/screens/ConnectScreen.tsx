import React, { useEffect } from 'react';
import {
  Alert,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import pinArt from '../../assets/art/pin.png';
import sealArt from '../../assets/art/seal-verified.png';
import { Sprite } from '../components/art/Sprite';
import { ScreenHeader } from '../components/ui/Hud';
import {
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { FAUCET_URL } from '../services/errors';
import { pirateTheme } from '../theme/pirateTheme';
import { isSeekerDevice } from '../utils/device';
import { formatSol, truncateAddress } from '../utils/format';
import { ENV, SOLANA_CONSTANTS } from '../config/env';

export interface ConnectScreenProps {
  auth?: UseMwaAuthReturn;
}

function ConnectScreenContent({ auth }: { auth: UseMwaAuthReturn }) {
  const {
    user,
    walletAddress,
    isConnected,
    preferredWalletKind,
    isTogglingSgt,
    hasSeekerSgt,
    debugSgtEnabled,
    error,
    solBalanceLamports,
    isRefreshingBalance,
    toggleDebugSgt,
    refreshBalance,
    openFaucet,
    signOut,
    isDeletingAccount,
    deleteAccount,
    clearError,
  } = auth;

  const confirmDelete = () => {
    Alert.alert(
      'Delete my data?',
      'Your points, streaks, wagers and Arcade rounds are removed from RugRush for good and you are signed out. Transactions already on Solana stay on-chain.',
      [
        { text: 'Keep my data', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void deleteAccount() },
      ],
    );
  };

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
              <Image source={pinArt} fadeDuration={0} style={styles.pin} />
              <Image source={sealArt} fadeDuration={0} style={styles.seal} />
              <Text style={styles.posterKicker}>Captain</Text>
              <Text style={styles.posterWallet} numberOfLines={1} adjustsFontSizeToFit>
                {user.skr_name || truncateAddress(walletAddress, 6, 6)}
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
                <Stat label="Bounty" value={`${user.total_points}`} />
                <View style={styles.statDivider} />
                <Stat label="Streak" value={`${user.current_streak}`} />
                <View style={styles.statDivider} />
                <Stat label="Best" value={`${user.best_streak}`} />
              </View>
            </View>
          </>
        ) : null}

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
            detail={
              isSeekerDevice()
                ? 'Seeker detected. Genesis Token holders earn double points and a free X-ray each session.'
                : 'Genesis Token holders earn double points and a free X-ray each session.'
            }
            trailing={
              <Text style={[styles.rowValue, hasSeekerSgt && styles.rowValueOn]}>
                {hasSeekerSgt ? '2× on' : 'Off'}
              </Text>
            }
          />
          {/* Development builds only: the deployed API refuses this override */}
          {__DEV__ ? (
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
          <SettingRow
            title="Privacy & terms"
            detail="What RugRush stores about your wallet, and the rules of the game."
            onPress={() => void Linking.openURL(`${ENV.apiUrl}/privacy`).catch(() => undefined)}
            accessibilityRole="link"
            trailing={<Text style={styles.rowChevron}>↗</Text>}
          />
          {isConnected ? (
            <>
              <SettingRow
                title="Sign out"
                destructive
                onPress={() => void signOut()}
                accessibilityRole="button"
              />
              <SettingRow
                title={isDeletingAccount ? 'Deleting…' : 'Delete my data'}
                detail="Removes your scores, wagers and wallet address from RugRush."
                destructive
                last
                onPress={isDeletingAccount ? undefined : confirmDelete}
                accessibilityRole="button"
              />
            </>
          ) : null}
        </View>

        <Text style={styles.footnote}>
          Solana Devnet · {preferredWalletKind === 'seeker' ? 'Seeker Connect' : 'Mobile Wallet Adapter'}
        </Text>
      </ScrollView>

    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${label} ${value}`}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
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


  // ---- captain poster
  poster: {
    marginHorizontal: 22,
    marginTop: 14,
    paddingHorizontal: 18,
    paddingTop: 22,
    paddingBottom: 16,
    borderRadius: 6,
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: colors.parchment,
    transform: [{ rotate: '-0.8deg' }],
  },
  pin: {
    position: 'absolute',
    top: -9,
    alignSelf: 'center',
    width: 24,
    height: 24,
  },
  seal: {
    position: 'absolute',
    top: 12,
    right: 10,
    width: 58,
    height: 58,
    transform: [{ rotate: '10deg' }],
  },
  posterKicker: {
    ...type.label,
    color: colors.ink,
    opacity: 0.62,
  },
  posterWallet: {
    ...type.poster,
    color: colors.ink,
    marginRight: 64,
  },
  posterAddress: {
    ...type.mono,
    fontSize: 13,
    lineHeight: 17,
    color: colors.ink,
    opacity: 0.6,
    marginTop: 4,
  },
  posterRule: {
    height: 3,
    backgroundColor: colors.ink,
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
    color: colors.ink,
  },
  balanceLow: {
    color: colors.strawHatRed,
  },
  balanceUnit: {
    ...type.label,
    color: colors.ink,
    opacity: 0.62,
    marginTop: 8,
  },
  refreshGlyph: {
    fontFamily: fonts.hudBold,
    fontSize: 26,
    lineHeight: 28,
    color: colors.ink,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1.5,
    borderTopColor: 'rgba(20, 17, 15, 0.3)',
  },
  stat: {
    flex: 1,
    alignItems: 'center',
  },
  statDivider: {
    width: 1.5,
    height: 30,
    backgroundColor: 'rgba(20, 17, 15, 0.3)',
  },
  statLabel: {
    ...type.label,
    fontSize: 12,
    color: colors.ink,
    opacity: 0.62,
  },
  statValue: {
    ...type.value,
    fontSize: 24,
    lineHeight: 28,
    color: colors.ink,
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
    marginTop: 22,
    marginHorizontal: 20,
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
