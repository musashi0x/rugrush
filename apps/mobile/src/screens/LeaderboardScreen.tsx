import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { ART_WANTED } from '../components/art/assets';
import { Sprite } from '../components/art/Sprite';
import { ChunkyButton, GhostButton } from '../components/ui/Buttons';
import { ScreenHeader } from '../components/ui/Hud';
import { RefreshIcon } from '../components/ui/PirateIcons';
import {
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { apiClient } from '../services/apiClient';
import { playSmallButtonTap } from '../services/arcadeSfx';
import { describeError } from '../services/errors';
import { splitPodium, streakBoard } from '../services/streakBoard';
import { pirateTheme } from '../theme/pirateTheme';
import { formatPoints } from '../utils/format';
import { getPirateRank, resolveCaptainIdentity } from '../utils/pirateIdentity';
import type { LeaderboardEntry, LeaderboardResponse } from '../types/api';

export interface LeaderboardScreenProps {
  auth?: UseMwaAuthReturn;
  onNavigateToConnect?: () => void;
}

export function truncateLeaderboardWallet(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 5)}...${address.slice(-4)}`;
}

export function formatWinRate(wins: number, losses: number): string | null {
  const total = wins + losses;
  if (!Number.isFinite(total) || total <= 0) return null;
  return `${Math.round((wins / total) * 100)}% WR`;
}

/** Which ranking is on show: by bounty points, or by best streak. */
type Board = 'bounty' | 'streak';
const BOARDS: { key: Board; label: string }[] = [
  { key: 'bounty', label: 'BOUNTY' },
  { key: 'streak', label: 'STREAK' },
];

const PODIUM_ORDER = [1, 0, 2] as const;
const PODIUM_TILT = ['-4deg', '0deg', '3.5deg'] as const;

/** The top three of a board, pinned up as wanted posters: first place in the middle. */
function Podium({
  topThree,
  walletAddress,
  board,
}: {
  topThree: LeaderboardEntry[];
  walletAddress: string | null;
  board: Board;
}) {
  return (
    <View style={styles.podium}>
      {PODIUM_ORDER.map((entryIndex, slot) => {
        const entry = topThree[entryIndex];
        if (!entry) return <View key={slot} style={styles.podiumSlot} />;
        const first = entryIndex === 0;
        const isMe = Boolean(walletAddress && entry.wallet_address === walletAddress);
        const identity = resolveCaptainIdentity(entry.wallet_address, entry.captain_name, entry.skr_name);
        const rankInfo = getPirateRank(entry.total_points);
        return (
          <View
            key={entry.wallet_address}
            style={[
              styles.podiumSlot,
              styles.podiumPoster,
              first && styles.podiumPosterFirst,
              { transform: [{ rotate: PODIUM_TILT[slot] }] },
            ]}
            accessible
            accessibilityLabel={`Rank ${entry.rank}, ${identity.displayName}, ${rankInfo.title}, ${
              board === 'streak'
                ? `best streak ${entry.best_streak}`
                : `${entry.total_points} points`
            }${isMe ? ', you' : ''}`}
          >
            <Image
              source={ART_WANTED.posterSheet}
              fadeDuration={0}
              resizeMode="stretch"
              style={[StyleSheet.absoluteFill, styles.podiumSheet, !first && styles.podiumSheetDim]}
            />
            <View style={[styles.podiumInner, first && styles.podiumInnerFirst]}>
              {isMe ? (
                <Text style={[styles.podiumKicker, first && styles.podiumKickerFirst]}>YOU</Text>
              ) : (
                <Image
                  source={ART_WANTED.wantedTitle}
                  fadeDuration={0}
                  resizeMode="contain"
                  style={[styles.podiumWantedArt, first && styles.podiumWantedArtFirst]}
                />
              )}
              <View style={styles.podiumRankRow}>
                <Text style={[styles.podiumRank, first && styles.podiumRankFirst]}>
                  #{entry.rank}
                </Text>
                {entry.has_seeker_sgt === 1 ? (
                  <View style={styles.podiumSgtPill}>
                    <Text style={styles.podiumSgtText}>2×</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.podiumName} numberOfLines={1} adjustsFontSizeToFit>
                {identity.displayName}
              </Text>
              <Text style={styles.podiumTier} numberOfLines={1}>
                {rankInfo.title.toUpperCase()}
              </Text>
              {/* A name is a label, not proof of who this is: the address stays visible */}
              <Text style={styles.podiumAddress} numberOfLines={1}>
                {truncateLeaderboardWallet(entry.wallet_address)}
              </Text>
              <View style={styles.podiumRule} />
              {board === 'streak' ? (
                <>
                  <View style={styles.podiumBountyRow}>
                    {/* The flame burns only while the captain is still on a streak */}
                    <Sprite name="flame" width={20} playing={entry.current_streak > 0} />
                    <Text style={styles.podiumPoints} numberOfLines={1} adjustsFontSizeToFit>
                      {entry.best_streak}
                    </Text>
                  </View>
                  <Text style={styles.podiumMeta} numberOfLines={1}>
                    {entry.current_streak > 0
                      ? `ON ${entry.current_streak} NOW`
                      : `${formatPoints(entry.total_points)} PTS`}
                  </Text>
                </>
              ) : (
                <>
                  <View style={styles.podiumBountyRow}>
                    <Image
                      source={ART_WANTED.bountyEmblem}
                      fadeDuration={0}
                      resizeMode="contain"
                      style={styles.podiumEmblem}
                    />
                    <Text style={styles.podiumPoints} numberOfLines={1} adjustsFontSizeToFit>
                      {formatPoints(entry.total_points)}
                    </Text>
                  </View>
                  <Text style={styles.podiumMeta} numberOfLines={1}>
                    {entry.wins}W · {entry.losses}L
                  </Text>
                </>
              )}
            </View>
            <Image source={ART_WANTED.pin} fadeDuration={0} style={styles.podiumPin} />
          </View>
        );
      })}
    </View>
  );
}

/** Everyone below the podium is a line in the ledger, not a card. */
function LedgerEntry({
  entry,
  isCaller,
  board,
}: {
  entry: LeaderboardEntry;
  isCaller: boolean;
  board: Board;
}) {
  const winRate = formatWinRate(entry.wins, entry.losses);
  const identity = resolveCaptainIdentity(entry.wallet_address, entry.captain_name, entry.skr_name);
  const rankInfo = getPirateRank(entry.total_points);
  return (
    <View
      style={[styles.entry, isCaller && styles.entryCaller]}
      accessible
      accessibilityLabel={`Rank ${entry.rank}, ${identity.displayName}, ${rankInfo.title}, ${
        board === 'streak' ? `best streak ${entry.best_streak}` : `${entry.total_points} points`
      }${isCaller ? ', you' : ''}`}
    >
      <Text style={[styles.entryRank, isCaller && styles.entryRankCaller]}>#{entry.rank}</Text>
      <View style={styles.entryWho}>
        <View style={styles.entryNameRow}>
          <Text style={styles.entryWallet} numberOfLines={1}>
            {identity.displayName}
          </Text>
          {entry.has_seeker_sgt === 1 ? (
            <View style={styles.entrySgtPill}>
              <Text style={styles.entrySgt}>2×</Text>
            </View>
          ) : null}
          {isCaller ? (
            <View style={styles.entryYouPill}>
              <Text style={styles.entryYou}>YOU</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.entryMeta} numberOfLines={1}>
          <Text style={[styles.entryTierInline, { color: rankInfo.accentColor }]}>
            {rankInfo.title}
          </Text>
          {/* A name is a label, not proof of who this is: the address stays visible */}
          {` · ${truncateLeaderboardWallet(entry.wallet_address)} · `}
          {board === 'streak'
            ? `${entry.current_streak > 0 ? `on ${entry.current_streak} now · ` : ''}${formatPoints(entry.total_points)} pts`
            : `${entry.wins}W/${entry.losses}L${winRate ? ` (${winRate})` : ''} · best ${entry.best_streak}`}
        </Text>
      </View>
      {board === 'streak' ? (
        <View style={styles.entryPointsCol}>
          <View style={styles.entryStreakRow}>
            <Sprite name="flame" width={20} playing={entry.current_streak > 0} />
            <Text style={styles.entryPoints}>{entry.best_streak}</Text>
          </View>
          <Text style={styles.entryPointsUnit}>BEST</Text>
        </View>
      ) : (
        <View style={styles.entryPointsCol}>
          <Text style={styles.entryPoints}>{formatPoints(entry.total_points)}</Text>
          <Text style={styles.entryPointsUnit}>PTS</Text>
        </View>
      )}
    </View>
  );
}

function LeaderboardScreenContent({
  auth,
  onNavigateToConnect,
}: {
  auth: UseMwaAuthReturn;
  onNavigateToConnect?: () => void;
}) {
  const { walletAddress, isConnected } = auth;
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [callerRank, setCallerRank] = useState<LeaderboardEntry | null>(null);
  const [board, setBoard] = useState<Board>('bounty');
  const [loaded, setLoaded] = useState<LeaderboardResponse | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadBoard = useCallback(async (isActive: () => boolean = () => true) => {
    try {
      const res = await apiClient.getLeaderboard();
      if (!isActive()) return;
      setEntries(res.entries ?? []);
      setCallerRank(res.caller_rank ?? null);
      setLoaded(res);
      setUpdatedAt(res.updated_at ?? null);
      setError(null);
    } catch (err) {
      if (!isActive()) return;
      setError(describeError(err, 'Could not load the Grand Line Bounty Board.'));
    } finally {
      if (isActive()) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, []);

  /** User-initiated reload: `refresh` keeps the list on screen and shows the pull spinner. */
  const fetchBoard = useCallback(
    (refresh = false) => {
      if (refresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);
      return loadBoard();
    },
    [loadBoard],
  );

  // Initial load, and again when the signed-in wallet changes (the pinned rank depends on it)
  useEffect(() => {
    let active = true;
    void (async () => {
      await loadBoard(() => active);
    })();
    return () => {
      active = false;
    };
  }, [loadBoard, walletAddress]);

  const streaks = loaded ? streakBoard(loaded, walletAddress) : NO_STREAKS;
  const shown = board === 'streak' ? streaks.entries : entries;
  const { podium, rest } = splitPodium(shown);

  return (
    <View style={styles.root}>
      <ScreenHeader title="Bounties">
        <View style={styles.boardSwitch} accessibilityRole="radiogroup">
          {BOARDS.map(({ key, label }) => {
            const selected = board === key;
            return (
              <Pressable
                key={key}
                onPressIn={playSmallButtonTap}
                onPress={() => setBoard(key)}
                style={[styles.boardChip, selected && styles.boardChipActive]}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={key === 'streak' ? 'Rank by best streak' : 'Rank by bounty'}
              >
                <Text style={[styles.boardChipText, selected && styles.boardChipTextActive]}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <GhostButton
          onPress={() => void fetchBoard(true)}
          accessibilityLabel="Refresh the bounty board"
          disabled={isRefreshing}
        >
          {/* Still when idle, turning while the board reloads */}
          <Sprite name="iconReload" width={28} playing={isRefreshing} />
        </GhostButton>
      </ScreenHeader>

      {isLoading ? (
        <View style={styles.center}>
          <Sprite name="helmSpin" width={72} />
          <Text style={styles.centerTitle}>Tallying bounties</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Sprite name="sceneTie" width={210} loopFps={6} />
          <Text style={styles.centerTitle}>Board unreadable</Text>
          <Text style={styles.centerText}>{error}</Text>
          <ChunkyButton
            icon={<RefreshIcon size={30} />}
            accessibilityLabel="Try loading bounty board again"
            onPress={() => void fetchBoard(false)}
            style={styles.retryBtn}
          />
        </View>
      ) : (
        <FlatList
          data={rest}
          extraData={board}
          keyExtractor={(item) => `${board}-${item.rank}-${item.wallet_address}`}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            podium.length > 0 ? (
              <>
                <Podium topThree={podium} walletAddress={walletAddress} board={board} />
                {rest.length > 0 ? (
                  <View style={styles.ledgerHeading}>
                    <Text style={styles.ledgerHeadingText}>
                      {board === 'streak' ? 'LONGEST STREAKS' : 'CREW STANDINGS'}
                    </Text>
                    <Text style={styles.ledgerHeadingCount}>{shown.length} pirates</Text>
                  </View>
                ) : null}
              </>
            ) : undefined
          }
          ItemSeparatorComponent={Separator}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => void fetchBoard(true)}
              tintColor={pirateTheme.colors.treasureGold}
              colors={[pirateTheme.colors.treasureGold]}
              progressBackgroundColor={pirateTheme.colors.pirateHull}
            />
          }
          renderItem={({ item }) => (
            <LedgerEntry
              entry={item}
              isCaller={Boolean(walletAddress && item.wallet_address === walletAddress)}
              board={board}
            />
          )}
          ListEmptyComponent={
            shown.length === 0 ? (
              <View style={styles.center}>
                <Sprite name="flagWave" width={120} />
                <Text style={styles.centerTitle}>
                  {board === 'streak' ? 'No streaks yet' : 'No bounties yet'}
                </Text>
                <Text style={styles.centerText}>
                  {board === 'streak'
                    ? 'Win a round and start the first one.'
                    : 'Play a round and take the top spot.'}
                </Text>
              </View>
            ) : undefined
          }
          ListFooterComponent={
            updatedAt ? (
              <Text style={styles.updatedAt}>
                Top 50 · updated {new Date(updatedAt).toLocaleTimeString()}
              </Text>
            ) : undefined
          }
        />
      )}

      {/* Your own standing stays within reach of the thumb, whatever the list shows */}
      {callerRank ? (
        <View
          style={styles.youBar}
          accessible
          accessibilityLabel={
            board === 'streak'
              ? streaks.callerRank
                ? `Your streak rank ${streaks.callerRank}`
                : 'You have no streak yet'
              : `Your rank ${callerRank.rank}`
          }
        >
          <View style={styles.youBarInner}>
            <View style={styles.youRankCol}>
              <Text style={styles.youRankKicker}>
                {getPirateRank(callerRank.total_points).title.toUpperCase()}
              </Text>
              <Text style={styles.youRank}>
                {board === 'streak'
                  ? streaks.callerRank
                    ? `#${streaks.callerRank}`
                    : '—'
                  : `#${callerRank.rank}`}
              </Text>
            </View>
            <View style={styles.youStats}>
              <View style={styles.youStat}>
                <Sprite name="coinSpin" width={20} />
                <Text style={styles.youValue}>{formatPoints(callerRank.total_points)}</Text>
              </View>
              <View style={styles.youStat}>
                <Sprite name="flame" width={20} playing={callerRank.current_streak > 0} />
                <Text style={styles.youValue}>{callerRank.current_streak}</Text>
              </View>
              <Text style={styles.youMeta} numberOfLines={1}>
                {board === 'streak'
                  ? `BEST ${callerRank.best_streak}`
                  : `${callerRank.wins}W · ${callerRank.losses}L`}
              </Text>
            </View>
            {callerRank.has_seeker_sgt === 1 ? (
              <View style={styles.youSgtPill}>
                <Text style={styles.youSgt}>2× PTS</Text>
              </View>
            ) : null}
          </View>
        </View>
      ) : !isConnected && onNavigateToConnect ? (
        <View style={styles.youBar}>
          <View style={styles.youBarInner}>
            <Text style={styles.youPrompt}>Connect a wallet to post your bounty</Text>
            <ChunkyButton label="Connect" compact onPress={onNavigateToConnect} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

const NO_STREAKS = { entries: [] as LeaderboardEntry[], callerRank: null };

function Separator() {
  return <View style={styles.separator} />;
}

function LeaderboardScreenStandalone({
  onNavigateToConnect,
}: {
  onNavigateToConnect?: () => void;
}) {
  const standaloneAuth = useMwaAuth();
  return (
    <LeaderboardScreenContent
      auth={standaloneAuth}
      onNavigateToConnect={onNavigateToConnect}
    />
  );
}

export function LeaderboardScreen(props: LeaderboardScreenProps) {
  const contextAuth = useOptionalMwaAuthContext();
  const resolvedAuth = props.auth ?? contextAuth;

  if (resolvedAuth) {
    return (
      <LeaderboardScreenContent
        auth={resolvedAuth}
        onNavigateToConnect={props.onNavigateToConnect}
      />
    );
  }

  return (
    <LeaderboardScreenStandalone
      onNavigateToConnect={props.onNavigateToConnect}
    />
  );
}

export default LeaderboardScreen;

const { colors, type, fonts } = pirateTheme;

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  list: {
    paddingBottom: 16,
  },
  // The same pill of chips as the Blitz round lengths
  boardSwitch: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    borderRadius: 999,
    backgroundColor: colors.pirateHull,
    borderWidth: 2,
    borderColor: colors.ink,
    gap: 2,
    ...pirateTheme.celShadow(0, 2, colors.ink),
  },
  boardChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  boardChipActive: {
    backgroundColor: colors.treasureGold,
    borderColor: colors.ink,
  },
  boardChipText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 12,
    lineHeight: 14,
    letterSpacing: 0.6,
    color: colors.slate,
  },
  boardChipTextActive: {
    color: colors.ink,
  },

  podium: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 22,
  },
  podiumSlot: {
    flex: 1,
  },
  podiumPoster: {
    position: 'relative',
  },
  podiumPosterFirst: {
    flex: 1.18,
  },
  podiumInner: {
    alignItems: 'center',
    paddingTop: 18,
    paddingBottom: 14,
    paddingHorizontal: 10,
  },
  podiumInnerFirst: {
    paddingBottom: 20,
  },
  podiumSheet: {
    width: '100%',
    height: '100%',
  },
  podiumSheetDim: {
    opacity: 0.9,
  },
  podiumPin: {
    position: 'absolute',
    top: -8,
    alignSelf: 'center',
    width: 20,
    height: 20,
  },
  podiumKicker: {
    fontFamily: fonts.display,
    fontSize: 10,
    lineHeight: 13,
    letterSpacing: 1.8,
    color: colors.sepiaInk,
  },
  podiumKickerFirst: {
    fontSize: 11,
    letterSpacing: 2.2,
  },
  podiumWantedArt: {
    width: '86%',
    height: 16,
    marginBottom: 2,
  },
  podiumWantedArtFirst: {
    height: 20,
  },
  podiumRankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  podiumRank: {
    fontFamily: fonts.display,
    fontSize: 28,
    lineHeight: 34,
    color: colors.sepiaInk,
  },
  podiumRankFirst: {
    fontSize: 38,
    lineHeight: 44,
    color: colors.strawHatRed,
  },
  podiumSgtPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.seekerHakiViolet,
  },
  podiumSgtText: {
    fontFamily: fonts.hudBold,
    fontSize: 10,
    lineHeight: 12,
    color: colors.ivory,
  },
  podiumName: {
    ...type.bodyBold,
    // Full width of the poster, so a long name shrinks or is cut inside its edges
    alignSelf: 'stretch',
    paddingHorizontal: 6,
    fontSize: 12.5,
    lineHeight: 15,
    color: colors.sepiaInk,
    textAlign: 'center',
  },
  podiumTier: {
    ...type.label,
    fontSize: 9.5,
    lineHeight: 12,
    letterSpacing: 1,
    color: colors.sepiaMuted,
  },
  podiumAddress: {
    ...type.mono,
    fontSize: 10,
    lineHeight: 13,
    color: colors.ink,
    opacity: 0.6,
  },
  podiumRule: {
    alignSelf: 'stretch',
    height: 2,
    marginVertical: 6,
    backgroundColor: colors.sepiaInk,
  },
  podiumBountyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  podiumEmblem: {
    width: 14,
    height: 14,
  },
  podiumPoints: {
    ...type.value,
    fontSize: 19,
    lineHeight: 22,
    color: colors.sepiaInk,
  },
  podiumMeta: {
    ...type.label,
    fontSize: 11,
    lineHeight: 14,
    color: colors.sepiaMuted,
  },

  ledgerHeading: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 6,
  },
  ledgerHeadingText: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 12,
    color: colors.treasureGold,
  },
  ledgerHeadingCount: {
    ...type.caption,
    color: colors.slate,
  },
  entry: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 20,
    backgroundColor: 'rgba(11, 26, 51, 0.45)',
  },
  entryCaller: {
    backgroundColor: 'rgba(255, 184, 0, 0.14)',
    borderLeftWidth: 4,
    borderLeftColor: colors.treasureGold,
    paddingLeft: 16,
  },
  entryRank: {
    fontFamily: fonts.display,
    fontSize: 18,
    lineHeight: 24,
    minWidth: 42,
    color: colors.slate,
  },
  entryRankCaller: {
    color: colors.treasureGold,
  },
  entryWho: {
    flex: 1,
  },
  entryNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  entryWallet: {
    ...type.bodyBold,
    fontSize: 16,
    lineHeight: 20,
    color: colors.ivory,
    flexShrink: 1,
  },
  entryTierInline: {
    fontFamily: fonts.hudBold,
    letterSpacing: 0.4,
  },
  entrySgtPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.seekerHakiViolet,
  },
  entrySgt: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 10.5,
    lineHeight: 13,
    color: colors.ivory,
  },
  entryYouPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.treasureGold,
  },
  entryYou: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 10.5,
    lineHeight: 13,
    color: colors.ink,
  },
  entryMeta: {
    ...type.caption,
    color: colors.slate,
    marginTop: 1,
  },
  entryPointsCol: {
    alignItems: 'flex-end',
  },
  entryStreakRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  entryPoints: {
    ...type.value,
    fontSize: 21,
    lineHeight: 24,
    color: colors.treasureGold,
  },
  entryPointsUnit: {
    ...type.label,
    fontSize: 10,
    lineHeight: 12,
    color: colors.slate,
    opacity: 0.75,
  },
  separator: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(163, 184, 217, 0.24)',
  },
  updatedAt: {
    ...type.caption,
    textAlign: 'center',
    color: colors.slate,
    marginTop: 14,
  },

  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    padding: 32,
  },
  centerTitle: {
    ...type.title,
    color: colors.ivory,
    textAlign: 'center',
  },
  centerText: {
    ...type.body,
    color: colors.slate,
    textAlign: 'center',
  },
  retryBtn: {
    minWidth: 140,
    alignSelf: 'center',
  },

  youBar: {
    backgroundColor: colors.parchment,
    borderTopWidth: 3,
    borderBottomWidth: 3,
    borderColor: colors.ink,
  },
  youBarInner: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  youRankCol: {
    alignItems: 'flex-start',
  },
  youRankKicker: {
    ...type.label,
    fontSize: 9.5,
    lineHeight: 11,
    color: colors.sepiaMuted,
  },
  youRank: {
    fontFamily: fonts.display,
    fontSize: 24,
    lineHeight: 28,
    color: colors.ink,
  },
  youStats: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  youStat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  youValue: {
    ...type.value,
    color: colors.ink,
  },
  youMeta: {
    ...type.label,
    color: colors.ink,
    opacity: 0.65,
  },
  youSgtPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.seekerHakiViolet,
  },
  youSgt: {
    ...type.label,
    fontFamily: fonts.hudBold,
    fontSize: 11,
    lineHeight: 14,
    color: colors.ivory,
  },
  youPrompt: {
    ...type.bodyBold,
    flex: 1,
    color: colors.ink,
  },
});
