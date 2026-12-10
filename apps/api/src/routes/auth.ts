import { Hono } from 'hono';
import { requireAuth, signAuthJwt } from '../middleware/auth';
import { EXPO_PUSH_TOKEN_REGEX } from '../services/notifications';
import {
  DEFAULT_SIWS_DOMAIN,
  buildSignInPayload,
  verifySiws,
  type SignInPayload,
} from '../services/siws';
import { resolveSeekerPerk } from '../services/seekerClaims';
import { lookupSkrName } from '../services/skrName';
import { isValidSolanaAddress } from '../services/solana';
import type { AppEnv, Bindings, UserProfile, UserRow } from '../types';

const NONCE_TTL_SECONDS = 300;
const inflightNonces = new Set<string>();
const UNBOUND_NONCE_SCOPE = 'any';

const SIWS_FAILURE_MESSAGES = {
  signature: 'Invalid sign-in signature',
  domain: 'Sign-in message was issued for another site',
  expired: 'Nonce expired',
  malformed: 'Malformed sign-in message',
} as const;

/** The domain players see in their wallet's sign-in prompt, and the only one accepted back. */
function siwsDomain(env: Bindings): string {
  return env.SIWS_DOMAIN?.trim() || DEFAULT_SIWS_DOMAIN;
}

/** Removes spent-nonce markers once the nonce they guard has expired anyway. Run from cron. */
export async function purgeExpiredNonces(env: Bindings): Promise<number> {
  const res = await env.DB.prepare('DELETE FROM used_nonces WHERE expires_at < ?')
    .bind(Date.now())
    .run();
  return Number(res.meta?.changes ?? 0);
}

function toUserProfile(row: UserRow): UserProfile {
  return {
    wallet_address: row.wallet_address,
    captain_name: row.captain_name ?? null,
    has_seeker_sgt: row.has_seeker_sgt === 1 ? 1 : 0,
    current_streak: Number(row.current_streak ?? 0),
    best_streak: Number(row.best_streak ?? 0),
    total_points: Number(row.total_points ?? 0),
    skr_name: row.skr_name ?? null,
  };
}

const MAX_SIGNED_MESSAGE_LENGTH = 4096;

const CAPTAIN_NAME_MAX_LEN = 24;
const CAPTAIN_NAME_MIN_LEN = 2;
const CAPTAIN_NAME_ALLOWED = /^[A-Za-z0-9 ._'-]+$/;

export function sanitizeCaptainName(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'captain_name must be a string or null' };
  }
  const normalized = raw.trim().replace(/\s+/g, ' ');
  if (normalized === '') {
    return { ok: true, value: null };
  }
  if (normalized.length < CAPTAIN_NAME_MIN_LEN || normalized.length > CAPTAIN_NAME_MAX_LEN) {
    return {
      ok: false,
      error: `Captain name must be ${CAPTAIN_NAME_MIN_LEN}–${CAPTAIN_NAME_MAX_LEN} characters`,
    };
  }
  if (!CAPTAIN_NAME_ALLOWED.test(normalized)) {
    return {
      ok: false,
      error: "Captain name may only contain letters, numbers, spaces, '.', '_', '-', or '''",
    };
  }
  return { ok: true, value: normalized };
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/nonce', async (c) => {
  let body: { wallet_address?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  // wallet_address is optional: the app asks for a nonce BEFORE opening the wallet (so it does
  // no network work while backgrounded) and may not know the address yet. An unbound nonce is
  // bound at verification time by the signature itself.
  const rawWallet =
    typeof body?.wallet_address === 'string' ? body.wallet_address.trim() : '';
  const hasWallet = rawWallet !== '';

  if (hasWallet && !isValidSolanaAddress(rawWallet)) {
    return c.json({ error: 'Invalid Solana wallet_address' }, 400);
  }
  const walletAddress = hasWallet ? rawWallet : UNBOUND_NONCE_SCOPE;

  const randomBytes = new Uint8Array(16);
  crypto.getRandomValues(randomBytes);
  const nonce = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const issuedAt = Date.now();

  // The wallet shows this Sign-In With Solana payload to the player and signs its text
  const payload = buildSignInPayload({
    domain: siwsDomain(c.env),
    nonce,
    nowMs: issuedAt,
    ttlSeconds: NONCE_TTL_SECONDS,
  });

  await c.env.CACHE.put(
    `nonce:${walletAddress}:${nonce}`,
    JSON.stringify({ issued_at: issuedAt, payload }),
    { expirationTtl: NONCE_TTL_SECONDS }
  );

  return c.json({
    nonce,
    issued_at: issuedAt,
    statement: payload.statement,
    sign_in_payload: payload,
  });
});

