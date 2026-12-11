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
  TICKET_LAMPORTS,
  TICKET_WIN_PAYOUT_LAMPORTS,
  TIE_REFUND_LAMPORTS,
  WAGER_LAMPORTS,
  WIN_PAYOUT_LAMPORTS,
  broadcastVaultTransfer,
  getPayoutChainStatus,
  getVaultStatus,
  isValidSolanaAddress,
  prepareVaultTransfer,
  verifyBlitzWagerTransaction,
  type PreparedVaultTransfer,
} from '../services/solana';
import { hasChartOnTheClock, settleAbandonedRuns } from '../services/arcadeRuns';
import {
  TICKET_BET_PREFIX,
  findTicketPurchase,
  getTicketBalance,
  hasLiveTicketRound,
  isTicketBetKey,
  placeTicketBet,
  ticketBetKey,
} from '../services/tickets';
import type {
  AppEnv,
  Bindings,
  BlitzBetRow,
  BlitzDurationSeconds,
  BlitzStatus,
  Direction,
  PayoutState,
  TokenSecurityInfo,
  TrendingPoolsPayload,
  UserRow,
} from '../types';

const VOLATILITY_ALERT_THRESHOLD_PCT = 15;
const VOLATILITY_COOLDOWN_SECONDS = 300;
const SETTLE_LOCK_TTL_SECONDS = 60;
const ALLOWED_BLITZ_DURATIONS = new Set<number>([3, 5, 15, 30, 60]);
const DEFAULT_BLITZ_DURATION_SECONDS: BlitzDurationSeconds = 5;
const RUG_HUNTER_MULTIPLIER = 1.5;
const CLAIM_PREFIX = 'PENDING:';
/** A claim older than this belongs to a settle attempt that died; it is safe to take over. */
const CLAIM_STALE_MS = 90_000;

/**
 * Checks whether a cached token carries rug-risk signals (active authority, high whale
 * concentration, or shallow liquidity). Only DUMP calls on flagged tokens earn Rug Hunter Bonus.
 */
async function evaluateRugHunterEligible(
  env: Bindings,
  tokenAddress: string,
  direction: Direction
): Promise<boolean> {
  if (direction !== 'DUMP') return false;

  // 1. Check cached trending pools (contains liquidity + security flags)
  for (const key of ['cg:trending_pools:solana', 'cg:trending_pools:solana:stale']) {
    try {
      const raw = await env.CACHE.get(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as TrendingPoolsPayload;
      const match = parsed.tokens?.find((t) => t.token_address === tokenAddress);
      if (match) {
        return (
          !match.mint_authority_revoked ||
          !match.freeze_authority_revoked ||
          match.top_10_holders_pct > 35 ||
          match.liquidity_usd < 25_000
        );
      }
    } catch {
      // Ignore malformed cache entry
    }
  }

  // 2. Fall back to cached token security info if available
  try {
    const rawInfo = await env.CACHE.get(`cg:token_info:solana:${tokenAddress}`);
    if (rawInfo) {
      const info = JSON.parse(rawInfo) as Partial<TokenSecurityInfo>;
      return (
        info.mint_authority_revoked === false ||
        info.freeze_authority_revoked === false ||
        (typeof info.top_10_holders_pct === 'number' && info.top_10_holders_pct > 35)
      );
    }
  } catch {
    // Ignore malformed cache entry
  }

  return false;
}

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
  /** null: nothing owed. SENT: payout signed/queued, not yet confirmed. CONFIRMED: landed on-chain. */
  payout_state: PayoutState | null;
  /** What the Vault owes for this bet, in lamports; null when nothing is paid on-chain. */
  payout_lamports: number | null;
  /** What the bet cost: 2_500_000 for a ticket, 50_000_000 for a signed wager. */
  stake_lamports: number;
  /** Ticket bets only: the player's balance after settlement (a tie returns the ticket). */
  tickets: number | null;
  points_awarded: number;
  rug_hunter_bonus: boolean;
  current_streak: number;
  best_streak: number;
  /** The player's total after this bet, so the app can show it without adding points itself. */
  total_points: number;
  server_time: number;
}

export class SettlementConflictError extends Error {
  status = 409 as const;
  payload: Record<string, unknown>;

  constructor(payload: Record<string, unknown>) {
    super(String(payload.error ?? 'Conflict'));
    this.payload = payload;
  }
}

function isClaimToken(sig: string | null | undefined): sig is string {
  return typeof sig === 'string' && sig.startsWith(CLAIM_PREFIX);
}

function newClaimToken(): string {
  return `${CLAIM_PREFIX}${Date.now()}:${crypto.randomUUID()}`;
}

function claimAgeMs(claim: string, bet: BlitzBetRow): number {
  const ts = Number(claim.slice(CLAIM_PREFIX.length).split(':')[0]);
  // Claims written by older code carry no timestamp; age them from the round's expiry instead.
  return Number.isFinite(ts) && ts > 0 ? Date.now() - ts : Date.now() - bet.expires_at;
}

