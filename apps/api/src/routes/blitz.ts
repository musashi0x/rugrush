import { Hono, type Context } from 'hono';
import { requireAuth } from '../middleware/auth';
import {
  CoinGeckoError,
  getLivePrice,
  getSettlementPrice,
  getTrendingPools,
} from '../services/coingecko';
import {
  sendBlitzSettlementNotification,
  sendVolatilityAlert,
} from '../services/notifications';
import {
  SolanaServiceError,
  TIE_REFUND_LAMPORTS,
  WAGER_LAMPORTS,
  WIN_PAYOUT_LAMPORTS,
  isValidSolanaAddress,
  sendVaultSolTransfer,
  verifyBlitzWagerTransaction,
} from '../services/solana';
import type { AppEnv, Bindings, BlitzBetRow, BlitzStatus, Direction, UserRow } from '../types';

const VOLATILITY_ALERT_THRESHOLD_PCT = 15;
const VOLATILITY_COOLDOWN_SECONDS = 300;
const SETTLE_LOCK_TTL_SECONDS = 60;

function scheduleBackgroundTask(c: Context<AppEnv>, promise: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(promise);
  } catch {
    void promise.catch(() => undefined);
  }
}

export interface SettlementResponse {
  bet_id: string;
  status: Exclude<BlitzStatus, 'ACTIVE'>;
  entry_price: number;
  exit_price: number;
  payout_tx_sig: string | null;
  points_awarded: number;
  current_streak: number;
}

export class SettlementConflictError extends Error {
  status = 409 as const;
  payload: Record<string, unknown>;

  constructor(payload: Record<string, unknown>) {
    super(String(payload.error ?? 'Conflict'));
    this.payload = payload;
  }
}

