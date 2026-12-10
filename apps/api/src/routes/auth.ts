import { Hono } from 'hono';
import { requireAuth, signAuthJwt } from '../middleware/auth';
import { EXPO_PUSH_TOKEN_REGEX } from '../services/notifications';
import {
  checkSeekerSgtOwnership,
  isValidSolanaAddress,
  verifyEd25519Signature,
} from '../services/solana';
import type { AppEnv, Bindings, UserProfile, UserRow } from '../types';

const SIGN_IN_STATEMENT =
  'Sign in to RugRush Arcade. This request will not trigger a blockchain transaction or cost any gas fees.';
const NONCE_TTL_SECONDS = 300;
const inflightNonces = new Set<string>();
const UNBOUND_NONCE_SCOPE = 'any';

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
  };
}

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

  await c.env.CACHE.put(
    `nonce:${walletAddress}:${nonce}`,
    JSON.stringify({ issued_at: issuedAt, statement: SIGN_IN_STATEMENT }),
    { expirationTtl: NONCE_TTL_SECONDS }
  );

  return c.json({
    nonce,
    issued_at: issuedAt,
    statement: SIGN_IN_STATEMENT,
  });
});

authRoutes.post('/verify', async (c) => {
  let body: {
    wallet_address?: unknown;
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
  const signature = typeof body?.signature === 'string' ? body.signature.trim() : '';
  const nonce = typeof body?.nonce === 'string' ? body.nonce.trim() : '';
  const debugSgt = typeof body?.debug_sgt === 'boolean' ? body.debug_sgt : undefined;

  if (!isValidSolanaAddress(walletAddress) || !signature || !nonce) {
    return c.json(
      { error: 'wallet_address, signature, and nonce are required' },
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
  try {
    const parsed = JSON.parse(rawNonce) as { issued_at?: number };
    issuedAt = Number(parsed.issued_at ?? 0);
  } catch {
    return c.json({ error: 'Invalid stored nonce' }, 401);
  }

  if (!issuedAt || Date.now() - issuedAt > NONCE_TTL_SECONDS * 1000) {
    return c.json({ error: 'Nonce expired' }, 401);
  }

  const expectedMessage = `Sign in to RugRush Arcade: ${nonce}`;
  const isValidSig = verifyEd25519Signature(walletAddress, expectedMessage, signature);
  if (!isValidSig) {
    return c.json({ error: 'Invalid Ed25519 signature' }, 401);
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

  const hasSgtBool = await checkSeekerSgtOwnership(c.env, walletAddress, debugSgt);
  const hasSgtInt = hasSgtBool ? 1 : 0;
  const now = Date.now();

  await c.env.DB.prepare(
    `INSERT INTO users (
       wallet_address, has_seeker_sgt, current_streak, best_streak, total_points, wins, losses, created_at, updated_at
     ) VALUES (?, ?, 0, 0, 0, 0, 0, ?, ?)
     ON CONFLICT(wallet_address) DO UPDATE SET
       has_seeker_sgt = excluded.has_seeker_sgt,
       updated_at = excluded.updated_at`
  )
    .bind(walletAddress, hasSgtInt, now, now)
    .run();

  const row = await c.env.DB.prepare('SELECT * FROM users WHERE wallet_address = ?')
    .bind(walletAddress)
    .first<UserRow>();

  const user: UserProfile = row
    ? toUserProfile(row)
    : {
        wallet_address: walletAddress,
        captain_name: null,
        has_seeker_sgt: hasSgtInt,
        current_streak: 0,
        best_streak: 0,
        total_points: 0,
      };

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
    : await checkSeekerSgtOwnership(c.env, walletAddress, false);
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
