export interface Bindings {
  DB: D1Database;
  CACHE: KVNamespace;
  COINGECKO_API_KEY: string;
  VAULT_PRIVATE_KEY: string;
  VAULT_PUBLIC_KEY: string;
  SOLANA_RPC_URL: string;
  JWT_SECRET: string;
  /** Domain shown in the wallet's Sign-In With Solana prompt. Defaults to rugrush.app. */
  SIWS_DOMAIN?: string;
  ENVIRONMENT: 'development' | 'production';
  SGT_MINT_ADDRESSES?: string;
  /** Shown on the public pages: an https:// or mailto: link, or plain text. */
  SUPPORT_CONTACT?: string;
  /** RPC used only for the Seeker token ownership check (tokens live on mainnet). */
  SGT_RPC_URL?: string;
  /** Durable Object that settles each Blitz bet at its expiry time. Optional: cron is the fallback. */
  SETTLER?: DurableObjectNamespace;
}

export interface AuthVariables {
  walletAddress?: string;
  hasSeekerSgt?: boolean;
}

export interface AppEnv {
  Bindings: Bindings;
  Variables: AuthVariables;
}

export type Direction = 'PUMP' | 'DUMP';
export type BlitzStatus = 'ACTIVE' | 'WON' | 'LOST' | 'TIE';
export type BlitzDurationSeconds = 3 | 5 | 15 | 30 | 60;
export type PayoutState = 'SENT' | 'CONFIRMED';
export type ArcadeTimeframe = '1m' | '15m';
export type ArcadeOverdriveTier =
  | 'NORMAL'
  | 'WARM'
  | 'HEATING_UP'
  | 'FEVER'
  | 'OVERDRIVE'
  | 'RUG_GOD';

export interface JwtClaims {
  sub: string;
  sgt: boolean;
  iat: number;
  exp: number;
}

export interface UserProfile {
  wallet_address: string;
  captain_name: string | null;
  has_seeker_sgt: 0 | 1;
  current_streak: number;
  best_streak: number;
  total_points: number;
  /** Primary .skr name of the wallet, or null. Display only: it does not prove identity. */
  skr_name: string | null;
}

export interface TokenSecurityInfo {
  top_10_holders_pct: number;
  mint_authority_revoked: boolean;
  freeze_authority_revoked: boolean;
}

export interface BlitzToken {
  token_address: string;
  pool_address: string;
  symbol: string;
  name: string;
  image_url: string | null;
  price_usd: number;
  price_change_5m: number;
  liquidity_usd: number;
  buys_5m: number;
  sells_5m: number;
  top_10_holders_pct: number;
  mint_authority_revoked: boolean;
  freeze_authority_revoked: boolean;
}

export interface TrendingPoolsPayload {
  updated_at: number;
  tokens: BlitzToken[];
}

export interface PricePayload {
  token_address: string;
  price_usd: number;
  updated_at: number;
}

export type CandleTuple = [number, number, number, number, number, number];

export interface OhlcvPayload {
  timeframe: ArcadeTimeframe;
  token_address: string;
  token_symbol: string;
  token_name: string;
  candles: CandleTuple[];
}

export interface LeaderboardEntry {
  rank: number;
  wallet_address: string;
  captain_name: string | null;
  has_seeker_sgt: 0 | 1;
  total_points: number;
  current_streak: number;
  best_streak: number;
  wins: number;
  losses: number;
  skr_name: string | null;
}

export interface UserRow {
  wallet_address: string;
  captain_name?: string | null;
  has_seeker_sgt: number;
  current_streak: number;
  best_streak: number;
  total_points: number;
  wins: number;
  losses: number;
  /** Shared by Blitz calls and Arcade runs. */
  blitz_tickets?: number;
  expo_push_token: string | null;
  skr_name?: string | null;
  created_at: number;
  updated_at: number;
}

export interface BlitzBetRow {
  id: string;
  wallet_address: string;
  token_address: string;
  token_symbol: string;
  direction: Direction;
  amount_lamports: number;
  entry_price: number;
  exit_price: number | null;
  bet_tx_sig: string;
  payout_tx_sig: string | null;
  status: BlitzStatus;
  points_awarded: number;
  created_at: number;
  expires_at: number;
  duration_seconds?: number;
  rug_hunter_bonus?: number;
  payout_state: PayoutState | null;
  payout_lamports: number | null;
  payout_raw_tx: string | null;
  payout_last_valid_block_height: number | null;
  settled_at: number | null;
}

export interface TicketRefundRow {
  id: string;
  wallet_address: string;
  tickets: number;
  lamports: number;
  created_at: number;
  payout_tx_sig: string | null;
  payout_state: PayoutState | null;
  payout_raw_tx: string | null;
  payout_last_valid_block_height: number | null;
}

export interface ArcadeRoundRow {
  id: string;
  wallet_address: string | null;
  token_address: string;
  token_symbol: string;
  token_name: string;
  entry_close_price: number;
  next_close_price: number;
  user_guess: Direction | null;
  is_correct: number | null;
  credited: number;
  created_at: number;
  resolved_at: number | null;
  session_id: string | null;
  deadline_at: number | null;
  guess_seconds?: number | null;
  started_at?: number | null;
  streak_multiplier?: number | null;
  speed_bonus?: number | null;
  points_awarded?: number | null;
  /** Chart proof: all four are null for a simulated chart or a round older than migration 0007. */
  pool_address?: string | null;
  timeframe?: string | null;
  next_candle_at?: number | null;
  window_start_at?: number | null;
  /** 1 for a chart dealt to a signed-in wallet: scored, and losing it costs a ticket. */
  ticketed?: number | null;
}
