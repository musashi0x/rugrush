import { Hono, type Context } from 'hono';
import { optionalAuth } from '../middleware/auth';
import {
  ARCADE_SNAP_CALL_SECONDS,
  computeArcadeRoundScore,
  getArcadeOverdriveConfig,
} from '../services/arcadeOverdrive';
import { ARCADE_WINDOW, getArcadeOhlcv } from '../services/coingecko';
import {
  chargeIfRoundOpen,
  settleAbandonedRuns,
  startScoredChart,
} from '../services/arcadeRuns';
import { getTicketBalance } from '../services/tickets';
import type { AppEnv, ArcadeRoundRow, CandleTuple, Direction, UserRow } from '../types';

/** Default base time the player sees on the clock at streak 0. */
export const ARCADE_GUESS_SECONDS = 10;
/** Extra time allowed for the request round trips before a guess is rejected as late. */
const ARCADE_GUESS_GRACE_MS = 5_000;
/** Maximum shelf-life of an unstarted prefetched round before it expires. */
const ARCADE_PREFETCH_TTL_MS = 120_000;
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
 * Counts a guest session's active winning streak from its most recent resolved or expired rounds.
 * Unstarted prefetched rounds (deadline_at IS NULL AND resolved_at IS NULL) are ignored.
 */
async function getGuestCurrentStreak(
  db: D1Database,
  sessionId: string,
  now: number
): Promise<number> {
  const recent = await db
    .prepare(
      `SELECT is_correct, user_guess, resolved_at, deadline_at
       FROM arcade_rounds
       WHERE session_id = ?
         AND (resolved_at IS NOT NULL OR (deadline_at IS NOT NULL AND deadline_at < ?))
       ORDER BY created_at DESC
       LIMIT 20`
    )
    .bind(sessionId, now)
    .all<Pick<ArcadeRoundRow, 'is_correct' | 'user_guess' | 'resolved_at' | 'deadline_at'>>();

  let streak = 0;
  for (const row of recent.results ?? []) {
    if (row.resolved_at !== null && row.user_guess !== null && row.is_correct === 1) {
      streak += 1;
    } else {
      break;
    }
  }
  return streak;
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

/**
 * Where the round's candles can be checked: the CoinGecko pool, the timeframe, and the open
 * times (unix seconds) of the first shown candle and of the hidden candle. Null when the chart
 * was simulated.
 */
function chartProofOf(round: ArcadeRoundRow): {
  pool_address: string;
  timeframe: string;
  window_start: number | null;
  candle_time: number;
} | null {
  const candleTime = Number(round.next_candle_at);
  if (!round.pool_address || !round.timeframe || !Number.isFinite(candleTime) || candleTime <= 0) {
    return null;
  }
  const windowStart = Number(round.window_start_at);
  return {
    pool_address: round.pool_address,
    timeframe: round.timeframe,
    window_start: Number.isFinite(windowStart) && windowStart > 0 ? windowStart : null,
    candle_time: candleTime,
  };
}

const noTickets = (c: Context<AppEnv>) =>
  c.json({ error: 'You need a ticket to play the Arcade', code: 'no_tickets', tickets: 0 }, 402);

arcadeRoutes.get('/round', optionalAuth, async (c) => {
  const walletAddress = c.get('walletAddress') ?? null;

  // A signed-in wallet plays for points, and its run rides on a ticket: the app asks for that
  // with `ticket=1`. A guest plays practice. So does an app built before tickets, which deals a
  // chart whenever its tab opens: charging for charts nobody chose to start would be a trap.
  const rankedWallet = c.req.query('ticket') === '1' ? walletAddress : null;
  let tickets: number | null = null;
  if (rankedWallet) {
    await settleAbandonedRuns(c.env.DB, rankedWallet, Date.now());
    tickets = await getTicketBalance(c.env, rankedWallet);
    if (tickets < 1) return noTickets(c);
  }

  if (!(await allowRound(c, walletAddress))) {
    return c.json({ error: 'Too many Arcade rounds. Take a short break and try again.' }, 429);
  }

  // Guest rounds are grouped into a session so they can later be credited as a whole.
  let sessionId: string | null = null;
  if (!walletAddress) {
    const requested = c.req.query('session_id')?.trim() ?? '';
    sessionId = SESSION_ID_REGEX.test(requested) ? requested.toLowerCase() : crypto.randomUUID();
  }

  // A scored chart is always dealt with its clock stopped: the app starts it (POST /start) when
  // the chart is on screen. A deal whose answer never reached the player costs them nothing.
  const prefetch =
    rankedWallet !== null ||
    c.req.query('prefetch') === '1' ||
    c.req.query('prefetch') === 'true';

  const source = await getArcadeOhlcv(c.env);
  if (source.candles.length < ARCADE_WINDOW) {
    return c.json({ error: 'Insufficient historical candle data' }, 502);
  }

  const now = Date.now();
  let activeStreak = 0;
  if (rankedWallet) {
    const user = await c.env.DB.prepare('SELECT current_streak FROM users WHERE wallet_address = ?')
      .bind(rankedWallet)
      .first<{ current_streak: number }>();
    activeStreak = Number(user?.current_streak ?? 0);
  } else if (sessionId) {
    activeStreak = await getGuestCurrentStreak(c.env.DB, sessionId, now);
  }

  const overdrive = getArcadeOverdriveConfig(activeStreak);
  const guessSeconds = overdrive.guessSeconds;

  const window = source.candles.slice(0, ARCADE_WINDOW);
  const entryClosePrice = Number(window[ARCADE_WINDOW - 2][4]);
  const nextClosePrice = Number(window[ARCADE_WINDOW - 1][4]);
  const anonymizedCandles = anonymizeCandles(window.slice(0, ARCADE_WINDOW - 1));

  // A simulated chart has no pool to check it against
  const proofPool = source.synthetic ? null : source.pool_address;

  const roundId = crypto.randomUUID();
  const startedAt = prefetch ? null : now;
  const deadlineAt = prefetch ? null : now + guessSeconds * 1000 + ARCADE_GUESS_GRACE_MS;

  await c.env.DB.prepare(
    `INSERT INTO arcade_rounds (
       id, wallet_address, token_address, token_symbol, token_name,
       entry_close_price, next_close_price, credited, created_at, session_id,
       deadline_at, guess_seconds, started_at, streak_multiplier, speed_bonus, points_awarded,
       pool_address, timeframe, next_candle_at, window_start_at, ticketed
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`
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
      deadlineAt,
      guessSeconds,
      startedAt,
      overdrive.multiplier,
      proofPool,
      proofPool ? source.timeframe : null,
      proofPool ? Number(window[ARCADE_WINDOW - 1][0]) : null,
      proofPool ? Number(window[0][0]) : null,
      rankedWallet ? 1 : 0
    )
    .run();

  return c.json({
    round_id: roundId,
    timeframe: source.timeframe,
    candles: anonymizedCandles,
    session_id: sessionId,
    guess_seconds: guessSeconds,
    deadline_at: deadlineAt,
    server_time: now,
    prefetched: prefetch,
    overdrive_tier: overdrive.tier,
    streak_multiplier: overdrive.multiplier,
    snap_bonus_seconds: ARCADE_SNAP_CALL_SECONDS,
    active_streak: activeStreak,
    practice: rankedWallet === null,
    tickets,
  });
});

/**
 * Activates a prefetched round the moment it lands on screen so its countdown timer and Snap Call
 * window start at full duration without losing latency during the previous round's reveal.
 */
arcadeRoutes.post('/start', optionalAuth, async (c) => {
  const walletAddress = c.get('walletAddress') ?? null;

  let body: { round_id?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const roundId = typeof body?.round_id === 'string' ? body.round_id.trim() : '';
  if (!roundId) {
    return c.json({ error: 'round_id is required' }, 400);
  }

  const round = await c.env.DB.prepare('SELECT * FROM arcade_rounds WHERE id = ?')
    .bind(roundId)
    .first<ArcadeRoundRow>();

  if (!round) {
    return c.json({ error: 'Arcade round not found' }, 404);
  }

  if (round.wallet_address !== null && round.wallet_address !== walletAddress) {
    return c.json({ error: 'Arcade round belongs to another wallet' }, 403);
  }

  if (round.resolved_at !== null) {
    return c.json({ error: 'Arcade round already resolved' }, 409);
  }

  const now = Date.now();
  const guessSeconds = Number(round.guess_seconds ?? ARCADE_GUESS_SECONDS);

  if (round.started_at !== null && round.deadline_at !== null) {
    return c.json({
      round_id: roundId,
      started_at: round.started_at,
      deadline_at: round.deadline_at,
      guess_seconds: guessSeconds,
      server_time: now,
    });
  }

  if (now - Number(round.created_at) > ARCADE_PREFETCH_TTL_MS) {
    return c.json(
      { error: 'Prefetched chart expired', code: 'prefetch_expired', expired: true },
      410
    );
  }

  const deadlineAt = now + guessSeconds * 1000 + ARCADE_GUESS_GRACE_MS;
  if (round.ticketed === 1 && walletAddress) {
    // A chart left unanswered is a lost run before it is anything else
    await settleAbandonedRuns(c.env.DB, walletAddress, now);
    const started = await startScoredChart(c.env.DB, {
      roundId,
      walletAddress,
      now,
      deadlineAt,
    });
    if (!started) {
      const current = await c.env.DB.prepare(
        'SELECT started_at, deadline_at, resolved_at FROM arcade_rounds WHERE id = ?'
      )
        .bind(roundId)
        .first<Pick<ArcadeRoundRow, 'started_at' | 'deadline_at' | 'resolved_at'>>();
      // The same request twice: the first one started it
      if (current?.started_at && current.deadline_at && current.resolved_at === null) {
        return c.json({
          round_id: roundId,
          started_at: current.started_at,
          deadline_at: current.deadline_at,
          guess_seconds: guessSeconds,
          server_time: now,
        });
      }
      if ((await getTicketBalance(c.env, walletAddress)) < 1) return noTickets(c);
      return c.json(
        { error: 'Your last chart is still on the clock', code: 'round_in_progress' },
        409
      );
    }
  } else {
    await c.env.DB.prepare(
      `UPDATE arcade_rounds
       SET started_at = ?, deadline_at = ?
       WHERE id = ? AND started_at IS NULL AND resolved_at IS NULL`
    )
      .bind(now, deadlineAt, roundId)
      .run();
  }

  return c.json({
    round_id: roundId,
    started_at: now,
    deadline_at: deadlineAt,
    guess_seconds: guessSeconds,
    server_time: now,
  });
});

/**
 * Records a client-side timeout when the FuseTimer burns to zero, closing the round unanswered and
 * resetting the active Overdrive streak back to 0.
 */
arcadeRoutes.post('/timeout', optionalAuth, async (c) => {
  const walletAddress = c.get('walletAddress') ?? null;

  let body: { round_id?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const roundId = typeof body?.round_id === 'string' ? body.round_id.trim() : '';
  if (!roundId) {
    return c.json({ error: 'round_id is required' }, 400);
  }

  const round = await c.env.DB.prepare('SELECT * FROM arcade_rounds WHERE id = ?')
    .bind(roundId)
    .first<ArcadeRoundRow>();

  if (!round) {
    return c.json({ error: 'Arcade round not found' }, 404);
  }

  if (round.wallet_address !== null && round.wallet_address !== walletAddress) {
    return c.json({ error: 'Arcade round belongs to another wallet' }, 403);
  }

  const now = Date.now();
  const close = c.env.DB.prepare(
    `UPDATE arcade_rounds
     SET resolved_at = ?, is_correct = 0
     WHERE id = ? AND resolved_at IS NULL`
  ).bind(now, roundId);

  // A practice chart costs nothing and leaves the wallet's streak alone. So does a scored chart
  // whose clock never started: nobody was shown it.
  const rankedWallet = round.ticketed === 1 ? walletAddress : null;
  if (rankedWallet) {
    await c.env.DB.batch([
      chargeIfRoundOpen(c.env.DB, { walletAddress: rankedWallet, roundId, now }),
      close,
    ]);
    await c.env.CACHE.delete('leaderboard:top50');
  } else {
    await close.run();
  }

  return c.json({
    ok: true,
    current_streak: 0,
    server_time: now,
    tickets: rankedWallet ? await getTicketBalance(c.env, rankedWallet) : null,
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
  // Points, streak and the ticket belong to a chart dealt to a signed-in wallet. A chart dealt
  // to a guest is practice for good, whoever answers it.
  const rankedWallet = round.ticketed === 1 ? walletAddress : null;

  // A scored chart has no answer before its clock runs: otherwise it could be studied at leisure
  if (rankedWallet && (round.started_at === null || round.started_at === undefined)) {
    return c.json({ error: 'This chart has not started', code: 'not_started' }, 409);
  }

  // The dynamic countdown timer is enforced here, not only on the device. A late round is closed
  // unanswered: no points, and for a ticketed run the fuse burning out is a lost run.
  if (round.deadline_at !== null && now > round.deadline_at) {
    const close = c.env.DB.prepare(
      `UPDATE arcade_rounds SET resolved_at = ?, is_correct = 0
       WHERE id = ? AND resolved_at IS NULL`
    ).bind(now, roundId);
    if (rankedWallet) {
      await c.env.DB.batch([
        chargeIfRoundOpen(c.env.DB, { walletAddress: rankedWallet, roundId, now }),
        close,
      ]);
      await c.env.CACHE.delete('leaderboard:top50');
    } else {
      await close.run();
    }
    return c.json(
      {
        error: 'Time is up for this chart',
        code: 'round_expired',
        expired: true,
        tickets: rankedWallet ? await getTicketBalance(c.env, rankedWallet) : null,
      },
      410
    );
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

  const creditedInt = rankedWallet ? 1 : 0;

  let user: UserRow | null = null;
  let streakBeforeRound = 0;
  let hasSgt = false;

  if (rankedWallet) {
    user = await c.env.DB.prepare('SELECT * FROM users WHERE wallet_address = ?')
      .bind(rankedWallet)
      .first<UserRow>();
    // The ticket was spent while this chart was up: nothing rides on the call. The chart is
    // closed unanswered, so it cannot come back as a lost run after the player buys again.
    if (Number(user?.blitz_tickets ?? 0) < 1) {
      await c.env.DB.prepare(
        'UPDATE arcade_rounds SET resolved_at = ?, is_correct = 0 WHERE id = ? AND resolved_at IS NULL'
      )
        .bind(now, roundId)
        .run();
      return noTickets(c);
    }
    streakBeforeRound = Number(user?.current_streak ?? 0);
    hasSgt =
      user?.has_seeker_sgt === 1 ||
      (c.env.ENVIRONMENT === 'development' && debugSgt === true);
  } else if (round.session_id) {
    streakBeforeRound = await getGuestCurrentStreak(c.env.DB, round.session_id, now);
  }

  const effectiveStart = Number(round.started_at ?? round.created_at);
  const elapsedMs = Math.max(0, now - effectiveStart);
  const tierBefore = getArcadeOverdriveConfig(streakBeforeRound);
  const score = computeArcadeRoundScore({
    isCorrect,
    streakBeforeRound,
    elapsedMs,
    hasSgt,
  });

  const closeWithCall = c.env.DB.prepare(
    `UPDATE arcade_rounds
     SET user_guess = ?,
         is_correct = ?,
         resolved_at = ?,
         credited = ?,
         started_at = COALESCE(started_at, ?),
         streak_multiplier = ?,
         speed_bonus = ?,
         points_awarded = ?
     WHERE id = ? AND resolved_at IS NULL`
  )
    .bind(
      direction as Direction,
      isCorrect ? 1 : 0,
      now,
      creditedInt,
      effectiveStart,
      score.streakMultiplier,
      score.snapCall ? 1 : 0,
      score.preSgtPoints,
      roundId
    );

  // A wrong call on a scored chart takes the ticket in the same transaction that closes it
  let updateRes: D1Result;
  if (rankedWallet && !isCorrect) {
    [, updateRes] = await c.env.DB.batch([
      chargeIfRoundOpen(c.env.DB, { walletAddress: rankedWallet, roundId, now, countLoss: true }),
      closeWithCall,
    ]);
  } else {
    updateRes = await closeWithCall.run();
  }


  if (Number(updateRes.meta?.changes ?? 0) !== 1) {
    return c.json({ error: 'Arcade round already resolved' }, 409);
  }

  const currentStreak = isCorrect ? streakBeforeRound + 1 : 0;
  const nextTier = getArcadeOverdriveConfig(currentStreak);

  if (rankedWallet) {
    if (isCorrect) {
      const newBest = Math.max(Number(user?.best_streak ?? 0), currentStreak);
      await c.env.DB.prepare(
        `UPDATE users
         SET current_streak = ?, best_streak = ?, total_points = total_points + ?, wins = wins + 1, updated_at = ?
         WHERE wallet_address = ?`
      )
        .bind(currentStreak, newBest, score.pointsAwarded, now, rankedWallet)
        .run();
    }

    await c.env.CACHE.delete('leaderboard:top50');
  }

  const totalRow = rankedWallet
    ? await c.env.DB.prepare(
        'SELECT total_points, blitz_tickets FROM users WHERE wallet_address = ?'
      )
        .bind(rankedWallet)
        .first<{ total_points: number; blitz_tickets: number }>()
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
    // Only a losing answer ends the run; while it is still going nothing places the chart
    chart_proof: isCorrect ? null : chartProofOf(round),
    points_awarded: score.pointsAwarded,
    current_streak: currentStreak,
    credited: rankedWallet !== null,
    total_points: totalRow ? Number(totalRow.total_points ?? 0) : null,
    // What the wallet holds after this call: a lost run took one
    tickets: totalRow ? Number(totalRow.blitz_tickets ?? 0) : null,
    session_id: round.session_id,
    streak_multiplier: score.streakMultiplier,
    overdrive_tier: tierBefore.tier,
    snap_call: score.snapCall,
    elapsed_ms: elapsedMs,
    next_overdrive_tier: nextTier.tier,
    next_streak_multiplier: nextTier.multiplier,
    next_guess_seconds: nextTier.guessSeconds,
  });
});
