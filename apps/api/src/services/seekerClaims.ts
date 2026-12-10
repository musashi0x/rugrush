import type { Bindings } from '../types';
import { getSeekerPerk } from './solana';

/**
 * Decides whether a wallet gets the Seeker perk (double points, free X-ray).
 *
 * A Seeker Genesis Token can be moved between wallets, so holding one is not enough: each SGT
 * mint is claimed by the first wallet that signs in with it, and only that wallet gets the
 * perk from it. SKR and the development override are not tied to a mint and claim nothing.
 *
 * Returns null when the chain could not be read: the caller keeps whatever it has stored.
 */
export async function resolveSeekerPerk(
  env: Bindings,
  walletAddress: string,
  debugSgt?: boolean
): Promise<boolean | null> {
  const perk = await getSeekerPerk(env, walletAddress, debugSgt);
  if (!perk.checked) return null;
  if (!perk.granted) return false;
  if (perk.source !== 'sgt') return true;

  const now = Date.now();
  for (const mint of perk.sgtMints) {
    // First come, first served. The primary key makes a concurrent second claim a no-op.
    await env.DB.prepare(
      'INSERT INTO sgt_claims (mint, wallet_address, claimed_at) VALUES (?, ?, ?) ON CONFLICT(mint) DO NOTHING'
    )
      .bind(mint, walletAddress, now)
      .run();

    const owner = await env.DB.prepare('SELECT wallet_address FROM sgt_claims WHERE mint = ?')
      .bind(mint)
      .first<{ wallet_address: string }>();
    if (owner?.wallet_address === walletAddress) {
      return true;
    }
  }
  return false;
}