async function readUserStats(
  env: Bindings,
  walletAddress: string
): Promise<{ current_streak: number; best_streak: number; total_points: number }> {
  const user = await env.DB.prepare(
    'SELECT current_streak, best_streak, total_points FROM users WHERE wallet_address = ?'
  )
    .bind(walletAddress)
    .first<{ current_streak: number; best_streak: number; total_points: number }>();
  return {
    current_streak: Number(user?.current_streak ?? 0),
    best_streak: Number(user?.best_streak ?? 0),
    total_points: Number(user?.total_points ?? 0),
  };
}

async function settledResponse(env: Bindings, bet: BlitzBetRow): Promise<SettlementResponse> {
  return {
    bet_id: bet.id,
    status: bet.status as Exclude<BlitzStatus, 'ACTIVE'>,
    entry_price: bet.entry_price,
    exit_price: bet.exit_price ?? bet.entry_price,
    payout_tx_sig: isClaimToken(bet.payout_tx_sig) ? null : bet.payout_tx_sig,
    payout_state: bet.payout_state ?? null,
    payout_lamports: bet.payout_lamports ?? null,
    stake_lamports: bet.amount_lamports,
    tickets: isTicketBetKey(bet.bet_tx_sig)
      ? await getTicketBalance(env, bet.wallet_address)
      : null,
    points_awarded: bet.points_awarded,
    rug_hunter_bonus: bet.rug_hunter_bonus === 1,
    ...(await readUserStats(env, bet.wallet_address)),
    server_time: Date.now(),
  };
}

/**
 * What a settled bet is owed. A ticket bet wins 1.9 tickets on-chain and gets its ticket back
 * on a tie; a signed wager from the first release keeps its 0.095 / 0.05 SOL amounts.
 */
export function payoutFor(
  bet: Pick<BlitzBetRow, 'id' | 'bet_tx_sig'>,
  status: BlitzStatus
): { lamports: number; returnTicket: boolean; memo?: string } {
  if (isTicketBetKey(bet.bet_tx_sig)) {
    if (status === 'WON') {
      return {
        lamports: TICKET_WIN_PAYOUT_LAMPORTS,
        returnTicket: false,
        memo: `blitz-win:${bet.id}`,
      };
    }
    return { lamports: 0, returnTicket: status === 'TIE' };
  }
  const lamports =
    status === 'WON' ? WIN_PAYOUT_LAMPORTS : status === 'TIE' ? TIE_REFUND_LAMPORTS : 0;
  return { lamports, returnTicket: false };
}

/** Signs a payout, with a memo only when the bet has one (signed wagers stay bare transfers). */
function preparePayout(
  env: Bindings,
  recipient: string,
  lamports: number,
  memo: string | undefined
): Promise<PreparedVaultTransfer> {
  return memo
    ? prepareVaultTransfer(env, recipient, lamports, undefined, memo)
    : prepareVaultTransfer(env, recipient, lamports);
}

/**
 * Settles one expired bet.
 *
 * The outcome (exit price, WON/LOST/TIE) is decided and written to D1 exactly once. A payout,
 * when due, is signed BEFORE that write and persisted WITH it; only then is it broadcast. So:
 *  - a crash before the write leaves the bet ACTIVE with nothing sent (the claim goes stale
 *    and the next attempt takes over);
 *  - a crash or RPC timeout after the write leaves payout_state = 'SENT', and
 *    `reconcilePayouts` re-broadcasts the SAME signed transaction, which can land at most once.
 * No path can sign a second payout while an earlier one may still land.
 */
