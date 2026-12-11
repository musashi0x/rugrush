/** A captain's wins and losses, ready to print the way a trader's ledger prints profit and loss. */
export interface CaptainRecord {
  wins: number;
  losses: number;
  played: number;
  /** '61.9%', or null before the first round. */
  rateLabel: string | null;
  /** 'up' with more wins than losses, 'down' with fewer, 'even' at half, 'none' with no rounds. */
  trend: 'up' | 'down' | 'even' | 'none';
  /** Wins as a share of rounds played, 0 to 1: how far the green runs along the bar. */
  winShare: number;
}

function count(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function captainRecord(
  winsRaw: number | null | undefined,
  lossesRaw: number | null | undefined,
): CaptainRecord {
  const wins = count(winsRaw);
  const losses = count(lossesRaw);
  const played = wins + losses;
  if (played === 0) {
    return { wins, losses, played, rateLabel: null, trend: 'none', winShare: 0 };
  }
  const trend = wins > losses ? 'up' : wins < losses ? 'down' : 'even';
  let tenths = Math.round((wins / played) * 1000);
  // A hair off half must not print as 50% beside an arrow
  if (tenths === 500 && trend === 'up') tenths = 501;
  if (tenths === 500 && trend === 'down') tenths = 499;
  const rateLabel = tenths % 10 === 0 ? `${tenths / 10}%` : `${(tenths / 10).toFixed(1)}%`;
  return { wins, losses, played, rateLabel, trend, winShare: wins / played };
}