export async function settleSingleBet(
  env: Bindings,
  bet: BlitzBetRow,
  options?: { debugSgt?: boolean }
): Promise<SettlementResponse> {
  if (bet.status !== 'ACTIVE') {
    const user = await env.DB.prepare(
      'SELECT current_streak FROM users WHERE wallet_address = ?'
    )
      .bind(bet.wallet_address)
      .first<{ current_streak: number }>();

    return {
      bet_id: bet.id,
      status: bet.status,
      entry_price: bet.entry_price,
      exit_price: bet.exit_price ?? bet.entry_price,
      payout_tx_sig: bet.payout_tx_sig,
      points_awarded: bet.points_awarded,
      current_streak: Number(user?.current_streak ?? 0),
    };
  }

  if (Date.now() < bet.expires_at) {
    throw new SettlementConflictError({
      error: 'Round has not expired',
      expires_at: bet.expires_at,
    });
  }

  const lockKey = `settle_lock:${bet.id}`;
  const existingLock = await env.CACHE.get(lockKey);
  if (existingLock) {
    throw new SettlementConflictError({ error: 'Settlement in progress' });
  }

  await env.CACHE.put(lockKey, '1', { expirationTtl: SETTLE_LOCK_TTL_SECONDS });

  try {
    // 1. Strict live CoinGecko lookup (bypasses KV cache, max 2s timeout)
    const { price_usd: exitPrice } = await getSettlementPrice(env, bet.token_address);

    // 2. Re-read status === 'ACTIVE' immediately before broadcasting any Vault SOL transfer
    const freshBet = await env.DB.prepare('SELECT * FROM blitz_bets WHERE id = ?')
      .bind(bet.id)
      .first<BlitzBetRow>();

    if (!freshBet) {
      throw new Error('Bet disappeared during settlement');
    }

    if (freshBet.status !== 'ACTIVE') {
      const user = await env.DB.prepare(
        'SELECT current_streak FROM users WHERE wallet_address = ?'
      )
        .bind(freshBet.wallet_address)
        .first<{ current_streak: number }>();

      return {
        bet_id: freshBet.id,
        status: freshBet.status,
        entry_price: freshBet.entry_price,
        exit_price: freshBet.exit_price ?? freshBet.entry_price,
        payout_tx_sig: freshBet.payout_tx_sig,
        points_awarded: freshBet.points_awarded,
        current_streak: Number(user?.current_streak ?? 0),
      };
    }

    const user = await env.DB.prepare('SELECT * FROM users WHERE wallet_address = ?')
      .bind(freshBet.wallet_address)
      .first<UserRow>();

    const hasSgt =
      user?.has_seeker_sgt === 1 ||
      (env.ENVIRONMENT === 'development' && options?.debugSgt === true);
    const seekerMultiplier = hasSgt ? 2 : 1;

    const isWin =
      (freshBet.direction === 'PUMP' && exitPrice > freshBet.entry_price) ||
      (freshBet.direction === 'DUMP' && exitPrice < freshBet.entry_price);
    const isTie = exitPrice === freshBet.entry_price;

    const nextStatus: Exclude<BlitzStatus, 'ACTIVE'> = isWin
      ? 'WON'
      : isTie
      ? 'TIE'
      : 'LOST';
    const pointsAwarded = nextStatus === 'WON' ? 100 * seekerMultiplier : 0;

    // 3. Vault SOL transfer for WIN / TIE
    let payoutTxSig: string | null = null;
    if (nextStatus === 'WON') {
      payoutTxSig = await sendVaultSolTransfer(
        env,
        freshBet.wallet_address,
        WIN_PAYOUT_LAMPORTS
      );
    } else if (nextStatus === 'TIE') {
      payoutTxSig = await sendVaultSolTransfer(
        env,
        freshBet.wallet_address,
        TIE_REFUND_LAMPORTS
      );
    }

    // 4. Atomic D1 update checking meta.changes === 1
    const updateRes = await env.DB.prepare(
      `UPDATE blitz_bets
       SET status = ?, exit_price = ?, payout_tx_sig = ?, points_awarded = ?
       WHERE id = ? AND status = 'ACTIVE'`
    )
      .bind(nextStatus, exitPrice, payoutTxSig, pointsAwarded, freshBet.id)
      .run();

    const changes = Number(updateRes.meta?.changes ?? 0);
    if (changes !== 1) {
      const racedBet = await env.DB.prepare('SELECT * FROM blitz_bets WHERE id = ?')
        .bind(freshBet.id)
        .first<BlitzBetRow>();
      const racedUser = await env.DB.prepare(
        'SELECT current_streak FROM users WHERE wallet_address = ?'
      )
        .bind(freshBet.wallet_address)
        .first<{ current_streak: number }>();

      return {
        bet_id: freshBet.id,
        status:
          racedBet && racedBet.status !== 'ACTIVE' ? racedBet.status : nextStatus,
        entry_price: freshBet.entry_price,
        exit_price: racedBet?.exit_price ?? exitPrice,
        payout_tx_sig: racedBet?.payout_tx_sig ?? payoutTxSig,
        points_awarded: racedBet?.points_awarded ?? pointsAwarded,
        current_streak: Number(racedUser?.current_streak ?? user?.current_streak ?? 0),
      };
    }

    // 5. Update user stats after atomic bet state transition succeeds
    let newStreak = Number(user?.current_streak ?? 0);
    const now = Date.now();

    if (nextStatus === 'WON') {
      newStreak += 1;
      const newBest = Math.max(Number(user?.best_streak ?? 0), newStreak);
      await env.DB.prepare(
        `UPDATE users
         SET current_streak = ?, best_streak = ?, total_points = total_points + ?, wins = wins + 1, updated_at = ?
         WHERE wallet_address = ?`
      )
        .bind(newStreak, newBest, pointsAwarded, now, freshBet.wallet_address)
        .run();
      await env.CACHE.delete('leaderboard:top50');
    } else if (nextStatus === 'LOST') {
      newStreak = 0;
      await env.DB.prepare(
        `UPDATE users
         SET current_streak = 0, losses = losses + 1, updated_at = ?
         WHERE wallet_address = ?`
      )
        .bind(now, freshBet.wallet_address)
        .run();
      await env.CACHE.delete('leaderboard:top50');
    }

    // 6. Dispatch Expo Push Notification if user registered a token
    await sendBlitzSettlementNotification(user?.expo_push_token, {
      betId: freshBet.id,
      tokenSymbol: freshBet.token_symbol,
      status: nextStatus,
      pointsAwarded,
    });

    return {
      bet_id: freshBet.id,
      status: nextStatus,
      entry_price: freshBet.entry_price,
      exit_price: exitPrice,
      payout_tx_sig: payoutTxSig,
      points_awarded: pointsAwarded,
      current_streak: newStreak,
    };
  } finally {
    await env.CACHE.delete(lockKey);
  }
}

