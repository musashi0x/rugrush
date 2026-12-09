import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { JollyRogerIcon, MeraFlameIcon, StrawHatIcon } from '../components/OnePieceIcons';
import {
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { pirateTheme } from '../theme/pirateTheme';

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
    isTogglingSgt,
    hasSeekerSgt,
    debugSgtEnabled,
    error,
    airdrop,
    connectAndSignIn,
    toggleDebugSgt,
    requestDevnetAirdrop,
    signOut,
    clearError,
  } = auth;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Anime Pirate Header Banner */}
        <View style={styles.headerBlock}>
          <View style={styles.devnetPill}>
            <Text style={styles.devnetPillText}>SOLANA DEVNET • MWA 2.0</Text>
          </View>
          <View style={styles.brandRow}>
            <StrawHatIcon size={34} />
            <Text style={styles.brandTitle}>RUGRUSH</Text>
          </View>
          <Text style={styles.brandSubtitle}>
            Swipe Memecoins. Dodge Rugs. Claim the Grand Line Bounty.
          </Text>
        </View>

        {/* Wanted Poster Hero Card */}
        <View style={styles.wantedPosterCard}>
          <View style={styles.posterBannerRow}>
            <View style={styles.brandRow}>
              <JollyRogerIcon size={24} color={pirateTheme.colors.ivory} />
              <Text style={styles.posterStamp}>WANTED</Text>
            </View>
            <View
              style={[
                styles.statusBadge,
                isConnected ? styles.statusConnected : styles.statusDisconnected,
              ]}
            >
              <Text style={styles.statusBadgeText}>
                {isConnected ? 'CREW VERIFIED' : 'UNCONNECTED'}
              </Text>
            </View>
          </View>

          <View style={styles.deadOrAliveRibbon}>
            <Text style={styles.deadOrAliveText}>DEAD OR ALIVE • GRAND LINE CAPTAIN</Text>
          </View>

          <View style={styles.posterDivider} />

          {isRestoring ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator color={pirateTheme.colors.ink} />
              <Text style={styles.posterMutedText}>
                Checking encrypted ship logs...
              </Text>
            </View>
          ) : isConnected && walletAddress && user ? (
            <View style={styles.connectedSection}>
              <Text style={styles.posterLabel}>CAPTAIN WALLET</Text>
              <View style={styles.walletBadge}>
                <Text style={styles.walletBadgeText}>
                  {truncateWallet(walletAddress)}
                </Text>
                <Text style={styles.walletFullAddress} numberOfLines={1}>
                  {walletAddress}
                </Text>
              </View>

              <View style={styles.statsGrid}>
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>BOUNTY PTS</Text>
                  <Text style={styles.statValue}>{user.total_points}</Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>STREAK</Text>
                  <View style={styles.inlineRow}>
                    <Text style={styles.statValue}>{user.current_streak}</Text>
                    <MeraFlameIcon size={15} />
                  </View>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>BEST</Text>
                  <Text style={styles.statValue}>{user.best_streak}</Text>
                </View>
              </View>
            </View>
          ) : (
            <View style={styles.disconnectedSection}>
              <Text style={styles.posterHeadline}>
                Sign in with Solana Mobile Wallet Adapter
              </Text>
              <Text style={styles.posterBodyText}>
                Authenticate via Sign-In With Solana (SIWS) to place 0.05 SOL
                Devnet Blitz wagers, unlock streaks, and post your bounty to
                the Grand Line leaderboard.
              </Text>
            </View>
          )}

          {/* Primary MWA Connect / Sign Out Action */}
          {!isConnected ? (
            <Pressable
              onPress={() => void connectAndSignIn()}
              disabled={isConnecting || isRestoring}
              style={({ pressed }) => [
                styles.primaryButton,
                (isConnecting || isRestoring) && styles.buttonDisabled,
                pressed && styles.buttonPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Connect Solana Wallet"
            >
              {isConnecting ? (
                <View style={styles.inlineRow}>
                  <ActivityIndicator color={pirateTheme.colors.ink} />
                  <Text style={styles.primaryButtonText}>
                    AWAITING WALLET SIGNATURE...
                  </Text>
                </View>
              ) : (
                <Text style={styles.primaryButtonText}>
                  CONNECT WALLET (SIWS)
                </Text>
              )}
            </Pressable>
          ) : (
            <Pressable
              onPress={() => void signOut()}
              style={({ pressed }) => [
                styles.signOutButton,
                pressed && styles.buttonPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Sign Out"
            >
              <Text style={styles.signOutButtonText}>ABANDON SHIP (SIGN OUT)</Text>
            </Pressable>
          )}
        </View>

        {/* Seeker SGT Perks + Devnet Debug Override Card */}
        <View style={styles.hullCard}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.sectionTitle}>SEEKER HAKI PERKS</Text>
            <View
              style={[
                styles.hakiPill,
                hasSeekerSgt ? styles.hakiPillActive : styles.hakiPillInactive,
              ]}
            >
              <Text style={styles.hakiPillText}>
                {hasSeekerSgt ? 'SGT ACTIVE • 2X PTS' : '1X STANDARD'}
              </Text>
            </View>
          </View>

          <Text style={styles.hullBodyText}>
            {hasSeekerSgt
              ? 'Seeker Genesis Token detected! Enjoy 2x bounty points and complimentary Spyglass X-Ray security scans.'
              : 'Hold a Solana Seeker SGT/SKR token — or enable the Devnet debug override below — to activate 2x points and Spyglass X-Ray.'}
          </Text>

          <View style={styles.toggleRow}>
            <View style={styles.toggleTextCol}>
              <Text style={styles.toggleLabel}>Devnet SGT Debug Override</Text>
              <Text style={styles.toggleHint}>
                Syncs 2x Seeker multiplier on Devnet API
              </Text>
            </View>
            <Switch
              value={debugSgtEnabled}
              onValueChange={(val) => void toggleDebugSgt(val)}
              disabled={isTogglingSgt}
              trackColor={{
                false: pirateTheme.colors.abyssalSea,
                true: pirateTheme.colors.seekerHakiViolet,
              }}
              thumbColor={
                debugSgtEnabled
                  ? pirateTheme.colors.treasureGold
                  : pirateTheme.colors.slate
              }
            />
          </View>
        </View>

        {/* Devnet Faucet Airdrop Card */}
        <View style={styles.hullCard}>
          <Text style={styles.sectionTitle}>DEVNET TREASURY CHEST</Text>
          <Text style={styles.hullBodyText}>
            Need Devnet SOL for 0.05 SOL Live Blitz wagers? Request a 1.0 SOL
            Devnet faucet drop directly to your connected wallet.
          </Text>

          <Pressable
            onPress={() => void requestDevnetAirdrop()}
            disabled={!isConnected || airdrop.loading}
            style={({ pressed }) => [
              styles.airdropButton,
              (!isConnected || airdrop.loading) && styles.buttonDisabled,
              pressed && styles.buttonPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Request Devnet Airdrop"
          >
            {airdrop.loading ? (
              <View style={styles.inlineRow}>
                <ActivityIndicator color={pirateTheme.colors.ink} />
                <Text style={styles.airdropButtonText}>
                  MINTING DEVNET SOL...
                </Text>
              </View>
            ) : (
              <Text style={styles.airdropButtonText}>
                REQUEST DEVNET AIRDROP (1 SOL)
              </Text>
            )}
          </Pressable>

          {airdrop.message ? (
            <View style={styles.feedbackSuccess}>
              <Text style={styles.feedbackSuccessText}>{airdrop.message}</Text>
              {airdrop.signature ? (
                <Text style={styles.feedbackSigText} numberOfLines={1}>
                  Tx: {airdrop.signature}
                </Text>
              ) : null}
            </View>
          ) : null}

          {airdrop.error ? (
            <View style={styles.feedbackError}>
              <Text style={styles.feedbackErrorText}>{airdrop.error}</Text>
            </View>
          ) : null}
        </View>

        {/* Error Toast / Alert */}
        {error ? (
          <Pressable
            onPress={clearError}
            style={styles.globalErrorCard}
            accessibilityRole="button"
          >
            <Text style={styles.globalErrorTitle}>ANCHOR SNAG</Text>
            <Text style={styles.globalErrorText}>{error}</Text>
            <Text style={styles.globalErrorDismiss}>Tap to dismiss</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </SafeAreaView>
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

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: pirateTheme.colors.abyssalSea,
  },
  scrollContent: {
    padding: pirateTheme.spacing.lg,
    gap: pirateTheme.spacing.lg,
    paddingBottom: pirateTheme.spacing.xxl,
  },
  headerBlock: {
    alignItems: 'center',
    gap: pirateTheme.spacing.xs,
    marginTop: pirateTheme.spacing.sm,
  },
  devnetPill: {
    backgroundColor: pirateTheme.colors.pirateHull,
    paddingHorizontal: pirateTheme.spacing.md,
    paddingVertical: pirateTheme.spacing.xs,
    borderRadius: pirateTheme.radii.pill,
    ...pirateTheme.celBorder(2, pirateTheme.colors.treasureGold),
  },
  devnetPillText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    color: pirateTheme.colors.treasureGold,
  },
  brandTitle: {
    ...pirateTheme.typography.heroTitle,
    fontSize: 36,
    letterSpacing: 2.5,
    color: pirateTheme.colors.treasureGold,
    marginTop: pirateTheme.spacing.xs,
  },
  brandSubtitle: {
    ...pirateTheme.typography.muted,
    textAlign: 'center',
    maxWidth: 320,
  },
  wantedPosterCard: {
    ...pirateTheme.surfaces.wantedPoster,
    padding: pirateTheme.spacing.lg,
    gap: pirateTheme.spacing.md,
  },
  posterBannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  posterStamp: {
    ...pirateTheme.typography.posterTitle,
    fontSize: 24,
  },
  statusBadge: {
    paddingHorizontal: pirateTheme.spacing.sm,
    paddingVertical: pirateTheme.spacing.xs,
    borderRadius: pirateTheme.radii.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  statusConnected: {
    backgroundColor: pirateTheme.colors.seaDevilEmerald,
  },
  statusDisconnected: {
    backgroundColor: pirateTheme.colors.parchmentEdge,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    letterSpacing: 0.7,
  },
  posterDivider: {
    height: 2,
    backgroundColor: pirateTheme.colors.ink,
    opacity: 0.25,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: pirateTheme.spacing.sm,
    paddingVertical: pirateTheme.spacing.md,
  },
  posterMutedText: {
    fontSize: 14,
    fontWeight: '600',
    color: pirateTheme.colors.ink,
  },
  connectedSection: {
    gap: pirateTheme.spacing.sm,
  },
  posterLabel: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
    color: pirateTheme.colors.ink,
    opacity: 0.75,
  },
  walletBadge: {
    backgroundColor: pirateTheme.colors.abyssalSea,
    padding: pirateTheme.spacing.md,
    borderRadius: pirateTheme.radii.md,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
    gap: 2,
  },
  walletBadgeText: {
    fontSize: 18,
    fontWeight: '900',
    color: pirateTheme.colors.treasureGold,
    fontVariant: ['tabular-nums'],
  },
  walletFullAddress: {
    fontSize: 11,
    fontWeight: '600',
    color: pirateTheme.colors.slate,
  },
  statsGrid: {
    flexDirection: 'row',
    gap: pirateTheme.spacing.sm,
    marginTop: pirateTheme.spacing.xs,
  },
  statBox: {
    flex: 1,
    backgroundColor: pirateTheme.colors.parchmentEdge,
    borderRadius: pirateTheme.radii.sm,
    padding: pirateTheme.spacing.sm,
    alignItems: 'center',
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  statLabel: {
    fontSize: 10,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    opacity: 0.75,
  },
  statValue: {
    fontSize: 18,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    fontVariant: ['tabular-nums'],
  },
  disconnectedSection: {
    gap: pirateTheme.spacing.xs,
  },
  posterHeadline: {
    fontSize: 17,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
  },
  posterBodyText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 19,
    color: pirateTheme.colors.ink,
    opacity: 0.85,
  },
  primaryButton: {
    ...pirateTheme.surfaces.goldAction,
    paddingVertical: 14,
    paddingHorizontal: pirateTheme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.8,
    color: pirateTheme.colors.ink,
  },
  signOutButton: {
    ...pirateTheme.surfaces.crimsonAction,
    paddingVertical: 12,
    paddingHorizontal: pirateTheme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutButtonText: {
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.8,
    color: pirateTheme.colors.ivory,
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  buttonPressed: {
    transform: [{ translateX: 2 }, { translateY: 2 }],
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: pirateTheme.spacing.sm,
  },
  hullCard: {
    ...pirateTheme.surfaces.hullCard,
    padding: pirateTheme.spacing.lg,
    gap: pirateTheme.spacing.md,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: pirateTheme.spacing.sm,
  },
  sectionTitle: {
    ...pirateTheme.typography.sectionHeading,
  },
  hakiPill: {
    paddingHorizontal: pirateTheme.spacing.sm,
    paddingVertical: 4,
    borderRadius: pirateTheme.radii.pill,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  hakiPillActive: {
    backgroundColor: pirateTheme.colors.seekerHakiViolet,
  },
  hakiPillInactive: {
    backgroundColor: pirateTheme.colors.abyssalSea,
  },
  hakiPillText: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.6,
    color: pirateTheme.colors.ivory,
  },
  hullBodyText: {
    ...pirateTheme.typography.muted,
    lineHeight: 19,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: pirateTheme.colors.abyssalSea,
    padding: pirateTheme.spacing.md,
    borderRadius: pirateTheme.radii.md,
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
    gap: pirateTheme.spacing.sm,
  },
  toggleTextCol: {
    flex: 1,
    gap: 2,
  },
  toggleLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: pirateTheme.colors.ivory,
  },
  toggleHint: {
    fontSize: 11,
    fontWeight: '500',
    color: pirateTheme.colors.slate,
  },
  airdropButton: {
    ...pirateTheme.surfaces.emeraldAction,
    paddingVertical: 13,
    paddingHorizontal: pirateTheme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  airdropButtonText: {
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.7,
    color: pirateTheme.colors.ink,
  },
  feedbackSuccess: {
    backgroundColor: 'rgba(0, 229, 160, 0.14)',
    borderRadius: pirateTheme.radii.sm,
    padding: pirateTheme.spacing.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.seaDevilEmerald),
    gap: 2,
  },
  feedbackSuccessText: {
    fontSize: 12,
    fontWeight: '800',
    color: pirateTheme.colors.seaDevilEmerald,
  },
  feedbackSigText: {
    fontSize: 11,
    color: pirateTheme.colors.ivory,
    fontVariant: ['tabular-nums'],
  },
  feedbackError: {
    backgroundColor: 'rgba(255, 51, 88, 0.16)',
    borderRadius: pirateTheme.radii.sm,
    padding: pirateTheme.spacing.sm,
    ...pirateTheme.celBorder(2, pirateTheme.colors.krakenCrimson),
  },
  feedbackErrorText: {
    fontSize: 12,
    fontWeight: '700',
    color: pirateTheme.colors.krakenCrimson,
  },
  globalErrorCard: {
    backgroundColor: pirateTheme.colors.krakenCrimson,
    borderRadius: pirateTheme.radii.md,
    padding: pirateTheme.spacing.md,
    ...pirateTheme.celBorder(3, pirateTheme.colors.ink),
    ...pirateTheme.celShadow(4, 4, pirateTheme.colors.ink),
    gap: 4,
  },
  globalErrorTitle: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1,
    color: pirateTheme.colors.ivory,
  },
  globalErrorText: {
    fontSize: 13,
    fontWeight: '700',
    color: pirateTheme.colors.ivory,
  },
  deadOrAliveRibbon: {
    backgroundColor: pirateTheme.colors.strawHatRed,
    borderRadius: pirateTheme.radii.sm,
    paddingVertical: 4,
    paddingHorizontal: 10,
    alignItems: 'center',
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  deadOrAliveText: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.4,
    color: pirateTheme.colors.ivory,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  globalErrorDismiss: {
    fontSize: 11,
    fontWeight: '600',
    color: pirateTheme.colors.parchment,
    marginTop: 2,
  },
});
