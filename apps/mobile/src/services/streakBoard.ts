import type { LeaderboardEntry, LeaderboardResponse } from '../types/api';

export interface StreakBoard {
  /** Captains in streak order; `rank` is the place on this board, not the bounty rank. */
  entries: LeaderboardEntry[];
  /** The signed-in captain's place on this board; null with no streak yet or when unknown. */
  callerRank: number | null;
}

/**
 * The board ranked by best streak. The server sends it ready-made; one that does not yet gets
 * the bounty board's captains put in streak order here, which covers the same top 50 only.
 */
export function streakBoard(board: LeaderboardResponse, walletAddress: string | null): StreakBoard {
  if (Array.isArray(board.streak_entries)) {
    return { entries: board.streak_entries, callerRank: board.caller_streak_rank ?? null };
  }
  const entries = (board.entries ?? [])
    .filter((entry) => entry.best_streak > 0)
    .sort(
      (a, b) =>
        b.best_streak - a.best_streak ||
        b.current_streak - a.current_streak ||
        b.total_points - a.total_points,
    )
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
  const mine = walletAddress
    ? entries.find((entry) => entry.wallet_address === walletAddress)
    : undefined;
  return { entries, callerRank: mine?.rank ?? null };
}

/** The first three of a board go up as wanted posters, however few there are; the rest are listed. */
export function splitPodium(entries: LeaderboardEntry[]): {
  podium: LeaderboardEntry[];
  rest: LeaderboardEntry[];
} {
  return { podium: entries.slice(0, 3), rest: entries.slice(3) };
}
