export type Direction = 'PUMP' | 'DUMP';
export type BlitzStatus = 'ACTIVE' | 'WON' | 'LOST' | 'TIE';

export interface UserProfile {
  wallet_address: string;
  has_seeker_sgt: 0 | 1;
  current_streak: number;
  best_streak: number;
  total_points: number;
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

export interface LeaderboardEntry {
  rank: number;
  wallet_address: string;
  has_seeker_sgt: 0 | 1;
  total_points: number;
  current_streak: number;
  best_streak: number;
  wins: number;
  losses: number;
}

export interface AuthNonceRequest {
  wallet_address: string;
}

export interface AuthNonceResponse {
  nonce: string;
  issued_at: number;
  statement: string;
}

export interface AuthVerifyRequest {
  wallet_address: string;
  signature: string;
  nonce: string;
  debug_sgt?: boolean;
}

export interface AuthVerifyResponse {
  token: string;
  user: UserProfile;
}

export interface PushTokenRequest {
  expo_push_token: string;
}

export interface PushTokenResponse {
  ok: true;
}

export interface DebugSgtRequest {
  enabled: boolean;
}

export interface DebugSgtResponse {
  user: UserProfile;
}

export interface BlitzFeedResponse {
  updated_at: number;
  tokens: BlitzToken[];
}

export interface BlitzPriceResponse {
  token_address: string;
  price_usd: number;
  updated_at: number;
}

export interface BlitzBetRequest {
  token_address: string;
  token_symbol: string;
  direction: Direction;
  bet_tx_sig: string;
  debug_sgt?: boolean;
}

export interface BlitzBetResponse {
  bet_id: string;
  entry_price: number;
  expires_at: number;
  seeker_multiplier: 1 | 2;
}

export interface BlitzSettleRequest {
  debug_sgt?: boolean;
}

export interface BlitzSettleResponse {
  bet_id: string;
  status: 'WON' | 'LOST' | 'TIE';
  entry_price: number;
  exit_price: number;
  payout_tx_sig: string | null;
  points_awarded: number;
  current_streak: number;
}

export type ArcadeCandle = [number, number, number, number, number, number];

export interface ArcadeRoundResponse {
  round_id: string;
  timeframe: '1m' | '15m';
  candles: ArcadeCandle[];
}

export interface ArcadeGuessRequest {
  round_id: string;
  direction: Direction;
  debug_sgt?: boolean;
}

export interface ArcadeGuessResponse {
  is_correct: boolean;
  entry_close_price: number;
  next_close_price: number;
  pct_change: number;
  revealed_token: {
    symbol: string;
    name: string;
    address: string;
  };
  points_awarded: number;
  current_streak: number;
  credited: boolean;
}

export interface LeaderboardResponse {
  updated_at: number;
  entries: LeaderboardEntry[];
  caller_rank: LeaderboardEntry | null;
}

export interface LeaderboardSubmitRequest {
  round_ids: string[];
  signature: string;
  message: string;
  debug_sgt?: boolean;
}

export interface LeaderboardSubmitResponse {
  points_credited: number;
  rounds_credited: number;
  total_points: number;
  best_streak: number;
  rank: number;
}
