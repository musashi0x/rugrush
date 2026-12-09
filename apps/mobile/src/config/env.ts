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
  vaultPublicKey:
    process.env.EXPO_PUBLIC_VAULT_PUBLIC_KEY || '11111111111111111111111111111111',
};

export const SOLANA_CONSTANTS = {
  SPL_MEMO_PROGRAM_ID: 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
  BLITZ_WAGER_LAMPORTS: 50_000_000,
  BLITZ_WIN_PAYOUT_LAMPORTS: 95_000_000,
  BLITZ_TIE_REFUND_LAMPORTS: 50_000_000,
  AIRDROP_LAMPORTS: 1_000_000_000,
  MWA_CHAIN: 'solana:devnet' as const,
} as const;

export const APP_IDENTITY = {
  name: 'RugRush',
  uri: 'https://rugrush.app',
  icon: 'favicon.ico',
} as const;
