import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, Image, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { ART_WANTED } from '../components/art/assets';
import { Sprite } from '../components/art/Sprite';
import { ChunkyButton, GhostButton } from '../components/ui/Buttons';
import { ScreenHeader } from '../components/ui/Hud';
import {
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { apiClient } from '../services/apiClient';
import { describeError } from '../services/errors';
import { pirateTheme } from '../theme/pirateTheme';
import type { LeaderboardEntry } from '../types/api';
import { playerLabel } from '../utils/format';

export interface LeaderboardScreenProps {
  auth?: UseMwaAuthReturn;
  onNavigateToConnect?: () => void;
}

export function truncateLeaderboardWallet(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 5)}...${address.slice(-4)}`;
}

const PODIUM_ORDER = [1, 0, 2] as const;
const PODIUM_TILT = ['-4deg', '0deg', '3.5deg'] as const;

/** The three biggest bounties, pinned up as wanted posters: the top bounty in the middle. */
function Podium({
  topThree,
  walletAddress,
}: {
  topThree: LeaderboardEntry[];
  walletAddress: string | null;
}) {
  return (
    <View style={styles.podium}>
      {PODIUM_ORDER.map((entryIndex, slot) => {
        const entry = topThree[entryIndex];
        if (!entry) return <View key={slot} style={styles.podiumSlot} />;
        const first = entryIndex === 0;
        const isMe = Boolean(walletAddress && entry.wallet_address === walletAddress);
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
            accessibilityLabel={`Rank ${entry.rank}, ${playerLabel(entry)}, ${
              entry.total_points
            } points${isMe ? ', you' : ''}`}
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
              <Text style={[styles.podiumRank, first && styles.podiumRankFirst]}>{entry.rank}</Text>
              <Text style={styles.podiumWallet} numberOfLines={1} ellipsizeMode="middle">
                {playerLabel(entry)}
              </Text>
              {/* A .skr name is a label, not proof of who this is: the address stays visible */}
              {entry.skr_name ? (
                <Text style={styles.podiumAddress} numberOfLines={1}>
                  {truncateLeaderboardWallet(entry.wallet_address)}
                </Text>
              ) : null}
              <View style={styles.podiumRule} />
              <View style={styles.podiumBountyRow}>
                <Image
                  source={ART_WANTED.bountyEmblem}
                  fadeDuration={0}
                  resizeMode="contain"
                  style={styles.podiumEmblem}
                />
                <Text style={styles.podiumPoints}>{entry.total_points}</Text>
              </View>
              <Text style={styles.podiumMeta}>
                {entry.wins}W · {entry.losses}L
              </Text>
            </View>
            <Image source={ART_WANTED.pin} fadeDuration={0} style={styles.podiumPin} />
          </View>
        );
      })}
    </View>
  );
}

/** Everyone below the podium is a line in the ledger, not a card. */
function LedgerEntry({ entry, isCaller }: { entry: LeaderboardEntry; isCaller: boolean }) {
  return (
    <View
      style={[styles.entry, isCaller && styles.entryCaller]}
      accessible
      accessibilityLabel={`Rank ${entry.rank}, ${playerLabel(entry)}, ${
        entry.total_points
      } points${isCaller ? ', you' : ''}`}
    >
      <Text style={styles.entryRank}>{entry.rank}</Text>
      <View style={styles.entryWho}>
        <View style={styles.entryNameRow}>
          <Text style={styles.entryWallet} numberOfLines={1} ellipsizeMode="middle">
            {playerLabel(entry)}
          </Text>
          {entry.has_seeker_sgt === 1 ? <Text style={styles.entrySgt}>2×</Text> : null}
          {isCaller ? <Text style={styles.entryYou}>YOU</Text> : null}
        </View>
        <Text style={styles.entryMeta} numberOfLines={1}>
          {entry.skr_name ? `${truncateLeaderboardWallet(entry.wallet_address)} · ` : ''}
          {entry.wins}W · {entry.losses}L · best streak {entry.best_streak}
        </Text>
      </View>
      <Text style={styles.entryPoints}>{entry.total_points}</Text>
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

  return (
    <View style={styles.root}>
      <ScreenHeader title="Bounties">
        <GhostButton
          onPress={() => void fetchBoard(true)}
          accessibilityLabel="Refresh the bounty board"
          disabled={isRefreshing}
        >
          {isRefreshing ? (
            <Sprite name="helmSpin" width={20} />
          ) : (
            <Text style={styles.refreshGlyph}>↻</Text>
          )}
        </GhostButton>
      </ScreenHeader>

      {isLoading ? (
        <View style={styles.center}>
          <Sprite name="helmSpin" width={72} />
          <Text style={styles.centerTitle}>Tallying bounties</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.centerTitle}>Board unreadable</Text>
          <Text style={styles.centerText}>{error}</Text>
          <ChunkyButton label="Try again" onPress={() => void fetchBoard(false)} />
        </View>
      ) : (
        <FlatList
          data={entries.length >= 3 ? entries.slice(3) : entries}
          keyExtractor={(item) => `${item.rank}-${item.wallet_address}`}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            entries.length >= 3 ? (
              <Podium topThree={entries.slice(0, 3)} walletAddress={walletAddress} />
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
            />
          )}
          ListEmptyComponent={
            entries.length === 0 ? (
              <View style={styles.center}>
                <Text style={styles.centerTitle}>No bounties yet</Text>
                <Text style={styles.centerText}>Play a round and take the top spot.</Text>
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
        <View style={styles.youBar} accessible accessibilityLabel={`Your rank ${callerRank.rank}`}>
          <Text style={styles.youRank}>#{callerRank.rank}</Text>
          <View style={styles.youStats}>
            <View style={styles.youStat}>
              <Sprite name="coinSpin" width={20} />
              <Text style={styles.youValue}>{callerRank.total_points}</Text>
            </View>
            <View style={styles.youStat}>
              <Sprite name="flame" width={20} playing={callerRank.current_streak > 0} />
              <Text style={styles.youValue}>{callerRank.current_streak}</Text>
            </View>
            <Text style={styles.youMeta}>
              {callerRank.wins}W · {callerRank.losses}L
            </Text>
          </View>
          {callerRank.has_seeker_sgt === 1 ? <Text style={styles.youSgt}>2× PTS</Text> : null}
        </View>
      ) : !isConnected && onNavigateToConnect ? (
        <View style={styles.youBar}>
          <Text style={styles.youPrompt}>Connect a wallet to post your bounty</Text>
          <ChunkyButton label="Connect" compact onPress={onNavigateToConnect} />
        </View>
      ) : null}
    </View>
  );
}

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
  refreshGlyph: {
    fontFamily: fonts.hudBold,
    fontSize: 20,
    lineHeight: 22,
    color: colors.ivory,
  },
  list: {
    paddingBottom: 16,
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
  podiumRank: {
    fontFamily: fonts.display,
    fontSize: 32,
    lineHeight: 38,
    color: colors.sepiaInk,
  },
  podiumRankFirst: {
    fontSize: 44,
    lineHeight: 50,
    color: colors.strawHatRed,
  },
  podiumWallet: {
    ...type.mono,
    // Full width of the poster, so a long .skr name is cut with an ellipsis inside its edges
    alignSelf: 'stretch',
    paddingHorizontal: 6,
    textAlign: 'center',
    fontSize: 12,
    lineHeight: 15,
    color: colors.sepiaInk,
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
    fontSize: 20,
    lineHeight: 23,
    color: colors.sepiaInk,
  },
  podiumMeta: {
    ...type.label,
    fontSize: 11,
    lineHeight: 14,
    color: colors.sepiaMuted,
  },

  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 11,
    paddingHorizontal: 20,
  },
  entryCaller: {
    backgroundColor: 'rgba(255, 184, 0, 0.1)',
    borderLeftWidth: 4,
    borderLeftColor: colors.treasureGold,
    paddingLeft: 16,
  },
  entryRank: {
    fontFamily: fonts.display,
    fontSize: 20,
    lineHeight: 26,
    width: 34,
    color: colors.slate,
  },
  entryWho: {
    flex: 1,
  },
  entryNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  entryWallet: {
    ...type.mono,
    fontSize: 17,
    lineHeight: 21,
    color: colors.ivory,
  },
  entrySgt: {
    ...type.label,
    fontFamily: fonts.hudBold,
    color: colors.seekerHakiViolet,
  },
  entryYou: {
    ...type.label,
    fontFamily: fonts.hudBold,
    color: colors.treasureGold,
  },
  entryMeta: {
    ...type.caption,
    color: colors.slate,
  },
  entryPoints: {
    ...type.value,
    fontSize: 22,
    lineHeight: 26,
    color: colors.treasureGold,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 20,
    backgroundColor: 'rgba(163, 184, 217, 0.28)',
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

  youBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 20,
    paddingVertical: 10,
    backgroundColor: colors.parchment,
    borderTopWidth: 3,
    borderBottomWidth: 3,
    borderColor: colors.ink,
  },
  youRank: {
    fontFamily: fonts.display,
    fontSize: 26,
    lineHeight: 32,
    color: colors.ink,
  },
  youStats: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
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
  youSgt: {
    ...type.label,
    fontFamily: fonts.hudBold,
    color: colors.seekerHakiViolet,
  },
  youPrompt: {
    ...type.bodyBold,
    flex: 1,
    color: colors.ink,
  },
});