authRoutes.post('/verify', async (c) => {
  let body: {
    wallet_address?: unknown;
    signed_message?: unknown;
    signature?: unknown;
    nonce?: unknown;
    debug_sgt?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const walletAddress =
    typeof body?.wallet_address === 'string' ? body.wallet_address.trim() : '';
  const signedMessage =
    typeof body?.signed_message === 'string' ? body.signed_message.trim() : '';
  const signature = typeof body?.signature === 'string' ? body.signature.trim() : '';
  const nonce = typeof body?.nonce === 'string' ? body.nonce.trim() : '';
  const debugSgt = typeof body?.debug_sgt === 'boolean' ? body.debug_sgt : undefined;

  // A real sign-in message is a few hundred characters: do not hand anything huge to the parser
  if (signedMessage.length > MAX_SIGNED_MESSAGE_LENGTH) {
    return c.json({ error: 'signed_message is too long' }, 400);
  }

  if (!isValidSolanaAddress(walletAddress) || !signedMessage || !signature || !nonce) {
    return c.json(
      { error: 'wallet_address, nonce, signed_message, and signature are required' },
      400
    );
  }

  let nonceKey = `nonce:${walletAddress}:${nonce}`;
  let rawNonce = await c.env.CACHE.get(nonceKey);
  if (!rawNonce) {
    nonceKey = `nonce:${UNBOUND_NONCE_SCOPE}:${nonce}`;
    rawNonce = await c.env.CACHE.get(nonceKey);
  }
  if (!rawNonce) {
    return c.json({ error: 'Missing, expired, or replayed nonce' }, 401);
  }

  let issuedAt = 0;
  let payload: SignInPayload | null = null;
  try {
    const parsed = JSON.parse(rawNonce) as { issued_at?: number; payload?: SignInPayload };
    issuedAt = Number(parsed.issued_at ?? 0);
    payload = parsed.payload ?? null;
  } catch {
    return c.json({ error: 'Invalid stored nonce' }, 401);
  }

  if (!payload || payload.nonce !== nonce) {
    return c.json({ error: 'Invalid stored nonce' }, 401);
  }
  if (!issuedAt || Date.now() - issuedAt > NONCE_TTL_SECONDS * 1000) {
    return c.json({ error: 'Nonce expired' }, 401);
  }

  const verification = verifySiws({
    payload,
    walletAddress,
    signedMessageB64: signedMessage,
    signatureB64: signature,
    expectedDomain: siwsDomain(c.env),
    nowMs: Date.now(),
  });
  if (!verification.ok) {
    return c.json({ error: SIWS_FAILURE_MESSAGES[verification.reason] }, 401);
  }

  // Atomically claim single-use redemption across concurrent callers
  if (inflightNonces.has(nonceKey)) {
    return c.json({ error: 'Nonce already used' }, 401);
  }
  inflightNonces.add(nonceKey);

  try {
    try {
      await c.env.DB.prepare(
        'INSERT INTO used_nonces (nonce_key, expires_at) VALUES (?, ?)'
      )
        .bind(nonceKey, issuedAt + NONCE_TTL_SECONDS * 1000)
        .run();
    } catch {
      return c.json({ error: 'Nonce already used' }, 401);
    }

    await c.env.CACHE.delete(nonceKey);
  } finally {
    inflightNonces.delete(nonceKey);
  }

  // null = the chain could not be read right now: keep whatever perk is already stored
  // undefined = the .skr name could not be looked up: keep the stored one. Neither lookup may
  // fail the sign-in.
  const [perk, skrName] = await Promise.all([
    resolveSeekerPerk(c.env, walletAddress, debugSgt),
    lookupSkrName(c.env, walletAddress).catch(() => undefined),
  ]);
  const perkInt = perk === null ? null : perk ? 1 : 0;
  const now = Date.now();

  await c.env.DB.prepare(
    `INSERT INTO users (
       wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at
     ) VALUES (?, COALESCE(?, 0), 0, 0, 0, 0, 0, ?, ?)
     ON CONFLICT(wallet_address) DO UPDATE SET
       has_seeker_sgt = COALESCE(?, users.has_seeker_sgt),
       updated_at = excluded.updated_at`
  )
    .bind(walletAddress, perkInt, now, now, perkInt)
    .run();

  if (skrName !== undefined) {
    const stored = await c.env.DB.prepare(
      'SELECT skr_name FROM users WHERE wallet_address = ?'
    )
      .bind(walletAddress)
      .first<{ skr_name: string | null }>();
    if ((stored?.skr_name ?? null) !== skrName) {
      await c.env.DB.prepare('UPDATE users SET skr_name = ? WHERE wallet_address = ?')
        .bind(skrName, walletAddress)
        .run();
      // The board shows names, so a changed name must not wait for the cache to expire
      await c.env.CACHE.delete('leaderboard:top50');
    }
  }

  const row = await c.env.DB.prepare('SELECT * FROM users WHERE wallet_address = ?')
    .bind(walletAddress)
    .first<UserRow>();

  const user: UserProfile = row
    ? toUserProfile(row)
    : {
        wallet_address: walletAddress,
        captain_name: null,
        has_seeker_sgt: perk ? 1 : 0,
        current_streak: 0,
        best_streak: 0,
        total_points: 0,
        skr_name: skrName ?? null,
      };

  const hasSgtBool = user.has_seeker_sgt === 1;
  const token = await signAuthJwt(c.env.JWT_SECRET, walletAddress, hasSgtBool);
  return c.json({ token, user });
});

authRoutes.post('/push-token', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;
  let body: { expo_push_token?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const expoPushToken =
    typeof body?.expo_push_token === 'string' ? body.expo_push_token.trim() : '';

  if (!EXPO_PUSH_TOKEN_REGEX.test(expoPushToken)) {
    return c.json({ error: 'Invalid expo_push_token format' }, 400);
  }

  const now = Date.now();
  await c.env.DB.prepare(
    'UPDATE users SET expo_push_token = ?, updated_at = ? WHERE wallet_address = ?'
  )
    .bind(expoPushToken, now, walletAddress)
    .run();

  return c.json({ ok: true });
});

/**
 * Deletes everything stored about the signed-in wallet.
 *
 * Refused while a round is open or a payout is in flight: deleting then would lose the stake or
 * the record a payout is reconciled against. The whole deletion is one D1 batch (a transaction),
 * and every statement re-checks that condition, so a bet registered between the check and the
 * batch cannot be swept away with the account.
 *
 * Also refused while the wallet holds unspent tickets or a cash-out is unconfirmed: the player
 * is told to cash out first, so no balance is deleted with the account.
 *
 * The wager and ticket-purchase signatures are kept, alone, in `spent_wager_sigs`: without them
 * a settled wager could be registered again after the deletion and paid a second time, or a
 * purchase credited again.
 */
authRoutes.delete('/account', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;
  const db = c.env.DB;
  const open = `EXISTS (
    SELECT 1 FROM blitz_bets
    WHERE wallet_address = ? AND (status = 'ACTIVE' OR payout_state = 'SENT')
  )`;
  // Unspent tickets, or a cash-out not yet confirmed: money the player is still owed
  const owed = `(
    EXISTS (SELECT 1 FROM users WHERE wallet_address = ? AND blitz_tickets > 0)
    OR EXISTS (SELECT 1 FROM ticket_refunds WHERE wallet_address = ? AND payout_state = 'SENT')
  )`;
  const blocked = `(${open} OR ${owed})`;
  const w3 = [walletAddress, walletAddress, walletAddress];
  // True once this batch has removed the bets (or there never were any) and nothing is owed
  const cleared = `(NOT EXISTS (SELECT 1 FROM blitz_bets WHERE wallet_address = ?) AND NOT ${owed})`;

  await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO spent_wager_sigs (bet_tx_sig, spent_at)
         SELECT bet_tx_sig, ? FROM blitz_bets WHERE wallet_address = ? AND NOT ${blocked}`
      )
      .bind(Date.now(), walletAddress, ...w3),
    db
      .prepare(`DELETE FROM blitz_bets WHERE wallet_address = ? AND NOT ${blocked}`)
      .bind(walletAddress, ...w3),
    // Purchase signatures are kept like wager signatures, so the transaction cannot buy again
    db
      .prepare(
        `INSERT OR IGNORE INTO spent_wager_sigs (bet_tx_sig, spent_at)
         SELECT tx_sig, ? FROM ticket_purchases WHERE wallet_address = ? AND ${cleared}`
      )
      .bind(Date.now(), walletAddress, ...w3),
    db
      .prepare(`DELETE FROM ticket_purchases WHERE wallet_address = ? AND ${cleared}`)
      .bind(walletAddress, ...w3),
    db
      .prepare(`DELETE FROM ticket_refunds WHERE wallet_address = ? AND ${cleared}`)
      .bind(walletAddress, ...w3),
    db
      .prepare(`DELETE FROM arcade_rounds WHERE wallet_address = ? AND ${cleared}`)
      .bind(walletAddress, ...w3),
    db
      .prepare(`DELETE FROM sgt_claims WHERE wallet_address = ? AND ${cleared}`)
      .bind(walletAddress, ...w3),
    db
      .prepare(`DELETE FROM users WHERE wallet_address = ? AND ${cleared}`)
      .bind(walletAddress, ...w3),
  ]);

  const [ticketsHeld, refundPending, betsLeft] = await Promise.all([
    db
      .prepare('SELECT 1 AS present FROM users WHERE wallet_address = ? AND blitz_tickets > 0')
      .bind(walletAddress)
      .first('present'),
    db
      .prepare(
        `SELECT 1 AS present FROM ticket_refunds
         WHERE wallet_address = ? AND payout_state = 'SENT' LIMIT 1`
      )
      .bind(walletAddress)
      .first('present'),
    db
      .prepare('SELECT 1 AS present FROM blitz_bets WHERE wallet_address = ? LIMIT 1')
      .bind(walletAddress)
      .first('present'),
  ]);
  if (ticketsHeld) {
    return c.json(
      { error: 'Cash out your Blitz tickets before deleting your data', code: 'tickets_held' },
      409
    );
  }
  if (refundPending) {
    return c.json(
      { error: 'Your ticket cash-out is still being paid', code: 'refund_pending' },
      409
    );
  }
  if (betsLeft) {
    return c.json({ error: 'A round is still being settled' }, 409);
  }

  await Promise.all([
    c.env.CACHE.delete('leaderboard:top50'),
    c.env.CACHE.delete(`skr:${walletAddress}`),
  ]);
  return c.json({ deleted: true });
});

authRoutes.post('/debug-sgt', requireAuth, async (c) => {
  if (c.env.ENVIRONMENT !== 'development') {
    return c.json({ error: 'Debug SGT override is disabled in production' }, 403);
  }

  const walletAddress = c.get('walletAddress')!;
  let body: { enabled?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  if (typeof body?.enabled !== 'boolean') {
    return c.json({ error: 'enabled boolean is required' }, 400);
  }

  const hasSgtBool = body.enabled
    ? true
    : ((await resolveSeekerPerk(c.env, walletAddress, false)) ?? false);
  const hasSgtInt: 0 | 1 = hasSgtBool ? 1 : 0;
  const now = Date.now();

  await c.env.DB.prepare(
    'UPDATE users SET has_seeker_sgt = ?, updated_at = ? WHERE wallet_address = ?'
  )
    .bind(hasSgtInt, now, walletAddress)
    .run();

  await c.env.CACHE.delete('leaderboard:top50');

  const row = await c.env.DB.prepare('SELECT * FROM users WHERE wallet_address = ?')
    .bind(walletAddress)
    .first<UserRow>();

  if (!row) {
    return c.json({ error: 'User not found' }, 404);
  }

  return c.json({ user: toUserProfile(row) });
});

authRoutes.post('/profile', requireAuth, async (c) => {
  const walletAddress = c.get('walletAddress')!;
  let body: { captain_name?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const parsed = sanitizeCaptainName(body?.captain_name);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }

  const now = Date.now();
  await c.env.DB.prepare(
    'UPDATE users SET captain_name = ?, updated_at = ? WHERE wallet_address = ?'
  )
    .bind(parsed.value, now, walletAddress)
    .run();

  await c.env.CACHE.delete('leaderboard:top50');

  const row = await c.env.DB.prepare('SELECT * FROM users WHERE wallet_address = ?')
    .bind(walletAddress)
    .first<UserRow>();

  if (!row) {
    return c.json({ error: 'User not found' }, 404);
  }

  return c.json({ user: toUserProfile(row) });
});
