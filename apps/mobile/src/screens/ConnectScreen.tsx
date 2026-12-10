import React, { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import sealArt from '../../assets/art/seal-verified.png';
import { ART_WANTED } from '../components/art/assets';
import { Sprite } from '../components/art/Sprite';
import { ChunkyButton, GhostButton } from '../components/ui/Buttons';
import { ScreenHeader } from '../components/ui/Hud';
import { CheckIcon, EditIcon, RefreshIcon, ShareIcon } from '../components/ui/PirateIcons';
import {
  IS_DEV_BUILD,
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { FAUCET_URL } from '../services/errors';
import { formatCaptainShareText, shareWantedPoster } from '../services/posterShare';
import { pirateTheme } from '../theme/pirateTheme';
import { formatPoints, formatSol } from '../utils/format';
import { getPirateRank, resolveCaptainIdentity } from '../utils/pirateIdentity';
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
    isUpdatingProfile,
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
    updateCaptainName,
    signOut,
    clearError,
  } = auth;

  const captainPosterRef = useRef<ComponentRef<typeof View> | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [shareStatus, setShareStatus] = useState<string | null>(null);

  // Balance can change outside the app (faucet, payouts): re-read it whenever this tab opens
  useEffect(() => {
    if (isConnected) void refreshBalance();
  }, [isConnected, refreshBalance]);

  const lowOnSol =
    solBalanceLamports !== null &&
    solBalanceLamports < SOLANA_CONSTANTS.BLITZ_MIN_BALANCE_LAMPORTS;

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
      ? resolveCaptainIdentity(walletAddress, user.captain_name)
      : null;
  const rankInfo = user ? getPirateRank(user.total_points) : null;

  const openNameEditor = useCallback(() => {
    setNameDraft(user?.captain_name ?? '');
    setEditingName(true);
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
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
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
                {/* Selectable so it can be long-pressed and copied into the faucet */}
                <Text
                  style={styles.posterAddress}
                  selectable
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {truncateWallet(walletAddress)} · {walletAddress}
                </Text>
                <Text style={styles.posterCopyHint}>HOLD ADDRESS TO COPY FOR FAUCET</Text>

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
                      <RefreshIcon size={26} />
                    )}
                  </Pressable>
                </View>

                {lowOnSol ? (
                  <Pressable
                    onPress={() => void openFaucet()}
                    style={styles.lowSolPill}
                    accessibilityRole="link"
                    accessibilityLabel="Low Devnet SOL balance. Open Solana faucet"
                  >
                    <Text style={styles.lowSolPillText}>
                      LOW SOL FOR 0.05 WAGER · GET FREE DEVNET SOL ↗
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
          </>
        ) : (
          <View style={styles.hero}>
            <Sprite name="flagWave" width={124} />
            <Text style={styles.logo}>RugRush</Text>
            <Text style={styles.tagline}>Swipe memecoins. Dodge rugs.</Text>
            <View style={styles.highlights}>
              <HighlightChip title="15–60s Blitz" detail="0.05 → 0.095 SOL" tone="emerald" />
              <HighlightChip title="Rug Hunter" detail="DUMP +50% pts" tone="gold" />
              <HighlightChip title="Seeker SGT" detail="2× pts + X-Ray" tone="violet" />
            </View>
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
          <View style={styles.settingsHeader}>
            <Text style={styles.settingsHeaderText}>SHIP&apos;S QUARTERS</Text>
            <Text style={styles.settingsHeaderSub}>PERKS &amp; DEVNET</Text>
          </View>
          <SettingRow
            title="Seeker perks"
            detail="Genesis Token holders earn double points and a free X-ray each session."
            trailing={
              <View style={[styles.statusPill, hasSeekerSgt && styles.statusPillOn]}>
                <Text style={[styles.rowValue, hasSeekerSgt && styles.rowValueOn]}>
                  {hasSeekerSgt ? '2× ON' : 'OFF'}
                </Text>
              </View>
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
              detail="Play 15s–60s Blitz rounds locally without Devnet SOL or wallet signing."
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
            last={!isConnected}
            onPress={() => void openFaucet()}
            accessibilityRole="link"
            trailing={<Text style={styles.rowChevron}>↗</Text>}
          />
          {isConnected ? (
            <SettingRow
              title="Sign out"
              destructive
              last
              onPress={confirmSignOut}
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

function HighlightChip({
  title,
  detail,
  tone,
}: {
  title: string;
  detail: string;
  tone: 'emerald' | 'gold' | 'violet';
}) {
  const accent =
    tone === 'emerald'
      ? colors.seaDevilEmerald
      : tone === 'violet'
        ? colors.seekerHakiViolet
        : colors.treasureGold;
  return (
    <View style={[styles.highlightChip, { borderTopColor: accent }]}>
      <Text style={[styles.highlightTitle, { color: accent }]} numberOfLines={1}>
        {title}
      </Text>
      <Text style={styles.highlightDetail} numberOfLines={2}>
        {detail}
      </Text>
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
      style={({ pressed }) => [rowStyle, pressed && styles.rowPressed]}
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
    paddingBottom: 28,
  },
  grow: {
    flex: 1,
  },

  // ---- signed out
  hero: {
    flexGrow: 1,
    minHeight: 240,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 8,
  },
  logo: {
    fontFamily: fonts.display,
    fontSize: 46,
    lineHeight: 54,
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
  highlights: {
    flexDirection: 'row',
    gap: 8,
    width: '100%',
    maxWidth: 460,
    marginTop: 18,
  },
  highlightChip: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(19, 39, 74, 0.88)',
    borderWidth: 1.5,
    borderColor: 'rgba(163, 184, 217, 0.22)',
    borderTopWidth: 3,
    alignItems: 'center',
    gap: 2,
  },
  highlightTitle: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 11.5,
    lineHeight: 14,
  },
  highlightDetail: {
    ...type.caption,
    fontSize: 11,
    lineHeight: 14,
    color: colors.slate,
    textAlign: 'center',
  },
  dock: {
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 14,
    backgroundColor: 'rgba(11, 26, 51, 0.92)',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(163, 184, 217, 0.2)',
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
  posterAddress: {
    ...type.mono,
    fontSize: 13,
    lineHeight: 17,
    color: colors.sepiaMuted,
    marginTop: 4,
  },
  posterCopyHint: {
    fontFamily: fonts.hud,
    fontSize: 9.5,
    lineHeight: 12,
    letterSpacing: 0.9,
    color: colors.sepiaMuted,
    opacity: 0.72,
    marginTop: 2,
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
    marginTop: 20,
    borderRadius: 16,
    backgroundColor: 'rgba(19, 39, 74, 0.9)',
    borderWidth: 2,
    borderColor: colors.ink,
    overflow: 'hidden',
  },
  settingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 9,
    backgroundColor: 'rgba(11, 26, 51, 0.72)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(163, 184, 217, 0.25)',
  },
  settingsHeaderText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 12,
    color: colors.treasureGold,
  },
  settingsHeaderSub: {
    ...type.label,
    fontSize: 10.5,
    color: colors.slate,
    opacity: 0.75,
  },
  row: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  rowPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(163, 184, 217, 0.25)',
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
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: 'rgba(163, 184, 217, 0.3)',
    backgroundColor: 'rgba(11, 26, 51, 0.65)',
  },
  statusPillOn: {
    borderColor: colors.ink,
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
