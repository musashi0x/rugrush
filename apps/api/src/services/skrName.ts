import { getPrimarySkrDomain } from '@solana-mobile/skr-domain';
import { address, createSolanaRpc } from '@solana/kit';
import type { Bindings } from '../types';

const CACHE_TTL_SECONDS = 6 * 60 * 60;
/** Sign-in waits at most this long for the name; a slow RPC must not slow the player down. */
const LOOKUP_BUDGET_MS = 2_000;
const SKR_NAME_PATTERN = /^[a-z0-9-]{1,40}\.skr$/;

/**
 * A `.skr` name as the app may store and display it: lower case, one plain label. Anything
 * else (other TLDs, markup, sub-labels) is dropped, because the name is shown to other players.
 */
export function normalizeSkrName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.trim().toLowerCase();
  return SKR_NAME_PATTERN.test(name) ? name : null;
}

/**
 * The wallet's primary `.skr` name (its Seeker ID).
 *
 * Returns the name, `null` when the wallet has none, or `undefined` when it could not be
 * looked up (no mainnet RPC configured, RPC error, too slow): the caller then keeps the name
 * it already has. Only the primary name is read; listing every name a wallet holds needs
 * `getProgramAccounts`, which public RPCs refuse.
 */
export async function lookupSkrName(
  env: Bindings,
  walletAddress: string,
  opts: { timeoutMs?: number } = {}
): Promise<string | null | undefined> {
  // .skr names live on mainnet; the wager RPC is devnet and knows none of them
  if (!env.SGT_RPC_URL) return undefined;

  const cacheKey = `skr:${walletAddress}`;
  try {
    const cached = await env.CACHE.get(cacheKey);
    if (cached !== null) return cached === '' ? null : cached;
  } catch {
    // A cache miss only costs one RPC call
  }

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), opts.timeoutMs ?? LOOKUP_BUDGET_MS);
  let name: string | null;
  try {
    const rpc = createSolanaRpc(env.SGT_RPC_URL);
    const timedOut = new Promise<never>((_, reject) => {
      abort.signal.addEventListener('abort', () => reject(new Error('.skr lookup timed out')));
    });
    const raw = await Promise.race([
      getPrimarySkrDomain(rpc, address(walletAddress), { abortSignal: abort.signal }),
      timedOut,
    ]);
    name = normalizeSkrName(raw);
  } catch (err) {
    console.warn('[SKR] name lookup failed:', err instanceof Error ? err.message : err);
    return undefined;
  } finally {
    clearTimeout(timer);
  }

  try {
    await env.CACHE.put(cacheKey, name ?? '', { expirationTtl: CACHE_TTL_SECONDS });
  } catch {
    // Best effort
  }
  return name;
}
