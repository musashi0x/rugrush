import { Hono } from 'hono';
import { optionalAuth, requireAuth } from '../middleware/auth';
import { verifyEd25519Signature } from '../services/solana';
import type { AppEnv, ArcadeRoundRow, LeaderboardEntry, UserRow } from '../types';

const LEADERBOARD_CACHE_KEY = 'leaderboard:top50';
const LEADERBOARD_CACHE_TTL_SECONDS = 60;

interface CachedLeaderboard {
  updated_at: number;
  entries: LeaderboardEntry[];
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

  if (!cached) {
    const rows = await c.env.DB.prepare(
      `SELECT wallet_address, has_seeker_sgt, total_points, current_streak, best_streak, wins, losses
       FROM users
       ORDER BY total_points DESC, best_streak DESC, created_at ASC
       LIMIT 50`
    ).all<UserRow>();

    const entries: LeaderboardEntry[] = (rows.results ?? []).map((row, idx) => ({
      rank: idx + 1,
      wallet_address: row.wallet_address,
      has_seeker_sgt: row.has_seeker_sgt === 1 ? 1 : 0,
      total_points: Number(row.total_points ?? 0),
      current_streak: Number(row.current_streak ?? 0),
      best_streak: Number(row.best_streak ?? 0),
      wins: Number(row.wins ?? 0),
      losses: Number(row.losses ?? 0),
    }));

    cached = {
      updated_at: Date.now(),
      entries,
    };

    await c.env.CACHE.put(LEADERBOARD_CACHE_KEY, JSON.stringify(cached), {
      expirationTtl: LEADERBOARD_CACHE_TTL_SECONDS,
    });
  }

  let callerRank: LeaderboardEntry | null = null;
  if (walletAddress) {
    const inTop50 = cached.entries.find((e) => e.wallet_address === walletAddress);
    if (inTop50) {
      callerRank = inTop50;
    } else {
      const callerRow = await c.env.DB.prepare(
        'SELECT * FROM users WHERE wallet_address = ?'
      )
        .bind(walletAddress)
        .first<UserRow>();

      if (callerRow) {
        const rank = await computeUserRank(c.env.DB, callerRow);
        callerRank = {
          rank,
          wallet_address: callerRow.wallet_address,
          has_seeker_sgt: callerRow.has_seeker_sgt === 1 ? 1 : 0,
          total_points: Number(callerRow.total_points ?? 0),
          current_streak: Number(callerRow.current_streak ?? 0),
          best_streak: Number(callerRow.best_streak ?? 0),
          wins: Number(callerRow.wins ?? 0),
          losses: Number(callerRow.losses ?? 0),
        };
      }
    }
  }

  return c.json({
    updated_at: cached.updated_at,
    entries: cached.entries,
    caller_rank: callerRank,
  });
});

leaderboardRoutes.post('/submit', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;

  let body: {
    round_ids?: unknown;
    signature?: unknown;
    message?: unknown;
    debug_sgt?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const rawRoundIds = body?.round_ids;
  const signature = typeof body?.signature === 'string' ? body.signature.trim() : '';
  const message = typeof body?.message === 'string' ? body.message : '';
  const debugSgt = typeof body?.debug_sgt === 'boolean' ? body.debug_sgt : false;

  if (!Array.isArray(rawRoundIds) || rawRoundIds.length === 0) {
    return c.json({ error: 'round_ids must be a non-empty array' }, 400);
  }

  const roundIds: string[] = [];
  for (const id of rawRoundIds) {
    if (typeof id !== 'string' || id.trim() === '') {
      return c.json({ error: 'All round_ids must be non-empty strings' }, 400);
    }
    roundIds.push(id.trim());
  }

  // Reject duplicates explicitly rather than silently deduplicating
  if (new Set(roundIds).size !== roundIds.length) {
    return c.json({ error: 'Duplicate round_ids are not allowed' }, 400);
  }

  if (!signature || !message) {
    return c.json({ error: 'signature and message are required' }, 400);
  }

  const expectedMessage = `RugRush Leaderboard Submit: ${walletAddress}:${roundIds.join(',')}`;
  if (message !== expectedMessage) {
    return c.json({ error: 'Signed message does not match expected format' }, 400);
  }

  const isValidSig = verifyEd25519Signature(walletAddress, expectedMessage, signature);
  if (!isValidSig) {
    return c.json({ error: 'Invalid Ed25519 signature' }, 401);
  }

  // Fetch all claimed rounds
  const placeholders = roundIds.map(() => '?').join(', ');
  const roundsResult = await c.env.DB.prepare(
    `SELECT * FROM arcade_rounds WHERE id IN (${placeholders}) ORDER BY created_at ASC`
  )
    .bind(...roundIds)
    .all<ArcadeRoundRow>();

  const rounds = roundsResult.results ?? [];
  if (rounds.length !== roundIds.length) {
    return c.json({ error: 'One or more round_ids do not exist' }, 400);
  }

  for (const round of rounds) {
    if (round.resolved_at === null) {
      return c.json({ error: `Round ${round.id} has not been resolved` }, 400);
    }
    if (round.credited !== 0) {
      return c.json({ error: `Round ${round.id} has already been credited` }, 400);
    }
    if (round.wallet_address !== null && round.wallet_address !== walletAddress) {
      return c.json({ error: `Round ${round.id} belongs to another wallet` }, 400);
    }
  }

  const user = await c.env.DB.prepare('SELECT * FROM users WHERE wallet_address = ?')
    .bind(walletAddress)
    .first<UserRow>();

  if (!user) {
    return c.json({ error: 'User profile not found' }, 404);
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

  // Reconcile chronologically (rounds are already ordered by created_at ASC)
  for (const round of rounds) {
    const creditRes = await c.env.DB.prepare(
      `UPDATE arcade_rounds
       SET credited = 1, wallet_address = ?
       WHERE id = ? AND credited = 0 AND resolved_at IS NOT NULL`
    )
      .bind(walletAddress, round.id)
      .run();

    if (Number(creditRes.meta?.changes ?? 0) !== 1) {
      continue;
    }

    roundsCredited += 1;
    if (round.is_correct === 1) {
      pointsCredited += 50 * multiplier;
      currentStreak += 1;
      bestStreak = Math.max(bestStreak, currentStreak);
      winsAdded += 1;
    } else {
      currentStreak = 0;
      lossesAdded += 1;
    }
  }

  if (roundsCredited === 0) {
    return c.json({ error: 'Rounds were already credited' }, 409);
  }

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
    total_points: Number(updatedUser?.total_points ?? user.total_points + pointsCredited),
    best_streak: Number(updatedUser?.best_streak ?? bestStreak),
    rank,
  });
});
