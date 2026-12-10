import { pirateTheme } from '../theme/pirateTheme';

export type PirateRankId = 'cabin_boy' | 'rookie' | 'supernova' | 'warlord' | 'yonko';

export interface PirateRankInfo {
  id: PirateRankId;
  title: string;
  accentColor: string;
  minPoints: number;
  nextTitle: string | null;
  nextPoints: number | null;
}

const RANK_TIERS: readonly Omit<PirateRankInfo, 'nextTitle' | 'nextPoints'>[] = [
  { id: 'cabin_boy', title: 'Cabin Boy', accentColor: pirateTheme.colors.slate, minPoints: 0 },
  { id: 'rookie', title: 'Rookie', accentColor: pirateTheme.colors.logPoseCyan, minPoints: 150 },
  {
    id: 'supernova',
    title: 'Supernova',
    accentColor: pirateTheme.colors.seaDevilEmerald,
    minPoints: 500,
  },
  { id: 'warlord', title: 'Warlord', accentColor: pirateTheme.colors.seekerHakiViolet, minPoints: 1500 },
  { id: 'yonko', title: 'Yonko', accentColor: pirateTheme.colors.treasureGold, minPoints: 4000 },
];

/** Maps cumulative bounty points to a One Piece-inspired Grand Line pirate rank tier. */
export function getPirateRank(totalPoints: number): PirateRankInfo {
  const safePts = Number.isFinite(totalPoints) && totalPoints > 0 ? totalPoints : 0;
  let currentIdx = 0;
  for (let i = RANK_TIERS.length - 1; i >= 0; i -= 1) {
    if (safePts >= RANK_TIERS[i].minPoints) {
      currentIdx = i;
      break;
    }
  }
  const current = RANK_TIERS[currentIdx];
  const next = RANK_TIERS[currentIdx + 1] ?? null;
  return {
    ...current,
    nextTitle: next ? next.title : null,
    nextPoints: next ? next.minPoints : null,
  };
}

const EPITHETS = [
  'Redbeard',
  'Stormborn',
  'Ironclad',
  'Goldtooth',
  'Kraken',
  'Dreadhook',
  'Salty',
  'Blacktide',
  'Sunhat',
  'Ghostship',
  'Wildwave',
  'Silverfin',
  'Cannon',
  'Rogue',
  'Vortex',
  'Crimson',
] as const;

const CREW_NAMES = [
  'Vane',
  'Kidd',
  'Morgan',
  'Drake',
  'Flint',
  'Teach',
  'Bonny',
  'Vivi',
  'Kuma',
  'Marco',
  'Sabo',
  'Ace',
  'Law',
  'Zoro',
  'Nami',
  'Jinbe',
] as const;

function hashWallet(wallet: string): number {
  let hash = 2166136261;
  for (let i = 0; i < wallet.length; i += 1) {
    hash ^= wallet.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Deterministic pirate moniker derived from a Solana wallet address so Devnet/Fake Wallets have personality. */
export function derivePirateAlias(walletAddress: string): string {
  const clean = walletAddress.trim();
  if (!clean) return 'Unknown Pirate';
  const h = hashWallet(clean);
  const epithet = EPITHETS[h % EPITHETS.length];
  const crew = CREW_NAMES[(h >>> 4) % CREW_NAMES.length];
  return `${epithet} ${crew}`;
}

export interface CaptainIdentity {
  displayName: string;
  isCustom: boolean;
  isDomain: boolean;
}

/**
 * 3-layer pirate identity:
 * 1. Custom captain name (or `.sol` / `.skr` domain if set as captain_name)
 * 2. The wallet's own `.skr` name, as the server resolved it at sign-in
 * 3. Deterministic pirate alias derived from the wallet address
 */
export function resolveCaptainIdentity(
  walletAddress: string,
  captainName?: string | null,
  skrName?: string | null,
): CaptainIdentity {
  const trimmed = typeof captainName === 'string' ? captainName.trim() : '';
  if (trimmed.length > 0) {
    return {
      displayName: trimmed,
      isCustom: true,
      isDomain: /\.(sol|skr)$/i.test(trimmed),
    };
  }
  const domain = typeof skrName === 'string' ? skrName.trim() : '';
  if (domain.length > 0) {
    return { displayName: domain, isCustom: false, isDomain: true };
  }
  return {
    displayName: derivePirateAlias(walletAddress),
    isCustom: false,
    isDomain: false,
  };
}