export async function settleSingleBet(
  env: Bindings,
  bet: BlitzBetRow,
  options?: { debugSgt?: boolean }
): Promise<SettlementResponse> {
  if (bet.status !== 'ACTIVE') {
    return settledResponse(env, bet);
  }

  if (Date.now() < bet.expires_at) {
    throw new SettlementConflictError({
      error: 'Round has not expired',
      expires_at: bet.expires_at,
      server_time: Date.now(),
    });
  }

  if (isClaimToken(bet.payout_tx_sig)) {
    if (claimAgeMs(bet.payout_tx_sig, bet) < CLAIM_STALE_MS) {
      throw new SettlementConflictError({ error: 'Settlement in progress' });
    }
    // The previous attempt died between claiming and finalizing; nothing was broadcast.
    await env.DB.prepare(
      `UPDATE blitz_bets SET payout_tx_sig = NULL
       WHERE id = ? AND status = 'ACTIVE' AND payout_tx_sig = ?`
    )
      .bind(bet.id, bet.payout_tx_sig)
      .run();
  }

  const lockKey = `settle_lock:${bet.id}`;
  const existingLock = await env.CACHE.get(lockKey);
  if (existingLock) {
    throw new SettlementConflictError({ error: 'Settlement in progress' });
  }

  await env.CACHE.put(lockKey, '1', { expirationTtl: SETTLE_LOCK_TTL_SECONDS });

  try {
    // 1. Atomic D1 claim before calling CoinGecko or touching the Vault
    const claimToken = newClaimToken();
    const claimResult = await env.DB.prepare(
      `UPDATE blitz_bets
       SET payout_tx_sig = ?
       WHERE id = ? AND status = 'ACTIVE' AND payout_tx_sig IS NULL`
    )
      .bind(claimToken, bet.id)
      .run();

    if (Number(claimResult.meta?.changes ?? 0) !== 1) {
      const current = await env.DB.prepare('SELECT * FROM blitz_bets WHERE id = ?')
        .bind(bet.id)
        .first<BlitzBetRow>();

      if (current && current.status !== 'ACTIVE') {
        return settledResponse(env, current);
      }

      throw new SettlementConflictError({ error: 'Settlement in progress' });
    }

    let exitPrice: number;
    let nextStatus: Exclude<BlitzStatus, 'ACTIVE'>;
    let pointsAwarded: number;
    let user: UserRow | null = null;

    try {
      // 2. Strict live CoinGecko lookup (bypasses KV cache, max 2s timeout)
      const priceResult = await getSettlementPrice(env, bet.token_address);
      exitPrice = priceResult.price_usd;

      user = await env.DB.prepare('SELECT * FROM users WHERE wallet_address = ?')
        .bind(bet.wallet_address)
        .first<UserRow>();
    } catch (err) {
      // Release the claim so a retry or the cron sweep can settle later. Nothing was sent.
      await env.DB.prepare(
        `UPDATE blitz_bets
         SET payout_tx_sig = NULL
         WHERE id = ? AND status = 'ACTIVE' AND payout_tx_sig = ?`
      )
        .bind(bet.id, claimToken)
        .run();
      throw err;
    }

    const hasSgt =
      user?.has_seeker_sgt === 1 ||
      (env.ENVIRONMENT === 'development' && options?.debugSgt === true);
    const seekerMultiplier = hasSgt ? 2 : 1;

    const isWin =
      (bet.direction === 'PUMP' && exitPrice > bet.entry_price) ||
      (bet.direction === 'DUMP' && exitPrice < bet.entry_price);
    const isTie = exitPrice === bet.entry_price;

    nextStatus = isWin ? 'WON' : isTie ? 'TIE' : 'LOST';
    const hasRugHunterBonus = bet.rug_hunter_bonus === 1;
    pointsAwarded =
      nextStatus === 'WON'
        ? Math.round(100 * seekerMultiplier * (hasRugHunterBonus ? RUG_HUNTER_MULTIPLIER : 1))
        : 0;

    const payout = payoutFor(bet, nextStatus);
    const payoutLamports = payout.lamports;

    // 3. Sign (do NOT broadcast) the payout. If signing fails (RPC down, Vault empty) the
    //    outcome is still recorded now and the reconciler signs + sends the payout later, so
    //    the result never drifts with a later price.
    let prepared: PreparedVaultTransfer | null = null;
    if (payoutLamports > 0) {
      try {
        prepared = await preparePayout(env, bet.wallet_address, payoutLamports, payout.memo);
      } catch (err) {
        console.warn(
          `[Settle] payout for bet ${bet.id} deferred to reconciler:`,
          err instanceof Error ? err.message : err
        );
      }
    }

    // 4. Record outcome + signed payout in one atomic write, guarded by our claim
    const payoutState: PayoutState | null = payoutLamports > 0 ? 'SENT' : null;
    const now = Date.now();
    const outcomeWrite = env.DB.prepare(
      `UPDATE blitz_bets
       SET status = ?, exit_price = ?, points_awarded = ?, settled_at = ?,
           payout_tx_sig = ?, payout_state = ?, payout_lamports = ?,
           payout_raw_tx = ?, payout_last_valid_block_height = ?
       WHERE id = ? AND status = 'ACTIVE' AND payout_tx_sig = ?`
    ).bind(
      nextStatus,
      exitPrice,
      pointsAwarded,
      now,
      prepared?.signature ?? null,
      payoutState,
      payoutLamports > 0 ? payoutLamports : null,
      prepared?.rawTxBase64 ?? null,
      prepared?.lastValidBlockHeight ?? null,
      bet.id,
      claimToken
    );
    // A tied ticket bet gets its ticket back in the same transaction as the outcome. The credit
    // runs first and only while our claim still holds, which is exactly when the outcome write
    // after it succeeds: the ticket can never come back without the TIE, or twice.
    const writes = payout.returnTicket
      ? [
          env.DB.prepare(
            `UPDATE users SET blitz_tickets = blitz_tickets + 1, updated_at = ?
             WHERE wallet_address = ?
               AND EXISTS (
                 SELECT 1 FROM blitz_bets
                 WHERE id = ? AND status = 'ACTIVE' AND payout_tx_sig = ?
               )`
          ).bind(now, bet.wallet_address, bet.id, claimToken),
          outcomeWrite,
        ]
      : [outcomeWrite];
    const updateRes = (await env.DB.batch(writes)).at(-1);

    if (Number(updateRes?.meta?.changes ?? 0) !== 1) {
      // Our claim was taken over as stale: someone else owns the outcome. Never broadcast.
      const racedBet = await env.DB.prepare('SELECT * FROM blitz_bets WHERE id = ?')
        .bind(bet.id)
        .first<BlitzBetRow>();
      if (racedBet && racedBet.status !== 'ACTIVE') {
        return settledResponse(env, racedBet);
      }
      throw new SettlementConflictError({ error: 'Settlement in progress' });
    }

    // 5. Update user stats straight after the bet state transition, before any RPC round trip:
    //    a concurrent caller that finds the bet already settled reads these stats back, and must
    //    not see the pre-settlement streak.
    let newStreak = Number(user?.current_streak ?? 0);

    if (nextStatus === 'WON') {
      newStreak += 1;
      const newBest = Math.max(Number(user?.best_streak ?? 0), newStreak);
      await env.DB.prepare(
        `UPDATE users
         SET current_streak = ?, best_streak = ?, total_points = total_points + ?, wins = wins + 1, updated_at = ?
         WHERE wallet_address = ?`
      )
        .bind(newStreak, newBest, pointsAwarded, now, bet.wallet_address)
        .run();
      await env.CACHE.delete('leaderboard:top50');
    } else if (nextStatus === 'LOST') {
      newStreak = 0;
      await env.DB.prepare(
        `UPDATE users
         SET current_streak = 0, losses = losses + 1, updated_at = ?
         WHERE wallet_address = ?`
      )
        .bind(now, bet.wallet_address)
        .run();
      await env.CACHE.delete('leaderboard:top50');
    }

    // 6. Only now put the payout on the wire. Failure here is fine: it is persisted.
    if (prepared) {
      await broadcastVaultTransfer(env, prepared.rawTxBase64);
    }

    // 7. Dispatch Expo Push Notification if user registered a token
    await sendBlitzSettlementNotification(user?.expo_push_token, {
      betId: bet.id,
      tokenSymbol: bet.token_symbol,
      status: nextStatus,
      pointsAwarded,
      payoutLamports: payoutLamports > 0 ? payoutLamports : null,
      ticketReturned: payout.returnTicket,
    });

    return {
      bet_id: bet.id,
      status: nextStatus,
      entry_price: bet.entry_price,
      exit_price: exitPrice,
      payout_tx_sig: prepared?.signature ?? null,
      payout_state: payoutState,
      payout_lamports: payoutLamports > 0 ? payoutLamports : null,
      stake_lamports: bet.amount_lamports,
      tickets: isTicketBetKey(bet.bet_tx_sig)
        ? await getTicketBalance(env, bet.wallet_address)
        : null,
      points_awarded: pointsAwarded,
      rug_hunter_bonus: hasRugHunterBonus,
      ...(await readUserStats(env, bet.wallet_address)),
      server_time: Date.now(),
    };
  } finally {
    await env.CACHE.delete(lockKey);
  }
}

