import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { JollyRogerIcon, MeraFlameIcon } from '../components/OnePieceIcons';
import {
  useMwaAuth,
  useOptionalMwaAuthContext,
  type UseMwaAuthReturn,
} from '../hooks/useMwaAuth';
import { ApiError, apiClient } from '../services/apiClient';
import { pirateTheme } from '../theme/pirateTheme';
import type { LeaderboardEntry } from '../types/api';

export interface LeaderboardScreenProps {
  auth?: UseMwaAuthReturn;
  onNavigateToConnect?: () => void;
}

export function truncateLeaderboardWallet(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 5)}...${address.slice(-4)}`;
}

function EmperorPodium({
  topThree,
  walletAddress,
}: {
  topThree: LeaderboardEntry[];
  walletAddress: string | null;
}) {
  if (topThree.length === 0) return null;
  const [first, second, third] = topThree;
  const slots = [
    second ? { entry: second, tier: '2ND', heightStyle: styles.podiumSilver } : null,
    first ? { entry: first, tier: '1ST', heightStyle: styles.podiumGold } : null,
    third ? { entry: third, tier: '3RD', heightStyle: styles.podiumBronze } : null,
  ].filter(Boolean) as Array<{
    entry: LeaderboardEntry;
    tier: string;
    heightStyle: object;
  }>;

  return (
    <View style={styles.podiumContainer}>
      <View style={styles.podiumHeaderRow}>
        <JollyRogerIcon size={18} />
        <Text style={styles.podiumHeaderText}>GRAND LINE EMPERORS</Text>
      </View>
      <View style={styles.podiumRow}>
        {slots.map(({ entry, tier, heightStyle }) => {
          const isMe = Boolean(walletAddress && entry.wallet_address === walletAddress);
          return (
            <View
              key={entry.wallet_address}
              style={[
                styles.podiumCard,
                heightStyle,
                isMe && styles.podiumCardCaller,
              ]}
            >
              <Text style={styles.podiumTier}>{tier}</Text>
              <Text style={styles.podiumWallet} numberOfLines={1}>
                {truncateLeaderboardWallet(entry.wallet_address)}
              </Text>
              <Text style={styles.podiumPoints}>{entry.total_points}p</Text>
              <Text style={styles.podiumRecord}>
                {entry.wins}W-{entry.losses}L
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function LeaderboardRow({
  entry,
  isCaller,
}: {
  entry: LeaderboardEntry;
  isCaller: boolean;
}) {
  const isTop3 = entry.rank <= 3;
  return (
    <View
      style={[
        styles.entryRow,
        isTop3 && styles.topThreeRow,
        isCaller && styles.callerHighlightRow,
      ]}
    >
      <View
        style={[
          styles.rankBadge,
          entry.rank === 1
            ? styles.rankGold
            : entry.rank === 2
              ? styles.rankSilver
              : entry.rank === 3
                ? styles.rankBronze
                : styles.rankDefault,
        ]}
      >
        <Text
          style={[
            styles.rankText,
            isTop3 && styles.rankTextDark,
          ]}
        >
          #{entry.rank}
        </Text>
      </View>

      <View style={styles.walletCol}>
        <View style={styles.walletTopLine}>
          <Text style={styles.walletText}>
            {truncateLeaderboardWallet(entry.wallet_address)}
          </Text>
          {entry.has_seeker_sgt === 1 ? (
            <View style={styles.sgtBadge}>
              <Text style={styles.sgtBadgeText}>SGT 2X</Text>
            </View>
          ) : null}
          {isCaller ? (
            <View style={styles.youBadge}>
              <Text style={styles.youBadgeText}>YOU</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.recordText}>
          {entry.wins}W - {entry.losses}L • Streak {entry.current_streak} (Best{' '}
          {entry.best_streak})
        </Text>
      </View>

      <View style={styles.pointsCol}>
        <Text style={styles.pointsValue}>{entry.total_points}</Text>
        <Text style={styles.pointsUnit}>PTS</Text>
      </View>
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

  const fetchBoard = useCallback(async (refresh = false) => {
    if (refresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError(null);

    try {
      const res = await apiClient.getLeaderboard();
      setEntries(res.entries ?? []);
      setCallerRank(res.caller_rank ?? null);
      setUpdatedAt(res.updated_at ?? null);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to load Grand Line Bounty Board.';
      setError(msg);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchBoard(false);
  }, [fetchBoard, walletAddress]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.container}>
        {/* Header */}
        <View style={styles.headerRow}>
          <View style={styles.headerTextCol}>
            <Text style={styles.screenTitle}>GRAND LINE BOUNTY BOARD</Text>
            <Text style={styles.screenSubtitle}>
              Top 50 Pirates • Seeker SGT Grants 2x Bounty Points
            </Text>
          </View>
          <Pressable
            onPress={() => void fetchBoard(true)}
            style={({ pressed }) => [
              styles.refreshChip,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.refreshChipText}>↻ SYNC</Text>
          </Pressable>
        </View>

        {/* Pinned Caller Rank Card */}
        {callerRank ? (
          <View style={styles.callerCard}>
            <View style={styles.callerHeader}>
              <Text style={styles.callerTitle}>YOUR CAPTAIN BOUNTY</Text>
              {callerRank.has_seeker_sgt === 1 ? (
                <View style={styles.sgtBadge}>
                  <Text style={styles.sgtBadgeText}>SEEKER SGT 2X</Text>
                </View>
              ) : null}
            </View>
            <View style={styles.callerStatsRow}>
              <View style={styles.callerStatBox}>
                <Text style={styles.callerStatLabel}>RANK</Text>
                <Text style={styles.callerStatVal}>#{callerRank.rank}</Text>
              </View>
              <View style={styles.callerStatBox}>
                <Text style={styles.callerStatLabel}>POINTS</Text>
                <Text style={styles.callerStatVal}>
                  {callerRank.total_points}
                </Text>
              </View>
              <View style={styles.callerStatBox}>
                <Text style={styles.callerStatLabel}>W / L</Text>
                <Text style={styles.callerStatVal}>
                  {callerRank.wins}/{callerRank.losses}
                </Text>
              </View>
              <View style={styles.callerStatBox}>
                <Text style={styles.callerStatLabel}>BEST</Text>
                <View style={styles.inlineIconRow}>
                  <Text style={styles.callerStatVal}>
                    {callerRank.best_streak}
                  </Text>
                  <MeraFlameIcon size={15} />
                </View>
              </View>
            </View>
          </View>
        ) : !isConnected ? (
          <View style={styles.guestPromptCard}>
            <Text style={styles.guestPromptText}>
              Connect your Solana wallet to pin your global rank & claim Arcade
              streaks.
            </Text>
            {onNavigateToConnect ? (
              <Pressable
                onPress={onNavigateToConnect}
                style={({ pressed }) => [
                  styles.connectSmallBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.connectSmallBtnText}>CONNECT</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {isLoading ? (
          <View style={styles.centerCard}>
            <ActivityIndicator size="large" color={pirateTheme.colors.treasureGold} />
            <Text style={styles.centerText}>Tallying Grand Line bounties...</Text>
          </View>
        ) : error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable
              onPress={() => void fetchBoard(false)}
              style={styles.retryButton}
            >
              <Text style={styles.retryButtonText}>RETRY</Text>
            </Pressable>
          </View>
        ) : (
          <FlatList
            data={entries.length >= 3 ? entries.slice(3) : entries}
            keyExtractor={(item) => `${item.rank}-${item.wallet_address}`}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            ListHeaderComponent={
              entries.length >= 3 ? (
                <EmperorPodium
                  topThree={entries.slice(0, 3)}
                  walletAddress={walletAddress}
                />
              ) : undefined
            }
            refreshControl={
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={() => void fetchBoard(true)}
                tintColor={pirateTheme.colors.treasureGold}
                colors={[pirateTheme.colors.treasureGold]}
              />
            }
            renderItem={({ item }) => (
              <LeaderboardRow
                entry={item}
                isCaller={Boolean(
                  walletAddress && item.wallet_address === walletAddress,
                )}
              />
            )}
            ListEmptyComponent={
              <View style={styles.centerCard}>
                <Text style={styles.centerText}>
                  No bounties posted yet. Play Blitz or Arcade to claim #1!
                </Text>
              </View>
            }
            ListFooterComponent={
              updatedAt ? (
                <Text style={styles.updatedAtText}>
                  Cached snapshot • {new Date(updatedAt).toLocaleTimeString()}
                </Text>
              ) : undefined
            }
          />
        )}
      </View>
    </SafeAreaView>
  );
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

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: pirateTheme.colors.abyssalSea,
  },
  container: {
    flex: 1,
    paddingHorizontal: pirateTheme.spacing.lg,
    paddingTop: pirateTheme.spacing.md,
    gap: pirateTheme.spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: pirateTheme.spacing.sm,
  },
  headerTextCol: {
    flex: 1,
    gap: 2,
  },
  screenTitle: {
    ...pirateTheme.typography.heroTitle,
    fontSize: 21,
    color: pirateTheme.colors.treasureGold,
  },
  screenSubtitle: {
    ...pirateTheme.typography.muted,
    fontSize: 12,
  },
  refreshChip: {
    backgroundColor: pirateTheme.colors.pirateHull,
    paddingHorizontal: pirateTheme.spacing.md,
    paddingVertical: 7,
    borderRadius: pirateTheme.radii.pill,
    ...pirateTheme.celBorder(2, pirateTheme.colors.treasureGold),
  },
  refreshChipText: {
    fontSize: 11,
    fontWeight: '900',
    color: pirateTheme.colors.treasureGold,
    letterSpacing: 0.7,
  },
  callerCard: {
    ...pirateTheme.surfaces.wantedPoster,
    padding: pirateTheme.spacing.md,
    gap: pirateTheme.spacing.sm,
  },
  callerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  callerTitle: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1,
    color: pirateTheme.colors.ink,
  },
  callerStatsRow: {
    flexDirection: 'row',
    gap: pirateTheme.spacing.xs + 2,
  },
  callerStatBox: {
    flex: 1,
    backgroundColor: pirateTheme.colors.parchmentEdge,
    borderRadius: pirateTheme.radii.sm,
    padding: pirateTheme.spacing.xs + 2,
    alignItems: 'center',
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  callerStatLabel: {
    fontSize: 9,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    opacity: 0.7,
  },
  callerStatVal: {
    fontSize: 14,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    fontVariant: ['tabular-nums'],
  },
  guestPromptCard: {
    ...pirateTheme.surfaces.hullCard,
    padding: pirateTheme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: pirateTheme.spacing.sm,
  },
  guestPromptText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: pirateTheme.colors.slate,
  },
  connectSmallBtn: {
    ...pirateTheme.surfaces.goldAction,
    paddingHorizontal: pirateTheme.spacing.md,
    paddingVertical: 8,
  },
  connectSmallBtnText: {
    fontSize: 11,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
  },
  listContent: {
    gap: pirateTheme.spacing.sm,
    paddingBottom: pirateTheme.spacing.xxl,
  },
  entryRow: {
    ...pirateTheme.surfaces.hullCard,
    padding: pirateTheme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: pirateTheme.spacing.sm + 2,
  },
  topThreeRow: {
    borderColor: pirateTheme.colors.treasureGold,
  },
  callerHighlightRow: {
    borderColor: pirateTheme.colors.seaDevilEmerald,
  },
  rankBadge: {
    width: 42,
    height: 42,
    borderRadius: pirateTheme.radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    ...pirateTheme.celBorder(2, pirateTheme.colors.ink),
  },
  rankGold: {
    backgroundColor: pirateTheme.colors.treasureGold,
  },
  rankSilver: {
    backgroundColor: '#D6E0F0',
  },
  rankBronze: {
    backgroundColor: '#D98A4E',
  },
  rankDefault: {
    backgroundColor: pirateTheme.colors.abyssalSea,
  },
  rankText: {
    fontSize: 13,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
    fontVariant: ['tabular-nums'],
  },
  rankTextDark: {
    color: pirateTheme.colors.ink,
  },
  walletCol: {
    flex: 1,
    gap: 3,
  },
  walletTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  walletText: {
    fontSize: 14,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
    fontVariant: ['tabular-nums'],
  },
  sgtBadge: {
    ...pirateTheme.surfaces.hakiBadge,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  sgtBadgeText: {
    fontSize: 9,
    fontWeight: '900',
    color: pirateTheme.colors.ivory,
    letterSpacing: 0.6,
  },
  youBadge: {
    backgroundColor: pirateTheme.colors.seaDevilEmerald,
    borderRadius: pirateTheme.radii.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
    ...pirateTheme.celBorder(1.5, pirateTheme.colors.ink),
  },
  youBadgeText: {
    fontSize: 9,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
  },
  recordText: {
    fontSize: 11,
    fontWeight: '600',
    color: pirateTheme.colors.slate,
    fontVariant: ['tabular-nums'],
  },
  pointsCol: {
    alignItems: 'flex-end',
  },
  pointsValue: {
    fontSize: 17,
    fontWeight: '900',
    color: pirateTheme.colors.treasureGold,
    fontVariant: ['tabular-nums'],
  },
  pointsUnit: {
    fontSize: 9,
    fontWeight: '800',
    color: pirateTheme.colors.slate,
    letterSpacing: 0.8,
  },
  centerCard: {
    ...pirateTheme.surfaces.hullCard,
    padding: pirateTheme.spacing.xl,
    alignItems: 'center',
    gap: pirateTheme.spacing.sm,
  },
  centerText: {
    ...pirateTheme.typography.muted,
    textAlign: 'center',
  },
  errorCard: {
    ...pirateTheme.surfaces.hullCard,
    borderColor: pirateTheme.colors.krakenCrimson,
    padding: pirateTheme.spacing.lg,
    gap: pirateTheme.spacing.md,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '700',
    color: pirateTheme.colors.ivory,
  },
  retryButton: {
    ...pirateTheme.surfaces.goldAction,
    paddingVertical: 10,
    alignItems: 'center',
  },
  retryButtonText: {
    fontSize: 12,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
  },
  updatedAtText: {
    fontSize: 11,
    fontWeight: '600',
    color: pirateTheme.colors.slate,
    textAlign: 'center',
    marginTop: pirateTheme.spacing.xs,
  },
  podiumContainer: {
    marginBottom: pirateTheme.spacing.sm,
    gap: pirateTheme.spacing.sm,
  },
  podiumHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  podiumHeaderText: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1.2,
    color: pirateTheme.colors.treasureGold,
  },
  podiumRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: pirateTheme.spacing.sm,
  },
  podiumCard: {
    flex: 1,
    borderRadius: pirateTheme.radii.md,
    padding: pirateTheme.spacing.sm,
    alignItems: 'center',
    gap: 3,
    ...pirateTheme.celBorder(3, pirateTheme.colors.ink),
    ...pirateTheme.celShadow(3, 3, pirateTheme.colors.ink),
  },
  podiumGold: {
    backgroundColor: pirateTheme.colors.treasureGold,
    paddingVertical: pirateTheme.spacing.md,
  },
  podiumSilver: {
    backgroundColor: pirateTheme.colors.parchment,
    paddingVertical: pirateTheme.spacing.sm,
  },
  podiumBronze: {
    backgroundColor: pirateTheme.colors.parchmentEdge,
    paddingVertical: pirateTheme.spacing.sm,
  },
  podiumCardCaller: {
    borderColor: pirateTheme.colors.seaDevilEmerald,
  },
  podiumTier: {
    fontSize: 11,
    fontWeight: '900',
    color: pirateTheme.colors.strawHatRed,
    letterSpacing: 0.8,
  },
  podiumWallet: {
    fontSize: 11,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
  },
  podiumPoints: {
    fontSize: 16,
    fontWeight: '900',
    color: pirateTheme.colors.ink,
    fontVariant: ['tabular-nums'],
  },
  podiumRecord: {
    fontSize: 10,
    fontWeight: '800',
    color: pirateTheme.colors.ink,
    opacity: 0.75,
  },
  inlineIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pressed: {
    transform: [{ translateX: 2 }, { translateY: 2 }],
  },
});
