import type { BlitzVaultResponse } from '../types/api';

/** A wager was stopped before the wallet opened, so no SOL left the player's wallet. */
export class VaultUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultUnavailableError';
  }
}

/**
 * Asks the server, before the player signs, whether it can pay out from the vault this build
 * sends wagers to. A wager sent to a vault the server cannot sign for would never be paid.
 */
export async function assertVaultReady(
  fetchStatus: () => Promise<BlitzVaultResponse>,
  expectedVault: string,
  options?: {
    /** For a ticket purchase: the price this build pays per ticket, which the server must share. */
    ticketLamports?: number;
  },
): Promise<void> {
  let status: BlitzVaultResponse;
  try {
    status = await fetchStatus();
  } catch {
    throw new VaultUnavailableError(
      'Could not check the prize vault with the RugRush server. Nothing was sent — try again.',
    );
  }

  if (status.vault_public_key !== expectedVault) {
    throw new VaultUnavailableError(
      'This app sends wagers to a different prize vault than the server pays from, so wagers are off. Nothing was sent. Install the latest build.',
    );
  }
  if (!status.payouts_ready) {
    throw new VaultUnavailableError(
      'Prize payouts are paused while the vault is being fixed. Nothing was sent.',
    );
  }
  if (options?.ticketLamports !== undefined && status.ticket_lamports !== options.ticketLamports) {
    throw new VaultUnavailableError(
      'The RugRush server is not ready for tickets yet. Nothing was sent — try again later.',
    );
  }
}