export async function settleExpiredBets(env: Bindings): Promise<number> {
  const now = Date.now();
  const expired = await env.DB.prepare(
    `SELECT * FROM blitz_bets
     WHERE status = 'ACTIVE' AND expires_at <= ?
     ORDER BY expires_at ASC
     LIMIT 25`
  )
    .bind(now)
    .all<BlitzBetRow>();

  let settledCount = 0;
  for (const bet of expired.results ?? []) {
    try {
      await settleSingleBet(env, bet);
      settledCount += 1;
    } catch (err) {
      console.warn(
        `[Cron] Failed to settle bet ${bet.id}:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return settledCount;
}

export const blitzRoutes = new Hono<AppEnv>();

blitzRoutes.get('/feed', async (c) => {
  try {
    const payload = await getTrendingPools(c.env);

    // Check for >15% 5m volatility spikes with 300s KV cooldown per token
    const spikeChecks = payload.tokens
      .filter((t) => Math.abs(t.price_change_5m) > VOLATILITY_ALERT_THRESHOLD_PCT)
      .map(async (token) => {
        const cooldownKey = `volatility_alert:${token.token_address}`;
        const alreadySent = await c.env.CACHE.get(cooldownKey);
        if (!alreadySent) {
          await c.env.CACHE.put(cooldownKey, '1', {
            expirationTtl: VOLATILITY_COOLDOWN_SECONDS,
          });
          await sendVolatilityAlert(c.env, token);
        }
      });

    if (spikeChecks.length > 0) {
      scheduleBackgroundTask(c, Promise.allSettled(spikeChecks));
    }

    return c.json(payload);
  } catch (err) {
    if (err instanceof CoinGeckoError) {
      return c.json({ error: err.message }, err.status);
    }
    return c.json({ error: 'Failed to load Blitz feed' }, 502);
  }
});

blitzRoutes.get('/price/:address', async (c) => {
  const address = c.req.param('address')?.trim() ?? '';
  if (!isValidSolanaAddress(address)) {
    return c.json({ error: 'Invalid Solana token address' }, 400);
  }

  try {
    const price = await getLivePrice(c.env, address);
    return c.json(price);
  } catch (err) {
    if (err instanceof CoinGeckoError) {
      return c.json({ error: err.message }, err.status);
    }
    return c.json({ error: 'Failed to fetch token price' }, 502);
  }
});

blitzRoutes.post('/bet', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;

  let body: {
    token_address?: unknown;
    token_symbol?: unknown;
    direction?: unknown;
    bet_tx_sig?: unknown;
    debug_sgt?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const tokenAddress =
    typeof body?.token_address === 'string' ? body.token_address.trim() : '';
  const tokenSymbol =
    typeof body?.token_symbol === 'string' ? body.token_symbol.trim() : '';
  const direction = body?.direction;
  const betTxSig =
    typeof body?.bet_tx_sig === 'string' ? body.bet_tx_sig.trim() : '';
  const debugSgt = typeof body?.debug_sgt === 'boolean' ? body.debug_sgt : false;

  if (
    !isValidSolanaAddress(tokenAddress) ||
    !tokenSymbol ||
    (direction !== 'PUMP' && direction !== 'DUMP') ||
    !betTxSig
  ) {
    return c.json(
      { error: 'token_address, token_symbol, direction (PUMP|DUMP), and bet_tx_sig are required' },
      400
    );
  }

  const existing = await c.env.DB.prepare(
    'SELECT id FROM blitz_bets WHERE bet_tx_sig = ?'
  )
    .bind(betTxSig)
    .first<{ id: string }>();

  if (existing) {
    return c.json({ error: 'Duplicate bet_tx_sig' }, 409);
  }

  try {
    await verifyBlitzWagerTransaction(c.env, {
      signature: betTxSig,
      expectedSender: walletAddress,
      tokenAddress,
      direction: direction as Direction,
    });
  } catch (err) {
    if (err instanceof SolanaServiceError) {
      return c.json({ error: err.message }, err.status);
    }
    return c.json({ error: 'On-chain transaction verification failed' }, 400);
  }

  let entryPrice: number;
  try {
    const priceRes = await getLivePrice(c.env, tokenAddress);
    entryPrice = priceRes.price_usd;
  } catch (err) {
    if (err instanceof CoinGeckoError) {
      return c.json({ error: err.message }, err.status === 404 ? 404 : 502);
    }
    return c.json({ error: 'Failed to lock entry price from CoinGecko' }, 502);
  }

  const user = await c.env.DB.prepare(
    'SELECT has_seeker_sgt FROM users WHERE wallet_address = ?'
  )
    .bind(walletAddress)
    .first<{ has_seeker_sgt: number }>();

  const hasSgt =
    user?.has_seeker_sgt === 1 ||
    (c.env.ENVIRONMENT === 'development' && debugSgt === true);
  const seekerMultiplier: 1 | 2 = hasSgt ? 2 : 1;

  const betId = crypto.randomUUID();
  const createdAt = Date.now();
  const expiresAt = createdAt + 60_000;

  try {
    await c.env.DB.prepare(
      `INSERT INTO blitz_bets (
         id, wallet_address, token_address, token_symbol, direction,
         amount_lamports, entry_price, bet_tx_sig, status, points_awarded, created_at, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 0, ?, ?)`
    )
      .bind(
        betId,
        walletAddress,
        tokenAddress,
        tokenSymbol,
        direction,
        WAGER_LAMPORTS,
        entryPrice,
        betTxSig,
        createdAt,
        expiresAt
      )
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('unique')) {
      return c.json({ error: 'Duplicate bet_tx_sig' }, 409);
    }
    throw err;
  }

  return c.json(
    {
      bet_id: betId,
      entry_price: entryPrice,
      expires_at: expiresAt,
      seeker_multiplier: seekerMultiplier,
    },
    201
  );
});

blitzRoutes.post('/settle/:betId', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;
  const betId = c.req.param('betId')?.trim() ?? '';

  if (!betId) {
    return c.json({ error: 'betId is required' }, 400);
  }

  let debugSgt = false;
  try {
    const body = (await c.req.json()) as { debug_sgt?: unknown };
    debugSgt = typeof body?.debug_sgt === 'boolean' ? body.debug_sgt : false;
  } catch {
    // Optional body
  }

  const bet = await c.env.DB.prepare('SELECT * FROM blitz_bets WHERE id = ?')
    .bind(betId)
    .first<BlitzBetRow>();

  if (!bet) {
    return c.json({ error: 'Bet not found' }, 404);
  }

  if (bet.wallet_address !== walletAddress) {
    return c.json({ error: 'Forbidden: bet belongs to another wallet' }, 403);
  }

  try {
    const result = await settleSingleBet(c.env, bet, { debugSgt });
    return c.json(result, 200);
  } catch (err) {
    if (err instanceof SettlementConflictError) {
      return c.json(err.payload, 409);
    }
    if (err instanceof CoinGeckoError) {
      return c.json({ error: err.message }, err.status === 404 ? 502 : err.status);
    }
    if (err instanceof SolanaServiceError) {
      return c.json({ error: err.message }, err.status === 400 ? 503 : err.status);
    }
    return c.json({ error: 'Failed to settle Blitz bet' }, 503);
  }
});
