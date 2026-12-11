import { Hono } from 'hono';
import { optionalAuth, requireAuth } from '../middleware/auth';
import type { AppEnv, LeaderboardEntry, UserRow } from '../types';

const LEADERBOARD_CACHE_KEY = 'leaderboard:top50';
const LEADERBOARD_CACHE_TTL_SECONDS = 60;

interface CachedLeaderboard {
  updated_at: number;
  entries: LeaderboardEntry[];
  /** The same captains ranked by streak. Missing from boards cached before it existed. */
  streak_entries?: LeaderboardEntry[];
}

function toEntry(row: UserRow, rank: number): LeaderboardEntry {
  return {
    rank,
    wallet_address: row.wallet_address,
    captain_name: row.captain_name ?? null,
    has_seeker_sgt: row.has_seeker_sgt === 1 ? 1 : 0,
    total_points: Number(row.total_points ?? 0),
    current_streak: Number(row.current_streak ?? 0),
    best_streak: Number(row.best_streak ?? 0),
    wins: Number(row.wins ?? 0),
    losses: Number(row.losses ?? 0),
    skr_name: row.skr_name ?? null,
  };
}

/**
 * A captain's place on the streak board: best streak first, then the streak they are on now,
 * then bounty, then who signed on first. The ORDER BY of the streak board must say the same.
 */
async function computeUserStreakRank(db: D1Database, user: UserRow): Promise<number> {
  const rankRow = await db
    .prepare(
      `SELECT COUNT(*) + 1 AS rank
       FROM users
       WHERE best_streak > ?1
          OR (best_streak = ?1 AND current_streak > ?2)
          OR (best_streak = ?1 AND current_streak = ?2 AND total_points > ?3)
          OR (best_streak = ?1 AND current_streak = ?2 AND total_points = ?3 AND created_at < ?4)`
    )
    .bind(user.best_streak, user.current_streak, user.total_points, user.created_at)
    .first<{ rank: number }>();

  return Number(rankRow?.rank ?? 1);
}

async function computeUserRank(
  db: D1Database,
  user: UserRow
): Promise<number> {
  const rankRow = await db
    .prepare(
      `SELECT COUNT(*) + 1 AS rank
       FROM users
       WHERE total_points > ?
          OR (total_points = ? AND best_streak > ?)
          OR (total_points = ? AND best_streak = ? AND created_at < ?)`
    )
    .bind(
      user.total_points,
      user.total_points,
      user.best_streak,
      user.total_points,
      user.best_streak,
      user.created_at
    )
    .first<{ rank: number }>();

  return Number(rankRow?.rank ?? 1);
}

export const leaderboardRoutes = new Hono<AppEnv>();

leaderboardRoutes.get('/', optionalAuth, async (c) => {
  const walletAddress = c.get('walletAddress') ?? null;
  let cached: CachedLeaderboard | null = null;

  try {
    const raw = await c.env.CACHE.get(LEADERBOARD_CACHE_KEY);
    if (raw) {
      cached = JSON.parse(raw) as CachedLeaderboard;
    }
  } catch {
    cached = null;
  }

  // A board cached before streaks were added is built again
  if (cached && !Array.isArray(cached.streak_entries)) cached = null;

  if (!cached) {
    const columns =
      'wallet_address, captain_name, has_seeker_sgt, total_points, current_streak, best_streak, wins, losses, skr_name';
    const [rows, streakRows] = await Promise.all([
      c.env.DB.prepare(
        `SELECT ${columns}
         FROM users
         ORDER BY total_points DESC, best_streak DESC, created_at ASC
         LIMIT 50`
      ).all<UserRow>(),
      c.env.DB.prepare(
        `SELECT ${columns}
         FROM users
         WHERE best_streak > 0
         ORDER BY best_streak DESC, current_streak DESC, total_points DESC, created_at ASC
         LIMIT 50`
      ).all<UserRow>(),
    ]);

    cached = {
      updated_at: Date.now(),
      entries: (rows.results ?? []).map((row, idx) => toEntry(row, idx + 1)),
      streak_entries: (streakRows.results ?? []).map((row, idx) => toEntry(row, idx + 1)),
    };

    await c.env.CACHE.put(LEADERBOARD_CACHE_KEY, JSON.stringify(cached), {
      expirationTtl: LEADERBOARD_CACHE_TTL_SECONDS,
    });
  }
  const streakEntries = cached.streak_entries ?? [];

  let callerRank: LeaderboardEntry | null = null;
  let callerStreakRank: number | null = null;
  if (walletAddress) {
    const inTop50 = cached.entries.find((e) => e.wallet_address === walletAddress);
    const inStreakTop50 = streakEntries.find((e) => e.wallet_address === walletAddress);
    callerRank = inTop50 ?? null;
    callerStreakRank = inStreakTop50?.rank ?? null;
    if (!inTop50 || !inStreakTop50) {
      const callerRow = await c.env.DB.prepare(
        'SELECT * FROM users WHERE wallet_address = ?'
      )
        .bind(walletAddress)
        .first<UserRow>();

      if (callerRow && !inTop50) {
        callerRank = toEntry(callerRow, await computeUserRank(c.env.DB, callerRow));
      }
      // No streak yet, no place on the streak board
      if (callerRow && !inStreakTop50 && Number(callerRow.best_streak ?? 0) > 0) {
        callerStreakRank = await computeUserStreakRank(c.env.DB, callerRow);
      }
    }
  }

  return c.json({
    updated_at: cached.updated_at,
    entries: cached.entries,
    caller_rank: callerRank,
    streak_entries: streakEntries,
    caller_streak_rank: callerStreakRank,
  });
});

/**
 * Guest Arcade rounds used to be credited here once the player signed in. Arcade points now
 * come only from ticketed runs, and a guest's charts are practice, so there is nothing to claim.
 * The route stays so an app that still offers the claim gets a reason, not a 404.
 */
leaderboardRoutes.post('/submit', requireAuth, (c) =>
  c.json(
    {
      error: 'Practice rounds no longer score. Buy a ticket to play the Arcade for points.',
      code: 'practice_only',
    },
    410
  )
);
