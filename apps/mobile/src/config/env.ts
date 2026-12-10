export interface MobilePublicConfig {
  apiUrl: string;
  solanaRpcUrl: string;
  vaultPublicKey: string;
}

const rawApiUrl = process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:8787';
const isWebBrowser =
  typeof window !== 'undefined' && typeof document !== 'undefined';

export const ENV: MobilePublicConfig = {
  apiUrl: isWebBrowser
    ? rawApiUrl.replace('://10.0.2.2', '://localhost')
    : rawApiUrl,
  solanaRpcUrl: process.env.EXPO_PUBLIC_SOLANA_RPC_URL || 'https://api.devnet.solana.com',
  // No default on purpose: a placeholder address here would silently receive real wagers.
  vaultPublicKey: (process.env.EXPO_PUBLIC_VAULT_PUBLIC_KEY ?? '').trim(),
};

/** False when the build was made without EXPO_PUBLIC_VAULT_PUBLIC_KEY; wagers are refused. */
export function isVaultConfigured(): boolean {
  return ENV.vaultPublicKey.length >= 32 && !/^1+$/.test(ENV.vaultPublicKey);
}

export const SOLANA_CONSTANTS = {
  SPL_MEMO_PROGRAM_ID: 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
  BLITZ_WAGER_LAMPORTS: 50_000_000,
  BLITZ_WIN_PAYOUT_LAMPORTS: 95_000_000,
  BLITZ_TIE_REFUND_LAMPORTS: 50_000_000,
  /** Wager plus a margin for the transaction fee. */
  BLITZ_MIN_BALANCE_LAMPORTS: 50_010_000,
  /** Blitz tickets: bought with one signed transfer, spent one per bet with no wallet prompt. */
  BLITZ_TICKET_LAMPORTS: 2_500_000,
  BLITZ_TICKET_WIN_PAYOUT_LAMPORTS: 4_750_000,
  BLITZ_MAX_TICKETS_PER_PURCHASE: 1000,
  /** Kept back for the purchase transaction's network fee. */
  BLITZ_PURCHASE_FEE_BUFFER_LAMPORTS: 10_000,
  MWA_CHAIN: 'solana:devnet' as const,
} as const;

export const APP_IDENTITY = {
  name: 'RugRush',
  uri: 'https://rugrush.app',
  icon: 'favicon.ico',
} as const;
