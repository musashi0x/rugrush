/**
 * Formats a percentage move with enough decimals to never show a real move as "0.00%".
 * Memecoin candles routinely move by thousandths of a percent.
 */
export function formatMovePct(pct: number): string {
  if (!Number.isFinite(pct) || pct === 0) return '0.00%';
  const sign = pct > 0 ? '+' : '-';
  const abs = Math.abs(pct);
  if (abs >= 0.01) return `${sign}${abs.toFixed(2)}%`;
  if (abs >= 0.0001) return `${sign}${abs.toFixed(4)}%`;
  return `${sign}<0.0001%`;
}

/** Percentage change from `from` to `to`, unrounded. */
export function pctChange(from: number, to: number): number {
  if (!(from > 0) || !Number.isFinite(to)) return 0;
  return ((to - from) / from) * 100;
}

/** Lamports as SOL without trailing zeros: 4_750_000 -> "0.00475". */
export function formatSolAmount(lamports: number): string {
  const text = (lamports / 1_000_000_000).toFixed(9);
  return text.replace(/0+$/, '').replace(/\.$/, '');
}

export function formatSol(lamports: number, maxDecimals = 3): string {
  if (!Number.isFinite(lamports)) return '0';
  const sol = lamports / 1_000_000_000;
  const fixed = sol.toFixed(maxDecimals);
  // Trim trailing zeros but keep at least two decimals: 1.5 -> "1.50", 0.995 -> "0.995"
  const trimmed = fixed.replace(/0+$/, '');
  const [whole, frac = ''] = trimmed.split('.');
  return `${whole}.${frac.padEnd(2, '0')}`;
}

export function truncateMiddle(value: string, head = 6, tail = 6): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

/** A Solana address shortened for display, such as `So1111...1112`. */
export function truncateAddress(address: string, head = 6, tail = 4): string {
  if (address.length <= head + tail + 2) return address;
  return `${address.slice(0, head)}...${address.slice(-tail)}`;
}

/**
 * What to call a player on the board: their .skr name when they have one, otherwise their
 * short address. A name is not proof of identity, so screens show the address next to it.
 */
export function playerLabel(player: { wallet_address: string; skr_name?: string | null }): string {
  return player.skr_name || truncateAddress(player.wallet_address, 5, 4);
}

/** Formats integer bounty points with thousands separators (e.g. 12450 -> "12,450"). */
export function formatPoints(points: number): string {
  if (!Number.isFinite(points)) return '0';
  return Math.round(points).toLocaleString('en-US');
}

