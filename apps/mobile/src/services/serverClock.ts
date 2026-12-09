/**
 * Tracks the difference between the device clock and the RugRush server clock.
 *
 * Round deadlines (`expires_at`, `deadline_at`) are server timestamps. A phone whose clock is a
 * few seconds off would otherwise show a 60s round as "67s" or settle too early, so every
 * countdown compares deadlines against `serverNow()` instead of `Date.now()`.
 */
let offsetMs = 0;
let bestRoundTripMs = Number.POSITIVE_INFINITY;

/**
 * Records one server timestamp. The sample taken with the shortest round trip wins, because the
 * uncertainty of the estimate is half the round trip.
 */
export function syncServerClock(
  serverTimeMs: number,
  requestStartedAtMs: number,
  responseReceivedAtMs: number,
): void {
  if (!Number.isFinite(serverTimeMs) || serverTimeMs <= 0) return;
  const roundTrip = Math.max(0, responseReceivedAtMs - requestStartedAtMs);
  // Accept a slightly worse sample too, so a clock that is adjusted mid-session is picked up.
  if (roundTrip > bestRoundTripMs * 2 + 250) return;
  bestRoundTripMs = Math.min(bestRoundTripMs, roundTrip);
  offsetMs = serverTimeMs - (requestStartedAtMs + roundTrip / 2);
}

export function getServerClockOffsetMs(): number {
  return offsetMs;
}

export function serverNow(): number {
  return Date.now() + offsetMs;
}

/** Milliseconds left until a server-side deadline (never negative). */
export function msUntilServerTime(deadlineMs: number): number {
  return Math.max(0, deadlineMs - serverNow());
}

/** Test helper. */
export function resetServerClock(): void {
  offsetMs = 0;
  bestRoundTripMs = Number.POSITIVE_INFINITY;
}
