import { Hono } from 'hono';
import { optionalAuth } from '../middleware/auth';
import { getArcadeOhlcv } from '../services/coingecko';
import type { AppEnv, ArcadeRoundRow, CandleTuple, Direction, UserRow } from '../types';

export const arcadeRoutes = new Hono<AppEnv>();

arcadeRoutes.get('/round', optionalAuth, async (c) => {
  const walletAddress = c.get('walletAddress') ?? null;

  const ohlcv = await getArcadeOhlcv(c.env);
  if (ohlcv.candles.length < 31) {
    return c.json({ error: 'Insufficient historical candle data' }, 502);
  }

  const entryClosePrice = Number(ohlcv.candles[29][4]);
  const nextClosePrice = Number(ohlcv.candles[30][4]);

  const anonymizedCandles: CandleTuple[] = ohlcv.candles
    .slice(0, 30)
    .map(([, open, high, low, close, volume], index) => [
      index * 60,
      open,
      high,
      low,
      close,
      volume,
    ]);

  const roundId = crypto.randomUUID();
  const now = Date.now();

  await c.env.DB.prepare(
    `INSERT INTO arcade_rounds (
       id, wallet_address, token_address, token_symbol, token_name,
       entry_close_price, next_close_price, credited, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
  )
    .bind(
      roundId,
      walletAddress,
      ohlcv.token_address,
      ohlcv.token_symbol,
      ohlcv.token_name,
      entryClosePrice,
      nextClosePrice,
      now
    )
    .run();

  return c.json({
    round_id: roundId,
    timeframe: ohlcv.timeframe,
    candles: anonymizedCandles,
  });
});

arcadeRoutes.post('/guess', optionalAuth, async (c) => {
  const walletAddress = c.get('walletAddress') ?? null;

  let body: { round_id?: unknown; direction?: unknown; debug_sgt?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const roundId = typeof body?.round_id === 'string' ? body.round_id.trim() : '';
  const direction = body?.direction;
  const debugSgt = typeof body?.debug_sgt === 'boolean' ? body.debug_sgt : false;

  if (!roundId || (direction !== 'PUMP' && direction !== 'DUMP')) {
    return c.json({ error: 'round_id and direction (PUMP|DUMP) are required' }, 400);
  }

  const round = await c.env.DB.prepare('SELECT * FROM arcade_rounds WHERE id = ?')
    .bind(roundId)
    .first<ArcadeRoundRow>();

  if (!round) {
    return c.json({ error: 'Arcade round not found' }, 404);
  }

  if (round.resolved_at !== null) {
    return c.json({ error: 'Arcade round already resolved' }, 409);
  }

  const isCorrect =
    (direction === 'PUMP' && round.next_close_price > round.entry_close_price) ||
    (direction === 'DUMP' && round.next_close_price < round.entry_close_price);

  const pctChange =
    round.entry_close_price === 0
      ? 0
      : Number(
          (
            ((round.next_close_price - round.entry_close_price) /
              round.entry_close_price) *
            100
          ).toFixed(2)
        );

  const now = Date.now();
  const isAuthenticated = walletAddress !== null;
  const creditedInt = isAuthenticated ? 1 : 0;

  const updateRes = await c.env.DB.prepare(
    `UPDATE arcade_rounds
     SET user_guess = ?,
         is_correct = ?,
         resolved_at = ?,
         wallet_address = COALESCE(wallet_address, ?),
         credited = ?
     WHERE id = ? AND resolved_at IS NULL`
  )
    .bind(direction as Direction, isCorrect ? 1 : 0, now, walletAddress, creditedInt, roundId)
    .run();

  if (Number(updateRes.meta?.changes ?? 0) !== 1) {
    return c.json({ error: 'Arcade round already resolved' }, 409);
  }

  let pointsAwarded = isCorrect ? 50 : 0;
  let currentStreak = 0;

  if (isAuthenticated && walletAddress) {
    const user = await c.env.DB.prepare('SELECT * FROM users WHERE wallet_address = ?')
      .bind(walletAddress)
      .first<UserRow>();

    const hasSgt =
      user?.has_seeker_sgt === 1 ||
      (c.env.ENVIRONMENT === 'development' && debugSgt === true);
    const multiplier = hasSgt ? 2 : 1;
    pointsAwarded = isCorrect ? 50 * multiplier : 0;

    if (isCorrect) {
      currentStreak = Number(user?.current_streak ?? 0) + 1;
      const newBest = Math.max(Number(user?.best_streak ?? 0), currentStreak);
      await c.env.DB.prepare(
        `UPDATE users
         SET current_streak = ?, best_streak = ?, total_points = total_points + ?, wins = wins + 1, updated_at = ?
         WHERE wallet_address = ?`
      )
        .bind(currentStreak, newBest, pointsAwarded, now, walletAddress)
        .run();
    } else {
      currentStreak = 0;
      await c.env.DB.prepare(
        `UPDATE users
         SET current_streak = 0, losses = losses + 1, updated_at = ?
         WHERE wallet_address = ?`
      )
        .bind(now, walletAddress)
        .run();
    }

    await c.env.CACHE.delete('leaderboard:top50');
  }

  return c.json({
    is_correct: isCorrect,
    entry_close_price: round.entry_close_price,
    next_close_price: round.next_close_price,
    pct_change: pctChange,
    revealed_token: {
      symbol: round.token_symbol,
      name: round.token_name,
      address: round.token_address,
    },
    points_awarded: pointsAwarded,
    current_streak: currentStreak,
    credited: isAuthenticated,
  });
});