/**
 * Signs a (new) payout for a settled bet and persists it, guarded on the signature we believe
 * is current, so two reconcilers can never both replace it. Broadcasts only if we won the write.
 */
async function signAndPersistPayout(
  env: Bindings,
  bet: BlitzBetRow,
  previousSig: string | null
): Promise<boolean> {
  const lamports = Number(bet.payout_lamports ?? 0);
  if (lamports <= 0) return false;

  const prepared = await preparePayout(
    env,
    bet.wallet_address,
    lamports,
    payoutFor(bet, bet.status).memo
  );
  const res = await env.DB.prepare(
    `UPDATE blitz_bets
     SET payout_tx_sig = ?, payout_raw_tx = ?, payout_last_valid_block_height = ?
     WHERE id = ? AND payout_state = 'SENT' AND payout_tx_sig IS ?`
  )
    .bind(
      prepared.signature,
      prepared.rawTxBase64,
      prepared.lastValidBlockHeight,
      bet.id,
      previousSig
    )
    .run();

  if (Number(res.meta?.changes ?? 0) !== 1) return false;
  await broadcastVaultTransfer(env, prepared.rawTxBase64);
  return true;
}

/**
 * Drives every payout in state 'SENT' to 'CONFIRMED':
 *  - confirmed on-chain       -> mark CONFIRMED
 *  - still within blockhash   -> re-broadcast the same signed bytes
 *  - expired / failed / never signed -> sign a fresh transaction (the old one can no longer land)
 */
