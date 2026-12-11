import React, { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Alert,
  Image,
  type ImageSourcePropType,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import anchorArt from '../../assets/art/icon-anchor.png';
import arcadeArt from '../../assets/art/icon-arcade.png';
import blitzArt from '../../assets/art/icon-blitz.png';
import coinArt from '../../assets/art/icon-coin.png';
import hatArt from '../../assets/art/icon-crew.png';
import flameArt from '../../assets/art/icon-flame.png';
import spyglassArt from '../../assets/art/icon-spyglass.png';
import sealArt from '../../assets/art/seal-verified.png';
import { ART_WANTED } from '../components/art/assets';
import { Sprite } from '../components/art/Sprite';
import { ChunkyButton, GhostButton } from '../components/ui/Buttons';
import { ScreenHeader } from '../components/ui/Hud';
import { CheckIcon, CopyIcon, EditIcon, ShareIcon } from '../components/ui/PirateIcons';
import {
  IS_DEV_BUILD,
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { apiClient } from '../services/apiClient';
import { loadPendingWager } from '../services/blitzSession';
import { maxAffordableTickets } from '../services/blitzTickets';
import { captainRecord, type CaptainRecord } from '../services/captainRecord';
import { copyText } from '../services/clipboard';
import { FAUCET_URL } from '../services/errors';
import { formatCaptainShareText, shareWantedPoster } from '../services/posterShare';
import { playSmallButtonTap } from '../services/arcadeSfx';
import { openSolscanUrl, solscanAccountUrl } from '../services/solscan';
import { pirateTheme } from '../theme/pirateTheme';
import { formatPoints, formatSol } from '../utils/format';
import { getPirateRank, resolveCaptainIdentity } from '../utils/pirateIdentity';
import { ENV } from '../config/env';

export interface ConnectScreenProps {
  auth?: UseMwaAuthReturn;
  /** Opens the onboarding again. Without it the row is not offered. */
  onShowHowToPlay?: () => void;
}

function ConnectScreenContent({
  auth,
  onShowHowToPlay,
}: {
  auth: UseMwaAuthReturn;
  onShowHowToPlay?: () => void;
}) {
  const {
    user,
    walletAddress,
    isConnected,
    isTogglingSgt,
    isUpdatingProfile,
    hasSeekerSgt,
    debugSgtEnabled,
    practiceBlitzEnabled,
    error,
    solBalanceLamports,
    isRefreshingBalance,
    toggleDebugSgt,
    togglePracticeBlitz,
    refreshBalance,
    openFaucet,
    updateCaptainName,
    signOut,
    isDeletingAccount,
    deleteAccount,
    clearError,
  } = auth;

  const confirmDelete = async () => {
    // A wager that left the wallet but is not registered yet would lose its account
    if (walletAddress && (await loadPendingWager(walletAddress).catch(() => null))) {
      Alert.alert(
        'A wager is still on its way',
        'Your last wager was sent but is not registered yet. Open Blitz and let it finish, then delete your data.',
      );
      return;
    }
    Alert.alert(
      'Delete my data?',
      'Your points, streaks, wagers and Arcade rounds are removed from RugRush for good and you are signed out. Transactions already on Solana stay on-chain.',
      [
        { text: 'Keep my data', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void deleteAccount() },
      ],
    );
  };

  const captainPosterRef = useRef<ComponentRef<typeof View> | null>(null);
  const settingsScrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [shareStatus, setShareStatus] = useState<string | null>(null);
  const [addressCopied, setAddressCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  const copyAddress = useCallback(() => {
    if (!walletAddress || !copyText(walletAddress)) return;
    setAddressCopied(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setAddressCopied(false), 1600);
  }, [walletAddress]);

  // Balance can change outside the app (faucet, payouts): re-read it whenever this tab opens
  useEffect(() => {
    if (isConnected) void refreshBalance();
  }, [isConnected, refreshBalance]);

  // Wins and losses come with the captain's row on the board; they are read when this tab opens
  const [tally, setTally] = useState<{ wallet: string; wins: number; losses: number } | null>(
    null,
  );
  useEffect(() => {
    if (!isConnected || !walletAddress) return;
    let active = true;
    apiClient
      .getLeaderboard()
      .then((board) => {
        const mine = board.caller_rank;
        if (active && mine && mine.wallet_address === walletAddress) {
          setTally({ wallet: walletAddress, wins: mine.wins, losses: mine.losses });
        }
      })
      .catch(() => {
        // The ledger keeps its dash; the next visit tries again
      });
    return () => {
      active = false;
    };
  }, [isConnected, walletAddress]);
  const record =
    tally && tally.wallet === walletAddress ? captainRecord(tally.wins, tally.losses) : null;

  // "Low" now means the wallet cannot pay for a single Blitz ticket
  const lowOnSol = maxAffordableTickets(solBalanceLamports) < 1;

  const confirmSignOut = useCallback(() => {
    Alert.alert(
      'Sign out of RugRush?',
      'You will need to re-authorize your Solana wallet to place Blitz wagers or claim bounties.',
      [
        { text: 'Stay signed in', style: 'cancel' },
        {
          text: 'Sign out',
          style: 'destructive',
          onPress: () => void signOut(),
        },
      ],
    );
  }, [signOut]);

  const identity =
    walletAddress && user
      ? resolveCaptainIdentity(walletAddress, user.captain_name, user.skr_name)
      : null;
  const rankInfo = user ? getPirateRank(user.total_points) : null;
  const walletSolscanUrl = solscanAccountUrl(walletAddress);

  const openNameEditor = useCallback(() => {
    setNameDraft(user?.captain_name ?? '');
    setEditingName(true);
    // The editor opens at the top of the list below the poster
    settingsScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [user?.captain_name]);

  const handleSaveName = useCallback(async () => {
    const cleaned = nameDraft.trim();
    const updated = await updateCaptainName(cleaned.length > 0 ? cleaned : null);
    if (updated) {
      setEditingName(false);
    }
  }, [nameDraft, updateCaptainName]);

  const handleShareCaptainPoster = useCallback(async () => {
    if (!user || !identity || !rankInfo) return;
    const outcome = await shareWantedPoster({
      targetRef: captainPosterRef,
      fallbackMessage: formatCaptainShareText({
        displayName: identity.displayName,
        rankTitle: rankInfo.title,
        totalPoints: user.total_points,
        bestStreak: user.best_streak,
        hasSeekerSgt,
      }),
      dialogTitle: `Share ${identity.displayName}'s Wanted Poster`,
    });
    if (outcome === 'copied') {
      setShareStatus('Copied!');
      setTimeout(() => setShareStatus(null), 2000);
    } else if (outcome === 'shared') {
      setShareStatus('Shared!');
      setTimeout(() => setShareStatus(null), 2000);
    }
  }, [hasSeekerSgt, identity, rankInfo, user]);

  return (
    <View style={styles.root}>
        {isConnected && walletAddress && user && identity && rankInfo ? (
          <>
            <ScreenHeader title="Crew" />
            <View ref={captainPosterRef} collapsable={false} style={styles.poster}>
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
                <View style={styles.posterKickerRow}>
                  <View style={styles.posterRankPill}>
                    <Text style={styles.posterRankText}>{rankInfo.title.toUpperCase()}</Text>
                  </View>
                  {hasSeekerSgt ? (
                    <View style={styles.posterSgtPill}>
                      <Text style={styles.posterSgtText}>2× SEEKER</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.posterWallet} numberOfLines={1} adjustsFontSizeToFit>
                  {identity.displayName}
                </Text>
                {/* One tap copies it, ready to paste into the faucet */}
                <Pressable
                  onPressIn={playSmallButtonTap}
                  onPress={copyAddress}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={addressCopied ? 'Wallet address copied' : 'Copy wallet address'}
                  style={styles.posterAddressRow}
                >
                  <Text style={styles.posterAddress} numberOfLines={1} adjustsFontSizeToFit>
                    {walletAddress}
                  </Text>
                  {addressCopied ? <CheckIcon size={24} /> : <CopyIcon size={24} />}
                </Pressable>

                <View style={styles.posterRule} />

                <View style={styles.balanceRow}>
                  <Sprite name="coinSpin" width={30} />
                  <Text style={[styles.balance, lowOnSol && styles.balanceLow]}>
                    {solBalanceLamports === null ? '—' : formatSol(solBalanceLamports)}
                  </Text>
                  <Text style={styles.balanceUnit}>SOL</Text>
                  <View style={styles.grow} />
                  <Pressable
                    onPressIn={playSmallButtonTap}
                    onPress={() => void refreshBalance()}
                    disabled={isRefreshingBalance}
                    hitSlop={12}
                    accessibilityRole="button"
                    accessibilityLabel="Refresh balance"
                  >
                    <Sprite name="iconReload" width={30} playing={isRefreshingBalance} />
                  </Pressable>
                </View>

                {lowOnSol ? (
                  <Pressable
                    onPressIn={playSmallButtonTap}
                    onPress={() => void openFaucet()}
                    style={styles.lowSolPill}
                    accessibilityRole="link"
                    accessibilityLabel="Low Devnet SOL balance. Open Solana faucet"
                  >
                    <Text style={styles.lowSolPillText}>
                      LOW SOL · GET FREE DEVNET SOL ↗
                    </Text>
                  </Pressable>
                ) : null}

                <View style={styles.statsRow}>
                  <Stat label="Bounty" value={formatPoints(user.total_points)} withEmblem />
                  <View style={styles.statDivider} />
                  <Stat label="Streak" value={`${user.current_streak}`} />
                  <View style={styles.statDivider} />
                  <Stat label="Best" value={`${user.best_streak}`} />
                </View>

                <Text style={styles.rankProgressNote}>
                  {rankInfo.nextTitle && rankInfo.nextPoints !== null
                    ? `${formatPoints(Math.max(0, rankInfo.nextPoints - user.total_points))} pts to ${rankInfo.nextTitle}`
                    : '★ GRAND LINE EMPEROR · MAX RANK'}
                </Text>

                <Ledger record={record} />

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

            <View style={styles.posterActions}>
              <ChunkyButton
                tone="hull"
                compact
                icon={<EditIcon size={28} />}
                onPress={openNameEditor}
                accessibilityLabel={
                  identity.isCustom ? 'Rename Captain' : 'Set Captain name'
                }
                style={styles.posterActionBtn}
              />
              <ChunkyButton
                tone="gold"
                compact
                icon={shareStatus ? <CheckIcon size={28} /> : <ShareIcon size={30} />}
                onPress={() => void handleShareCaptainPoster()}
                accessibilityLabel={shareStatus ?? 'Share Captain Wanted Poster'}
                style={styles.posterActionBtn}
              />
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

      {/* The account stays put; only what is below it scrolls */}
      <ScrollView
        ref={settingsScrollRef}
        style={styles.settingsScroll}
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {editingName ? (
          <View style={styles.nameEditor}>
            <Text style={styles.nameEditorLabel}>CAPTAIN NAME OR .SOL / .SKR HANDLE</Text>
            <TextInput
              value={nameDraft}
              onChangeText={setNameDraft}
              placeholder="e.g. Captain Luffy.sol"
              placeholderTextColor={pirateTheme.colors.slate}
              maxLength={24}
              autoCapitalize="words"
              autoCorrect={false}
              style={styles.nameInput}
              returnKeyType="done"
              onSubmitEditing={() => void handleSaveName()}
            />
            <View style={styles.nameEditorActions}>
              <ChunkyButton
                label="Save"
                compact
                tone="emerald"
                busy={isUpdatingProfile}
                onPress={() => void handleSaveName()}
                style={styles.grow}
              />
              <GhostButton
                onPress={() => setEditingName(false)}
                disabled={isUpdatingProfile}
                label="Cancel"
                accessibilityLabel="Cancel editing captain name"
              >
                {null}
              </GhostButton>
            </View>
          </View>
        ) : null}
        <View style={styles.settings}>
          <View style={styles.settingsHeader}>
            <Text style={styles.settingsHeaderText}>Ship&apos;s Quarters</Text>
            <View style={styles.settingsHeaderRule} />
          </View>
          <SettingRow
            icon={sealArt}
            title="Seeker perks"
            detail="Genesis Token holders earn 2× bounty points."
            trailing={
              <View style={[styles.statusPill, hasSeekerSgt && styles.statusPillOn]}>
                <Text style={[styles.rowValue, hasSeekerSgt && styles.rowValueOn]}>
                  {hasSeekerSgt ? '2× ON' : 'OFF'}
                </Text>
              </View>
            }
          />
          {/* Development builds only: the deployed API refuses this override */}
          {__DEV__ ? (
            <SettingRow
              icon={spyglassArt}
              title="Test Seeker perks"
              trailing={
                <PlankToggle
                  value={debugSgtEnabled}
                  onChange={(val) => void toggleDebugSgt(val)}
                  disabled={isTogglingSgt}
                  tone="violet"
                  accessibilityLabel="Test Seeker perks"
                />
              }
            />
          ) : null}
          {IS_DEV_BUILD ? (
            <SettingRow
              icon={blitzArt}
              title="Practice Blitz"
              detail="No SOL, no wallet."
              trailing={
                <PlankToggle
                  value={practiceBlitzEnabled}
                  onChange={(val) => void togglePracticeBlitz(val)}
                  accessibilityLabel="Practice Blitz 0 SOL mode"
                />
              }
            />
          ) : null}
          {onShowHowToPlay ? (
            <SettingRow
              icon={arcadeArt}
              title="How to play"
              onPress={onShowHowToPlay}
              accessibilityRole="button"
            />
          ) : null}
          {walletSolscanUrl ? (
            <SettingRow
              icon={spyglassArt}
              title="View wallet on Solscan"
              detail="Inspect on-chain wagers, tickets & payouts"
              onPress={() => void openSolscanUrl(walletSolscanUrl)}
              accessibilityRole="link"
              trailing={<GoBadge />}
            />
          ) : null}
          <SettingRow
            icon={coinArt}
            title="Get Devnet SOL"
            detail={`Free from ${FAUCET_URL.replace('https://', '')}`}
            onPress={() => void openFaucet()}
            accessibilityRole="link"
            trailing={<GoBadge />}
          />
          <SettingRow
            icon={anchorArt}
            title="Privacy & terms"
            onPress={() => void Linking.openURL(`${ENV.apiUrl}/privacy`).catch(() => undefined)}
            accessibilityRole="link"
            trailing={<GoBadge />}
          />
          {isConnected ? (
            <>
              <SettingRow
                icon={hatArt}
                title="Sign out"
                destructive
                onPress={confirmSignOut}
                accessibilityRole="button"
              />
              <SettingRow
                icon={flameArt}
                title={isDeletingAccount ? 'Deleting…' : 'Delete my data'}
                detail="Removes your scores, wagers and wallet address."
                destructive
                onPress={isDeletingAccount ? undefined : () => void confirmDelete()}
                accessibilityRole="button"
              />
            </>
          ) : null}
        </View>

      </ScrollView>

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

/**
 * Wins against losses, printed on the poster like a trader's profit and loss: the win rate
 * struck on with a rubber stamp (green ink above half, red below), and the two counts either
 * side of a bar split between them, with a tick at the half-way mark.
 */
function Ledger({ record }: { record: CaptainRecord | null }) {
  const played = record ? record.played > 0 : false;
  const ink =
    record?.trend === 'up' ? PRINT_EMERALD : record?.trend === 'down' ? PRINT_CRIMSON : PRINT_INK;
  return (
    <View
      style={styles.ledger}
      accessible
      accessibilityLabel={
        record && record.rateLabel
          ? `Win rate ${record.rateLabel}, ${record.wins} won, ${record.losses} lost`
          : 'Win rate: no rounds yet'
      }
    >
      <View style={[styles.ledgerStamp, { borderColor: ink }, !played && styles.ledgerStampBlank]}>
        <View style={[styles.ledgerStampInner, { borderColor: ink }]}>
          <Text style={[styles.ledgerStampText, { color: ink }]} numberOfLines={1}>
            {record?.rateLabel ?? '—'}
          </Text>
        </View>
      </View>
      <View style={styles.ledgerTally}>
        <View style={styles.ledgerLabelRow}>
          <Text style={[styles.ledgerCount, { color: PRINT_EMERALD }]} numberOfLines={1}>
            {record && played ? `▲ ${record.wins} WON` : ''}
          </Text>
          <Text style={styles.ledgerTitle} numberOfLines={1}>
            {record && !played ? 'NO ROUNDS YET' : 'WIN RATE'}
          </Text>
          <Text
            style={[styles.ledgerCount, styles.ledgerCountRight, { color: PRINT_CRIMSON }]}
            numberOfLines={1}
          >
            {record && played ? `${record.losses} LOST ▼` : ''}
          </Text>
        </View>
        <View style={styles.ledgerBar}>
          {record && played ? (
            <>
              <View style={[styles.ledgerBarWon, { flex: record.wins }]} />
              <View style={[styles.ledgerBarLost, { flex: record.losses }]} />
            </>
          ) : null}
          <View pointerEvents="none" style={styles.ledgerBarHalf} />
        </View>
      </View>
    </View>
  );
}

/** One plank of the Ship's Quarters: a raised key with an art badge, a title and a control. */
function SettingRow({
  icon,
  title,
  detail,
  trailing,
  onPress,
  destructive = false,
  accessibilityRole,
}: {
  icon: ImageSourcePropType;
  title: string;
  detail?: string;
  trailing?: React.ReactNode;
  onPress?: () => void;
  destructive?: boolean;
  accessibilityRole?: 'button' | 'link';
}) {
  const face = (pressed: boolean) => (
    <>
      <View style={styles.plankLedge} />
      <View
        style={[
          styles.plank,
          destructive && styles.plankDanger,
          pressed && styles.plankPressed,
        ]}
      >
        <View pointerEvents="none" style={styles.plankSheen} />
        <View style={[styles.rowBadge, destructive && styles.rowBadgeDanger]}>
          <Image source={icon} fadeDuration={0} resizeMode="contain" style={styles.rowBadgeArt} />
        </View>
        <View style={styles.rowText}>
          <Text style={[styles.rowTitle, destructive && styles.rowTitleDestructive]}>{title}</Text>
          {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
        </View>
        {trailing}
      </View>
    </>
  );
  if (!onPress) return <View style={styles.plankBox}>{face(false)}</View>;
  return (
    <Pressable
      onPressIn={playSmallButtonTap}
      onPress={onPress}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={title}
      style={styles.plankBox}
    >
      {({ pressed }) => face(pressed)}
    </Pressable>
  );
}

/** The game's own switch: a gold peg that sits at one end of an inked slot. */
function PlankToggle({
  value,
  onChange,
  disabled = false,
  tone = 'emerald',
  accessibilityLabel,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  tone?: 'emerald' | 'violet';
  accessibilityLabel: string;
}) {
  return (
    <Pressable
      onPressIn={disabled ? undefined : playSmallButtonTap}
      onPress={() => onChange(!value)}
      disabled={disabled}
      hitSlop={10}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.toggle,
        value && (tone === 'violet' ? styles.toggleOnViolet : styles.toggleOnEmerald),
        disabled && styles.toggleDisabled,
      ]}
    >
      {value ? <Text style={[styles.toggleText, styles.toggleTextOn]}>ON</Text> : null}
      <View style={[styles.togglePeg, value && styles.togglePegOn]} />
      {value ? null : <Text style={styles.toggleText}>OFF</Text>}
    </Pressable>
  );
}

/** Marks a plank that opens a page outside the app. */
function GoBadge() {
  return (
    <View style={styles.goBadge}>
      <Text style={styles.goBadgeText}>↗</Text>
    </View>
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
    return <ConnectScreenContent auth={resolvedAuth} onShowHowToPlay={props.onShowHowToPlay} />;
  }

  return <ConnectScreenStandalone />;
}

export default ConnectScreen;

const { colors, type, fonts } = pirateTheme;

// The inks of the Blitz poster's printed panel (components/art/WantedPoster.tsx)
const PRINT_INK = '#331F12';
const PRINT_MUTED = '#52371E';
const PRINT_EMERALD = '#116B4A';
const PRINT_CRIMSON = '#A81F1A';

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  settingsScroll: {
    flex: 1,
    marginTop: 14,
  },
  scroll: {
    paddingBottom: 28,
  },
  grow: {
    flex: 1,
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
  posterKickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 4,
    marginRight: 58,
  },
  posterRankPill: {
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.sepiaInk,
    backgroundColor: 'rgba(36, 23, 14, 0.1)',
  },
  posterRankText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 10.5,
    lineHeight: 13,
    letterSpacing: 1.2,
    color: colors.sepiaInk,
  },
  posterSgtPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.seekerHakiViolet,
  },
  posterSgtText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 13,
    color: colors.ivory,
  },
  rankProgressNote: {
    ...type.label,
    fontSize: 10.5,
    lineHeight: 14,
    color: colors.sepiaMuted,
    textAlign: 'center',
    marginTop: 8,
  },
  posterActions: {
    width: '90%',
    maxWidth: 440,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginTop: 14,
  },
  posterActionBtn: {
    flex: 1,
  },
  actionGlyph: {
    fontFamily: fonts.hudBold,
    fontSize: 16,
    color: colors.ivory,
  },
  nameEditor: {
    width: '90%',
    maxWidth: 460,
    alignSelf: 'center',
    marginTop: 12,
    padding: 14,
    gap: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(19, 39, 74, 0.94)',
    borderWidth: 2,
    borderColor: colors.ink,
  },
  nameEditorLabel: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 11,
    color: colors.treasureGold,
  },
  nameInput: {
    ...type.bodyBold,
    color: colors.ivory,
    backgroundColor: 'rgba(11, 26, 51, 0.85)',
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: 'rgba(163, 184, 217, 0.3)',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  nameEditorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  posterWallet: {
    ...type.poster,
    color: colors.sepiaInk,
    marginRight: 64,
  },
  posterAddressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  posterAddress: {
    ...type.mono,
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 17,
    color: colors.sepiaMuted,
  },
  lowSolPill: {
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.strawHatRed,
    backgroundColor: 'rgba(217, 43, 43, 0.1)',
    alignItems: 'center',
  },
  lowSolPillText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    color: colors.strawHatRed,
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
  // The same printed panel as the Blitz poster's trading intel
  ledger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 10,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: 'rgba(51, 31, 18, 0.34)',
    backgroundColor: 'rgba(51, 31, 18, 0.065)',
    paddingLeft: 10,
    paddingRight: 9,
    paddingVertical: 7,
  },
  // A rubber stamp, struck a little crooked: two rules of the same ink round a wood-type figure
  ledgerStamp: {
    borderWidth: 2,
    borderRadius: 5,
    padding: 1.5,
    transform: [{ rotate: '-4deg' }],
  },
  ledgerStampBlank: {
    opacity: 0.45,
  },
  ledgerStampInner: {
    minWidth: 70,
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 3,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  ledgerStampText: {
    fontFamily: fonts.display,
    fontSize: 19,
    lineHeight: 25,
    includeFontPadding: false,
  },
  ledgerTally: {
    flex: 1,
    gap: 4,
  },
  ledgerLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  ledgerCount: {
    flex: 1,
    fontFamily: fonts.hudBold,
    fontSize: 11.5,
    lineHeight: 14,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  ledgerCountRight: {
    textAlign: 'right',
  },
  ledgerTitle: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 0.8,
    color: PRINT_MUTED,
    includeFontPadding: false,
  },
  ledgerBar: {
    position: 'relative',
    flexDirection: 'row',
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: PRINT_INK,
    backgroundColor: '#D6B882',
    overflow: 'hidden',
  },
  ledgerBarWon: {
    backgroundColor: '#158C60',
  },
  ledgerBarLost: {
    backgroundColor: '#C92B38',
  },
  ledgerBarHalf: {
    position: 'absolute',
    left: '50%',
    top: 0,
    bottom: 0,
    width: 1.5,
    marginLeft: -0.75,
    backgroundColor: 'rgba(244, 226, 184, 0.8)',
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
    gap: 6,
  },
  settingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 2,
    paddingBottom: 2,
  },
  settingsHeaderText: {
    fontFamily: fonts.display,
    fontSize: 17,
    lineHeight: 22,
    letterSpacing: 0.4,
    color: colors.treasureGold,
  },
  settingsHeaderRule: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 184, 0, 0.28)',
  },
  plankBox: {
    paddingBottom: 4,
  },
  plankLedge: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 4,
    bottom: 0,
    borderRadius: 15,
    backgroundColor: colors.ink,
  },
  plank: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 15,
    borderWidth: 2.5,
    borderColor: colors.ink,
    backgroundColor: colors.pirateHull,
    overflow: 'hidden',
  },
  plankDanger: {
    backgroundColor: '#34294C',
  },
  plankPressed: {
    transform: [{ translateY: 3 }],
  },
  plankSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  rowBadge: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: colors.abyssalSea,
  },
  rowBadgeDanger: {
    backgroundColor: '#22183A',
  },
  rowBadgeArt: {
    width: 27,
    height: 27,
  },
  rowText: {
    flex: 1,
    gap: 1,
  },
  rowTitle: {
    fontFamily: fonts.hudBold,
    fontSize: 17,
    lineHeight: 21,
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: colors.ivory,
  },
  rowTitleDestructive: {
    color: colors.krakenCrimson,
  },
  rowDetail: {
    ...type.caption,
    fontSize: 12.5,
    lineHeight: 16,
    color: colors.slate,
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: colors.abyssalSea,
  },
  statusPillOn: {
    backgroundColor: colors.seekerHakiViolet,
  },
  rowValue: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 12,
    lineHeight: 15,
    color: colors.slate,
  },
  rowValueOn: {
    color: colors.ivory,
  },
  toggle: {
    width: 68,
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 3,
    borderRadius: 10,
    borderWidth: 2.5,
    borderColor: colors.ink,
    backgroundColor: colors.abyssalSea,
  },
  toggleOnEmerald: {
    backgroundColor: colors.emeraldInk,
  },
  toggleOnViolet: {
    backgroundColor: colors.seekerHakiViolet,
  },
  toggleDisabled: {
    opacity: 0.5,
  },
  togglePeg: {
    width: 24,
    height: 21,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: colors.slate,
  },
  togglePegOn: {
    backgroundColor: colors.treasureGold,
  },
  toggleText: {
    flex: 1,
    textAlign: 'center',
    fontFamily: fonts.hudBold,
    fontSize: 11.5,
    lineHeight: 14,
    letterSpacing: 0.8,
    color: colors.slate,
  },
  toggleTextOn: {
    color: colors.ivory,
  },
  goBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: colors.treasureGold,
  },
  goBadgeText: {
    fontFamily: fonts.hudBold,
    fontSize: 17,
    lineHeight: 20,
    color: colors.ink,
  },
});
