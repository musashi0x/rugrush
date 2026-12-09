import { Hono, type Context } from 'hono';
import { optionalAuth } from '../middleware/auth';
import { ARCADE_WINDOW, getArcadeOhlcv } from '../services/coingecko';
import type { AppEnv, ArcadeRoundRow, CandleTuple, Direction, UserRow } from '../types';

/** Time the player sees on the clock. */
export const ARCADE_GUESS_SECONDS = 10;
/** Extra time allowed for the request round trips before a guess is rejected as late. */
const ARCADE_GUESS_GRACE_MS = 5_000;
const ARCADE_RATE_WINDOW_SECONDS = 600;
const ARCADE_RATE_MAX_ROUNDS = 60;
const SESSION_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const arcadeRoutes = new Hono<AppEnv>();

function clientKey(c: Context<AppEnv>, walletAddress: string | null): string {
  if (walletAddress) return `w:${walletAddress}`;
  const ip =
    c.req.header('CF-Connecting-IP') ??
    c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ??
    'local';
  return `ip:${ip}`;
}

/** Fixed-window counter in KV. Approximate under concurrency, which is fine for abuse throttling. */
async function allowRound(c: Context<AppEnv>, walletAddress: string | null): Promise<boolean> {
  const bucket = Math.floor(Date.now() / (ARCADE_RATE_WINDOW_SECONDS * 1000));
  const key = `arcade_rl:${clientKey(c, walletAddress)}:${bucket}`;
  const used = Number((await c.env.CACHE.get(key)) ?? 0);
  if (used >= ARCADE_RATE_MAX_ROUNDS) return false;
  await c.env.CACHE.put(key, String(used + 1), {
    expirationTtl: ARCADE_RATE_WINDOW_SECONDS * 2,
  });
  return true;
}

/**
 * Hides which token and price level the chart belongs to: time becomes a 0-based index, prices
 * are rebased so the first open is 100, and volume is expressed relative to the busiest candle.
 */
function anonymizeCandles(candles: CandleTuple[]): CandleTuple[] {
  const firstOpen = candles[0]?.[1] || 1;
  const scale = 100 / firstOpen;
  const maxVolume = Math.max(...candles.map((c) => c[5]), 1);
  const round = (v: number) => Number((v * scale).toPrecision(7));

  return candles.map(([, open, high, low, close, volume], index) => [
    index * 60,
    round(open),
    round(high),
    round(low),
    round(close),
    Number(((volume / maxVolume) * 1000).toFixed(2)),
  ]);
}

arcadeRoutes.get('/round', optionalAuth, async (c) => {
  const walletAddress = c.get('walletAddress') ?? null;

  if (!(await allowRound(c, walletAddress))) {
    return c.json({ error: 'Too many Arcade rounds. Take a short break and try again.' }, 429);
  }

  // Guest rounds are grouped into a session so they can later be credited as a whole.
  let sessionId: string | null = null;
  if (!walletAddress) {
    const requested = c.req.query('session_id')?.trim() ?? '';
    sessionId = SESSION_ID_REGEX.test(requested) ? requested.toLowerCase() : crypto.randomUUID();
  }

  const source = await getArcadeOhlcv(c.env);
  if (source.candles.length < ARCADE_WINDOW) {
    return c.json({ error: 'Insufficient historical candle data' }, 502);
  }

  const window = source.candles.slice(0, ARCADE_WINDOW);
  const entryClosePrice = Number(window[ARCADE_WINDOW - 2][4]);
  const nextClosePrice = Number(window[ARCADE_WINDOW - 1][4]);
  const anonymizedCandles = anonymizeCandles(window.slice(0, ARCADE_WINDOW - 1));

  const roundId = crypto.randomUUID();
  const now = Date.now();
  const deadlineAt = now + ARCADE_GUESS_SECONDS * 1000 + ARCADE_GUESS_GRACE_MS;

  await c.env.DB.prepare(
    `INSERT INTO arcade_rounds (
       id, wallet_address, token_address, token_symbol, token_name,
       entry_close_price, next_close_price, credited, created_at, session_id, deadline_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
  )
    .bind(
      roundId,
      walletAddress,
      source.token_address,
      source.token_symbol,
      source.token_name,
      entryClosePrice,
      nextClosePrice,
      now,
      sessionId,
      deadlineAt
    )
    .run();

  return c.json({
    round_id: roundId,
    timeframe: source.timeframe,
    candles: anonymizedCandles,
    session_id: sessionId,
    guess_seconds: ARCADE_GUESS_SECONDS,
    deadline_at: deadlineAt,
    server_time: now,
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

  // A round dealt to a signed-in wallet can only be answered by that wallet.
  if (round.wallet_address !== null && round.wallet_address !== walletAddress) {
    return c.json({ error: 'Arcade round belongs to another wallet' }, 403);
  }

  const now = Date.now();

  // The 10-second timer is enforced here, not only on the device. A late round is closed
  // unanswered: no points, and it does not count as a win or a loss.
  if (round.deadline_at !== null && now > round.deadline_at) {
    await c.env.DB.prepare(
      `UPDATE arcade_rounds SET resolved_at = ?, is_correct = 0
       WHERE id = ? AND resolved_at IS NULL`
    )
      .bind(now, roundId)
      .run();
    return c.json({ error: 'Time is up for this chart', expired: true }, 410);
  }

  const isCorrect =
    (direction === 'PUMP' && round.next_close_price > round.entry_close_price) ||
    (direction === 'DUMP' && round.next_close_price < round.entry_close_price);

  const pctChange =
    round.entry_close_price === 0
      ? 0
      : Number(
          (
            ((round.next_close_price - round.entry_close_price) / round.entry_close_price) *
            100
          ).toFixed(4)
        );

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

  const totalRow =
    isAuthenticated && walletAddress
      ? await c.env.DB.prepare('SELECT total_points FROM users WHERE wallet_address = ?')
          .bind(walletAddress)
          .first<{ total_points: number }>()
      : null;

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
    total_points: totalRow ? Number(totalRow.total_points ?? 0) : null,
    session_id: round.session_id,
  });
});