export async function reconcilePayouts(
  env: Bindings,
  options?: { betId?: string; limit?: number }
): Promise<{ confirmed: number; resent: number; resigned: number }> {
  const limit = options?.limit ?? 25;
  const rows = options?.betId
    ? await env.DB.prepare(`SELECT * FROM blitz_bets WHERE id = ? AND payout_state = 'SENT'`)
        .bind(options.betId)
        .all<BlitzBetRow>()
    : await env.DB.prepare(
        `SELECT * FROM blitz_bets WHERE payout_state = 'SENT'
         ORDER BY settled_at ASC LIMIT ?`
      )
        .bind(limit)
        .all<BlitzBetRow>();

  const summary = { confirmed: 0, resent: 0, resigned: 0 };

  for (const bet of rows.results ?? []) {
    try {
      if (!bet.payout_tx_sig || !bet.payout_raw_tx || bet.payout_last_valid_block_height == null) {
        if (await signAndPersistPayout(env, bet, bet.payout_tx_sig ?? null)) summary.resigned += 1;
        continue;
      }

      const chain = await getPayoutChainStatus(
        env,
        bet.payout_tx_sig,
        Number(bet.payout_last_valid_block_height)
      );

      if (chain === 'confirmed') {
        const res = await env.DB.prepare(
          `UPDATE blitz_bets SET payout_state = 'CONFIRMED', payout_raw_tx = NULL
           WHERE id = ? AND payout_state = 'SENT' AND payout_tx_sig = ?`
        )
          .bind(bet.id, bet.payout_tx_sig)
          .run();
        if (Number(res.meta?.changes ?? 0) === 1) summary.confirmed += 1;
      } else if (chain === 'pending') {
        if (await broadcastVaultTransfer(env, bet.payout_raw_tx)) summary.resent += 1;
      } else {
        if (await signAndPersistPayout(env, bet, bet.payout_tx_sig)) summary.resigned += 1;
      }
    } catch (err) {
      console.warn(
        `[Reconcile] payout for bet ${bet.id} not reconciled:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return summary;
}

/** Polls one bet's payout a few times right after settlement so it confirms without waiting for cron. */
export async function confirmPayoutSoon(
  env: Bindings,
  betId: string,
  attempts = 5,
  delayMs = 2_000
): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    const row = await env.DB.prepare('SELECT payout_state FROM blitz_bets WHERE id = ?')
      .bind(betId)
      .first<{ payout_state: PayoutState | null }>();
    if (row?.payout_state !== 'SENT') return;
    await reconcilePayouts(env, { betId });
  }
}

export async function settleExpiredBets(env: Bindings): Promise<number> {
  const now = Date.now();
  // Includes bets whose claim went stale (a settle attempt died); settleSingleBet takes those over
  // and skips the ones still being settled.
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
      if (err instanceof SettlementConflictError) continue;
      console.warn(
        `[Cron] Failed to settle bet ${bet.id}:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return settledCount;
}

/**
 * Asks the BetSettler Durable Object to settle this bet the moment it expires, so the exit price
 * is taken at expiry rather than whenever the player chooses to call /settle. Best effort: the
 * client call and the cron sweep remain as fallbacks.
 */
async function scheduleSettlementAtExpiry(
  env: Bindings,
  betId: string,
  expiresAt: number
): Promise<void> {
  if (!env.SETTLER) return;
  try {
    const stub = env.SETTLER.get(env.SETTLER.idFromName(betId));
    await stub.fetch('https://settler/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bet_id: betId, expires_at: expiresAt }),
    });
  } catch (err) {
    console.warn(
      `[Settler] could not schedule bet ${betId}:`,
      err instanceof Error ? err.message : err
    );
  }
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

// Asked by the app before the player signs a wager, so no SOL is sent to a vault that cannot pay
// `ticket_lamports` tells the app this server sells tickets, and at what price, before it signs.
blitzRoutes.get('/vault', async (c) =>
  c.json({ ...(await getVaultStatus(c.env)), ticket_lamports: TICKET_LAMPORTS })
);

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

async function existingBetResponse(
  env: Bindings,
  betTxSig: string,
  walletAddress: string,
  debugSgt: boolean
): Promise<
  | { status: 200; body: Record<string, unknown> }
  | { status: 409; body: { error: string } }
  | null
> {
  const existing = await env.DB.prepare('SELECT * FROM blitz_bets WHERE bet_tx_sig = ?')
    .bind(betTxSig)
    .first<BlitzBetRow>();
  if (!existing) return null;

  if (existing.wallet_address !== walletAddress) {
    return { status: 409, body: { error: 'Duplicate bet_tx_sig' } };
  }

  return { status: 200, body: await betReplayBody(env, existing, debugSgt) };
}

/** A bet that already exists, in the shape `POST /bet` answers with. */
async function betReplayBody(
  env: Bindings,
  existing: BlitzBetRow,
  debugSgt: boolean
): Promise<Record<string, unknown>> {
  const user = await env.DB.prepare(
    'SELECT has_seeker_sgt, blitz_tickets FROM users WHERE wallet_address = ?'
  )
    .bind(existing.wallet_address)
    .first<{ has_seeker_sgt: number; blitz_tickets: number }>();
  const hasSgt =
    user?.has_seeker_sgt === 1 || (env.ENVIRONMENT === 'development' && debugSgt === true);

  return {
    bet_id: existing.id,
    entry_price: existing.entry_price,
    expires_at: existing.expires_at,
    duration_seconds: Number(existing.duration_seconds ?? DEFAULT_BLITZ_DURATION_SECONDS),
    rug_hunter_bonus: existing.rug_hunter_bonus === 1,
    seeker_multiplier: hasSgt ? 2 : 1,
    server_time: Date.now(),
    status: existing.status,
    replayed: true,
    ...(isTicketBetKey(existing.bet_tx_sig)
      ? { tickets_left: Number(user?.blitz_tickets ?? 0) }
      : {}),
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A bet paid with a ticket: no transaction to verify, so the round starts as soon as the entry
 * price is locked. `client_bet_id` is chosen by the app for one swipe and makes the call
 * idempotent; `recover_only` looks that swipe's bet up without ever creating one.
 */
async function placeBetWithTicket(
  c: Context<AppEnv>,
  p: {
    walletAddress: string;
    clientBetId: string;
    tokenAddress: string;
    tokenSymbol: string;
    direction: Direction;
    durationSeconds: BlitzDurationSeconds;
    debugSgt: boolean;
    recoverOnly: boolean;
  }
) {
  const env = c.env;
  const replay = await existingBetResponse(
    env,
    ticketBetKey(p.clientBetId),
    p.walletAddress,
    p.debugSgt
  );
  if (replay) return c.json(replay.body, replay.status);
  if (p.recoverOnly) {
    return c.json({ error: 'No bet was placed for this swipe', code: 'bet_not_found' }, 404);
  }

  // An expired Arcade chart already cost its ticket, and one still on the clock holds one
  await settleAbandonedRuns(env.DB, p.walletAddress, Date.now());

  const user = await env.DB.prepare(
    'SELECT has_seeker_sgt, blitz_tickets FROM users WHERE wallet_address = ?'
  )
    .bind(p.walletAddress)
    .first<{ has_seeker_sgt: number; blitz_tickets: number }>();
  if (!user) {
    return c.json({ error: 'Account not found. Sign in again.' }, 401);
  }

  const noTickets = () =>
    c.json({ error: 'You have no tickets left', code: 'no_tickets' }, 402);
  const arcadeInProgress = () =>
    c.json(
      { error: 'Finish your Arcade chart before starting a Blitz round', code: 'arcade_in_progress' },
      409
    );
  const roundInProgress = async () => {
    // The running round may be THIS swipe's own (a retry that raced the first attempt):
    // then the answer is that round, never "another round is running, no ticket was spent"
    const own = await existingBetResponse(
      env,
      ticketBetKey(p.clientBetId),
      p.walletAddress,
      p.debugSgt
    );
    if (own) return c.json(own.body, own.status);

    const live = await env.DB.prepare(
      `SELECT * FROM blitz_bets
       WHERE wallet_address = ? AND status = 'ACTIVE' AND expires_at > ? AND bet_tx_sig LIKE ?
       ORDER BY created_at DESC LIMIT 1`
    )
      .bind(p.walletAddress, Date.now(), `${TICKET_BET_PREFIX}%`)
      .first<BlitzBetRow>();
    return c.json(
      {
        error: 'A Blitz round is already running',
        code: 'round_in_progress',
        ...(live ? { bet: await betReplayBody(env, live, p.debugSgt) } : {}),
      },
      409
    );
  };

  if (await hasLiveTicketRound(env, p.walletAddress, Date.now())) return roundInProgress();
  if (await hasChartOnTheClock(env.DB, p.walletAddress)) return arcadeInProgress();
  if (Number(user.blitz_tickets) < 1) return noTickets();

  let entryPrice: number;
  try {
    entryPrice = (await getLivePrice(env, p.tokenAddress)).price_usd;
  } catch (err) {
    if (err instanceof CoinGeckoError) {
      return c.json(
        { error: err.message, code: 'price_unavailable' },
        err.status === 404 ? 404 : 502
      );
    }
    return c.json(
      { error: 'Failed to lock entry price from CoinGecko', code: 'price_unavailable' },
      502
    );
  }
  const rugHunterEligible = await evaluateRugHunterEligible(
    env,
    p.tokenAddress,
    p.direction
  ).catch(() => false);

  const betId = crypto.randomUUID();
  const createdAt = Date.now();
  const expiresAt = createdAt + p.durationSeconds * 1000;
  const outcome = await placeTicketBet(env, {
    betId,
    clientBetId: p.clientBetId,
    walletAddress: p.walletAddress,
    tokenAddress: p.tokenAddress,
    tokenSymbol: p.tokenSymbol,
    direction: p.direction,
    entryPrice,
    createdAt,
    expiresAt,
    durationSeconds: p.durationSeconds,
    rugHunterBonus: rugHunterEligible,
  });

  if (outcome === 'no_tickets') return noTickets();
  if (outcome === 'round_in_progress') return roundInProgress();
  if (outcome === 'arcade_in_progress') return arcadeInProgress();
  if (outcome === 'duplicate') {
    // A concurrent request for the same swipe won the insert
    const raced = await existingBetResponse(
      env,
      ticketBetKey(p.clientBetId),
      p.walletAddress,
      p.debugSgt
    );
    if (raced) return c.json(raced.body, raced.status);
    return c.json({ error: 'Duplicate client_bet_id' }, 409);
  }

  scheduleBackgroundTask(c, scheduleSettlementAtExpiry(env, betId, expiresAt));

  const hasSgt =
    user.has_seeker_sgt === 1 || (env.ENVIRONMENT === 'development' && p.debugSgt === true);
  return c.json(
    {
      bet_id: betId,
      entry_price: entryPrice,
      expires_at: expiresAt,
      duration_seconds: p.durationSeconds,
      rug_hunter_bonus: rugHunterEligible,
      seeker_multiplier: hasSgt ? 2 : 1,
      server_time: Date.now(),
      tickets_left: await getTicketBalance(env, p.walletAddress),
    },
    201
  );
}

blitzRoutes.post('/bet', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;

  let body: {
    token_address?: unknown;
    token_symbol?: unknown;
    direction?: unknown;
    bet_tx_sig?: unknown;
    client_bet_id?: unknown;
    recover_only?: unknown;
    duration_seconds?: unknown;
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

  let durationSeconds: BlitzDurationSeconds = DEFAULT_BLITZ_DURATION_SECONDS;
  if (body?.duration_seconds !== undefined) {
    const rawDuration = Number(body.duration_seconds);
    if (!Number.isInteger(rawDuration) || !ALLOWED_BLITZ_DURATIONS.has(rawDuration)) {
      return c.json({ error: 'duration_seconds must be 3, 5, 15, 30, or 60' }, 400);
    }
    durationSeconds = rawDuration as BlitzDurationSeconds;
  }

  // Paid with a ticket instead of a signed transfer
  const clientBetId =
    typeof body?.client_bet_id === 'string' ? body.client_bet_id.trim() : '';
  if (body?.client_bet_id !== undefined) {
    if (betTxSig) {
      return c.json({ error: 'Send either bet_tx_sig or client_bet_id, not both' }, 400);
    }
    if (
      !UUID_PATTERN.test(clientBetId) ||
      !isValidSolanaAddress(tokenAddress) ||
      !tokenSymbol ||
      (direction !== 'PUMP' && direction !== 'DUMP')
    ) {
      return c.json(
        {
          error:
            'token_address, token_symbol, direction (PUMP|DUMP), and a UUID client_bet_id are required',
        },
        400
      );
    }
    return placeBetWithTicket(c, {
      walletAddress,
      clientBetId,
      tokenAddress,
      tokenSymbol,
      direction,
      durationSeconds,
      debugSgt,
      recoverOnly: body?.recover_only === true,
    });
  }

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

  // Idempotent on bet_tx_sig: the app retries this call when a response is lost after the wager
  // already landed on-chain, so the same wallet re-submitting gets its existing bet back.
  const replay = await existingBetResponse(c.env, betTxSig, walletAddress, debugSgt);
  if (replay) {
    return c.json(replay.body, replay.status);
  }

  // Check spent-wager marker and account existence in parallel before touching chain or CoinGecko.
  const [spent, boughtTickets, user] = await Promise.all([
    c.env.DB.prepare('SELECT 1 AS spent FROM spent_wager_sigs WHERE bet_tx_sig = ?')
      .bind(betTxSig)
      .first('spent'),
    // A transaction that bought tickets can never also be a wager
    findTicketPurchase(c.env, betTxSig),
    c.env.DB.prepare('SELECT has_seeker_sgt FROM users WHERE wallet_address = ?')
      .bind(walletAddress)
      .first<{ has_seeker_sgt: number }>(),
  ]);
  if (spent || boughtTickets) {
    return c.json({ error: 'Duplicate bet_tx_sig' }, 409);
  }

  // The session outlives the account: after "Delete my data" there is nobody to hold this bet.
  // Say so before the wager is checked, so the app keeps it and registers it after a new sign-in.
  if (!user) {
    return c.json({ error: 'Account not found. Sign in again.' }, 401);
  }

  // Verify the on-chain transfer, lock the live entry price, and check Rug Hunter eligibility
  // concurrently. If either verification or pricing fails, abort the sibling immediately so the
  // request fails fast instead of waiting out both upstream timeouts.
  const betAbort = new AbortController();
  let firstFailure: 'verify' | 'price' | null = null;

  const verifyPromise = verifyBlitzWagerTransaction(
    c.env,
    {
      signature: betTxSig,
      expectedSender: walletAddress,
      tokenAddress,
      direction: direction as Direction,
    },
    { signal: betAbort.signal }
  ).catch((err) => {
    if (firstFailure === null) {
      firstFailure = 'verify';
      betAbort.abort();
    }
    throw err;
  });

  const pricePromise = getLivePrice(c.env, tokenAddress, undefined, {
    signal: betAbort.signal,
  }).catch((err) => {
    if (firstFailure === null) {
      firstFailure = 'price';
      betAbort.abort();
    }
    throw err;
  });

  const rugHunterPromise = evaluateRugHunterEligible(
    c.env,
    tokenAddress,
    direction as Direction
  ).catch(() => false);

  const [verifyRes, priceRes, rugHunterRes] = await Promise.allSettled([
    verifyPromise,
    pricePromise,
    rugHunterPromise,
  ]);

  if (verifyRes.status === 'rejected' && firstFailure !== 'price') {
    const err = verifyRes.reason;
    if (err instanceof SolanaServiceError) {
      return c.json(
        {
          error: err.message,
          code: err.code ?? (err.status === 503 ? 'rpc_unavailable' : 'tx_invalid'),
        },
        err.status
      );
    }
    return c.json(
      { error: 'On-chain transaction verification failed', code: 'tx_invalid' },
      400
    );
  }

  if (priceRes.status === 'rejected') {
    const err = priceRes.reason;
    if (err instanceof CoinGeckoError) {
      return c.json(
        { error: err.message, code: 'price_unavailable' },
        err.status === 404 ? 404 : 502
      );
    }
    return c.json(
      { error: 'Failed to lock entry price from CoinGecko', code: 'price_unavailable' },
      502
    );
  }

  if (verifyRes.status === 'rejected') {
    const err = verifyRes.reason;
    if (err instanceof SolanaServiceError) {
      return c.json(
        {
          error: err.message,
          code: err.code ?? (err.status === 503 ? 'rpc_unavailable' : 'tx_invalid'),
        },
        err.status
      );
    }
    return c.json(
      { error: 'On-chain transaction verification failed', code: 'tx_invalid' },
      400
    );
  }

  const entryPrice = priceRes.value.price_usd;

  const hasSgt =
    user?.has_seeker_sgt === 1 ||
    (c.env.ENVIRONMENT === 'development' && debugSgt === true);
  const seekerMultiplier: 1 | 2 = hasSgt ? 2 : 1;

  const betId = crypto.randomUUID();
  const createdAt = Date.now();
  const expiresAt = createdAt + durationSeconds * 1000;
  const rugHunterEligible = rugHunterRes.status === 'fulfilled' ? rugHunterRes.value : false;
  const rugHunterInt = rugHunterEligible ? 1 : 0;

  try {
    await c.env.DB.prepare(
      `INSERT INTO blitz_bets (
         id, wallet_address, token_address, token_symbol, direction,
         amount_lamports, entry_price, bet_tx_sig, status, points_awarded,
         created_at, expires_at, duration_seconds, rug_hunter_bonus
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 0, ?, ?, ?, ?)`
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
        expiresAt,
        durationSeconds,
        rugHunterInt
      )
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('unique')) {
      // A concurrent request with the same signature won the insert
      const raced = await existingBetResponse(c.env, betTxSig, walletAddress, debugSgt);
      if (raced) return c.json(raced.body, raced.status);
      return c.json({ error: 'Duplicate bet_tx_sig' }, 409);
    }
    throw err;
  }

  // Schedule the BetSettler DO alarm in the background so the player enters the round immediately.
  scheduleBackgroundTask(c, scheduleSettlementAtExpiry(c.env, betId, expiresAt));

  return c.json(
    {
      bet_id: betId,
      entry_price: entryPrice,
      expires_at: expiresAt,
      duration_seconds: durationSeconds,
      rug_hunter_bonus: rugHunterEligible,
      seeker_multiplier: seekerMultiplier,
      server_time: Date.now(),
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
    if (result.payout_state === 'SENT') {
      // Confirm (or re-send) the payout shortly after responding instead of making the player wait
      scheduleBackgroundTask(c, confirmPayoutSoon(c.env, bet.id));
    }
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
