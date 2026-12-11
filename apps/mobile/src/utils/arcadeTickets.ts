/**
 * Arcade tickets on the device. A signed-in player's run rides on one ticket (the same tickets
 * Blitz spends): it stays theirs while their calls are right and is lost with the run. A guest
 * plays demo runs, which cost nothing and never score.
 */

export interface ArcadeGate {
  /** `buy` opens the ticket counter in place of a run. */
  action: 'start' | 'buy';
  label: string;
}

/**
 * The one button under the how-to-play loop. A signed-in player always sees PLAY: without a
 * ticket it opens the ticket counter, and while the balance is unknown (still loading, or the
 * request failed) it starts the run anyway, because the server deals no chart to a wallet
 * without a ticket. A guest plays the demo run: free, never scored.
 */
export function arcadeGate(isConnected: boolean, tickets: number | null): ArcadeGate {
  if (!isConnected) return { action: 'start', label: 'PLAY DEMO' };
  return { action: tickets !== null && tickets < 1 ? 'buy' : 'start', label: 'PLAY' };
}

/** After a run ends: another scored run needs a ticket, practice never does. */
export function nextRunAction(isConnected: boolean, tickets: number | null): 'play' | 'buy' {
  return isConnected && tickets !== null && tickets < 1 ? 'buy' : 'play';
}

/** The header counter, capped so a very large stack cannot push the header off a narrow screen. */
export function ticketBadge(tickets: number | null): string {
  return `🎟 ${tickets === null ? '—' : tickets > 999 ? '999+' : tickets}`;
}

/** The server deals no chart, and takes no call, from a wallet without a ticket. */
export function isNoTicketsError(err: unknown): boolean {
  return (
    typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'no_tickets'
  );
}

/** A prefetched chart expired before its clock started: never a burnt fuse or a lost ticket. */
export function isPrefetchExpiredError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const candidate = err as { code?: unknown; status?: unknown; message?: unknown };
  if (candidate.code === 'prefetch_expired') return true;
  return (
    candidate.status === 410 &&
    typeof candidate.message === 'string' &&
    candidate.message.toLowerCase().includes('prefetched')
  );
}

/** Prefetched charts live 120s on the server; skip promoting one once it is near expiry. */
export const ARCADE_PREFETCH_MAX_AGE_MS = 90_000;

export function isPrefetchFresh(
  round: { server_time?: number } | null | undefined,
  nowMs: number,
  maxAgeMs = ARCADE_PREFETCH_MAX_AGE_MS,
): boolean {
  if (!round || !Number.isFinite(round.server_time) || (round.server_time ?? 0) <= 0) {
    return true;
  }
  return nowMs - (round.server_time as number) < maxAgeMs;
}
