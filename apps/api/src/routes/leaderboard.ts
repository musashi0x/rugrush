import { Hono } from 'hono';
import { optionalAuth, requireAuth } from '../middleware/auth';
import { verifyEd25519Signature } from '../services/solana';
import type { AppEnv, ArcadeRoundRow, LeaderboardEntry, UserRow } from '../types';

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

const SUBMIT_COOLDOWN_SECONDS = 600;
const SESSION_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Credits a guest Arcade session to the signed-in wallet.
 *
 * The client names a SESSION, not individual rounds: every resolved, uncredited guest round of
 * that session is credited together, wins and losses alike, in the order they were played. That
 * closes the hole where a player submitted only the rounds they had won. One session can be
 * credited once, and a wallet can claim one guest session per cooldown window.
 */
leaderboardRoutes.post('/submit', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;

  let body: {
    session_id?: unknown;
    signature?: unknown;
    message?: unknown;
    debug_sgt?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const sessionId =
    typeof body?.session_id === 'string' ? body.session_id.trim().toLowerCase() : '';
  const signature = typeof body?.signature === 'string' ? body.signature.trim() : '';
  const message = typeof body?.message === 'string' ? body.message : '';
  const debugSgt = typeof body?.debug_sgt === 'boolean' ? body.debug_sgt : false;

  if (!SESSION_ID_REGEX.test(sessionId)) {
    return c.json({ error: 'session_id is required' }, 400);
  }

  if (!signature || !message) {
    return c.json({ error: 'signature and message are required' }, 400);
  }

  const expectedMessage = `RugRush Leaderboard Submit: ${walletAddress}:${sessionId}`;
  if (message !== expectedMessage) {
    return c.json({ error: 'Signed message does not match expected format' }, 400);
  }

  const isValidSig = verifyEd25519Signature(walletAddress, expectedMessage, signature);
  if (!isValidSig) {
    return c.json({ error: 'Invalid Ed25519 signature' }, 401);
  }

  const user = await c.env.DB.prepare('SELECT * FROM users WHERE wallet_address = ?')
    .bind(walletAddress)
    .first<UserRow>();

  if (!user) {
    return c.json({ error: 'User profile not found' }, 404);
  }

  const roundsResult = await c.env.DB.prepare(
    `SELECT * FROM arcade_rounds
     WHERE session_id = ? AND resolved_at IS NOT NULL AND user_guess IS NOT NULL
     ORDER BY created_at ASC`
  )
    .bind(sessionId)
    .all<ArcadeRoundRow>();

  const rounds = roundsResult.results ?? [];
  if (rounds.length === 0) {
    return c.json({ error: 'No played rounds found for this session' }, 400);
  }

  if (rounds.some((r) => r.wallet_address !== null && r.wallet_address !== walletAddress)) {
    return c.json({ error: 'Session belongs to another wallet' }, 400);
  }

  if (rounds.every((r) => r.credited !== 0)) {
    return c.json({ error: 'Session was already credited' }, 409);
  }

  const cooldownKey = `submit_cooldown:${walletAddress}`;
  if (await c.env.CACHE.get(cooldownKey)) {
    return c.json(
      { error: 'A guest session was credited recently. Try again in a few minutes.' },
      429
    );
  }

  const hasSgt =
    user.has_seeker_sgt === 1 ||
    (c.env.ENVIRONMENT === 'development' && debugSgt === true);
  const multiplier = hasSgt ? 2 : 1;

  let currentStreak = Number(user.current_streak ?? 0);
  let bestStreak = Number(user.best_streak ?? 0);
  let pointsCredited = 0;
  let roundsCredited = 0;
  let winsAdded = 0;
  let lossesAdded = 0;

  // Claim the whole session in ONE statement so two concurrent submissions cannot each credit a
  // part of it: the loser of the race gets zero rows back and a 409.
  const claimed = await c.env.DB.prepare(
    `UPDATE arcade_rounds
     SET credited = 1, wallet_address = ?
     WHERE session_id = ?
       AND credited = 0
       AND resolved_at IS NOT NULL
       AND user_guess IS NOT NULL
       AND wallet_address IS NULL
     RETURNING id, is_correct, created_at, points_awarded`
  )
    .bind(walletAddress, sessionId)
    .all<Pick<ArcadeRoundRow, 'id' | 'is_correct' | 'created_at' | 'points_awarded'>>();

  const claimedRounds = [...(claimed.results ?? [])].sort(
    (a, b) => Number(a.created_at) - Number(b.created_at)
  );

  // Reconcile chronologically: wins extend the streak (preserving any Overdrive + Snap Call
  // pre-SGT points recorded on the round), losses reset it.
  for (const round of claimedRounds) {
    roundsCredited += 1;
    if (round.is_correct === 1) {
      const basePoints =
        typeof round.points_awarded === 'number' && round.points_awarded > 0
          ? round.points_awarded
          : 50;
      pointsCredited += basePoints * multiplier;
      currentStreak += 1;
      bestStreak = Math.max(bestStreak, currentStreak);
      winsAdded += 1;
    } else {
      currentStreak = 0;
      lossesAdded += 1;
    }
  }

  if (roundsCredited === 0) {
    return c.json({ error: 'Session was already credited' }, 409);
  }

  await c.env.CACHE.put(cooldownKey, '1', { expirationTtl: SUBMIT_COOLDOWN_SECONDS });

  const now = Date.now();
  await c.env.DB.prepare(
    `UPDATE users
     SET total_points = total_points + ?,
         current_streak = ?,
         best_streak = ?,
         wins = wins + ?,
         losses = losses + ?,
         updated_at = ?
     WHERE wallet_address = ?`
  )
    .bind(
      pointsCredited,
      currentStreak,
      bestStreak,
      winsAdded,
      lossesAdded,
      now,
      walletAddress
    )
    .run();

  await c.env.CACHE.delete(LEADERBOARD_CACHE_KEY);

  const updatedUser = await c.env.DB.prepare(
    'SELECT * FROM users WHERE wallet_address = ?'
  )
    .bind(walletAddress)
    .first<UserRow>();

  const rank = updatedUser ? await computeUserRank(c.env.DB, updatedUser) : 1;

  return c.json({
    points_credited: pointsCredited,
    rounds_credited: roundsCredited,
    wins_credited: winsAdded,
    losses_credited: lossesAdded,
    total_points: Number(updatedUser?.total_points ?? user.total_points + pointsCredited),
    current_streak: Number(updatedUser?.current_streak ?? currentStreak),
    best_streak: Number(updatedUser?.best_streak ?? bestStreak),
    rank,
  });
});
