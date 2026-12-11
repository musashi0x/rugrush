/**
 * Scored Arcade runs and the ticket they ride on. A chart dealt to a signed-in wallet is
 * `ticketed`; its clock starts when the app shows it. Losing it (a wrong call, a burnt fuse, or
 * leaving it unanswered) takes one ticket and the streak. The debit always shares a D1 batch (one
 * transaction) with the statement that closes the round, and only fires while that round is
 * still open, so a lost round takes exactly one ticket however many requests race for it.
 */

/** A scored chart whose clock was started and which nobody has closed yet. */
export const ARCADE_ON_THE_CLOCK_SQL = `ticketed = 1 AND resolved_at IS NULL AND started_at IS NOT NULL`;
const ON_THE_CLOCK = ARCADE_ON_THE_CLOCK_SQL;

/**
 * Takes the run's ticket and streak, only if the round is still on the clock. Put it FIRST in a
 * batch whose next statement closes that round.
 */
export function chargeIfRoundOpen(
  db: D1Database,
  p: { walletAddress: string; roundId: string; now: number; countLoss?: boolean }
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE users
       SET blitz_tickets = MAX(blitz_tickets - 1, 0),
           current_streak = 0,
           losses = losses + ?,
           updated_at = ?
       WHERE wallet_address = ?
         AND EXISTS (SELECT 1 FROM arcade_rounds WHERE id = ? AND ${ON_THE_CLOCK})`
    )
    .bind(p.countLoss ? 1 : 0, p.now, p.walletAddress, p.roundId);
}

/**
 * Closes the wallet's scored charts whose clock ran out with no answer (the app was closed, or
 * the timeout never reached us). Leaving a chart is losing it: otherwise every hard chart could
 * be walked away from. However many were left, they are one lost run and cost one ticket.
 */
export async function settleAbandonedRuns(
  db: D1Database,
  walletAddress: string,
  now: number
): Promise<void> {
  const ranOut = `wallet_address = ? AND ${ON_THE_CLOCK} AND deadline_at IS NOT NULL AND deadline_at < ?`;
  await db.batch([
    db
      .prepare(
        `UPDATE users
         SET blitz_tickets = MAX(blitz_tickets - 1, 0), current_streak = 0, updated_at = ?
         WHERE wallet_address = ? AND EXISTS (SELECT 1 FROM arcade_rounds WHERE ${ranOut})`
      )
      .bind(now, walletAddress, walletAddress, now),
    db
      .prepare(`UPDATE arcade_rounds SET resolved_at = ?, is_correct = 0 WHERE ${ranOut}`)
      .bind(now, walletAddress, now),
  ]);
}

/**
 * Starts the clock of a scored chart. Only for a wallet that still holds a ticket, and only one
 * chart at a time: with several on the clock, one ticket would be riding on all of them.
 */
export async function startScoredChart(
  db: D1Database,
  p: { roundId: string; walletAddress: string; now: number; deadlineAt: number }
): Promise<boolean> {
  const started = await db
    .prepare(
      `UPDATE arcade_rounds
       SET started_at = ?, deadline_at = ?
       WHERE id = ? AND started_at IS NULL AND resolved_at IS NULL
         AND (SELECT blitz_tickets FROM users WHERE wallet_address = ?) >= 1
         AND NOT EXISTS (
           SELECT 1 FROM arcade_rounds AS live
           WHERE live.wallet_address = ? AND live.ticketed = 1
             AND live.resolved_at IS NULL AND live.started_at IS NOT NULL
         )`
    )
    .bind(p.now, p.deadlineAt, p.roundId, p.walletAddress, p.walletAddress)
    .run();
  return Number(started.meta?.changes ?? 0) === 1;
}

/** True while one of the wallet's scored charts is on the clock. Settle the abandoned ones first. */
export async function hasChartOnTheClock(db: D1Database, walletAddress: string): Promise<boolean> {
  return Boolean(
    await db
      .prepare(`SELECT 1 FROM arcade_rounds WHERE wallet_address = ? AND ${ON_THE_CLOCK} LIMIT 1`)
      .bind(walletAddress)
      .first()
  );
}
