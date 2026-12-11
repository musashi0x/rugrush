export type Direction = 'PUMP' | 'DUMP';
export type BlitzStatus = 'ACTIVE' | 'WON' | 'LOST' | 'TIE';
export type BlitzDurationSeconds = 3 | 5 | 15 | 30 | 60;
export type ArcadeOverdriveTier =
  | 'NORMAL'
  | 'WARM'
  | 'HEATING_UP'
  | 'FEVER'
  | 'OVERDRIVE'
  | 'RUG_GOD';

export interface UserProfile {
  wallet_address: string;
  captain_name?: string | null;
  has_seeker_sgt: 0 | 1;
  current_streak: number;
  best_streak: number;
  total_points: number;
  /** Primary .skr name of the wallet. Display only: it does not prove identity. */
  skr_name?: string | null;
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
  captain_name?: string | null;
  has_seeker_sgt: 0 | 1;
  total_points: number;
  current_streak: number;
  best_streak: number;
  wins: number;
  losses: number;
  skr_name?: string | null;
}

export interface AuthNonceRequest {
  /** Optional: the app asks for a nonce before the wallet (and so the address) is known. */
  wallet_address?: string;
}

/** Sign-In With Solana payload issued by the server; the wallet adds the account address. */
export interface SignInPayload {
  domain: string;
  statement: string;
  uri: string;
  version: string;
  chainId: string;
  nonce: string;
  issuedAt: string;
  expirationTime: string;
}

export interface AuthNonceResponse {
  nonce: string;
  issued_at: number;
  statement: string;
  sign_in_payload: SignInPayload;
}

export interface AuthVerifyRequest {
  wallet_address: string;
  nonce: string;
  /** Base64 of the sign-in message text the wallet signed. */
  signed_message: string;
  /** Base64 of the 64-byte signature. */
  signature: string;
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

export interface DeleteAccountResponse {
  deleted: boolean;
}

export interface DebugSgtRequest {
  enabled: boolean;
}

export interface DebugSgtResponse {
  user: UserProfile;
}

export interface ProfileUpdateRequest {
  captain_name: string | null;
}

export interface ProfileUpdateResponse {
  user: UserProfile;
}

export interface BlitzFeedResponse {
  updated_at: number;
  tokens: BlitzToken[];
}

/** Why the server cannot pay wagers out right now (mirrors the API's VaultIssue). */
export type BlitzVaultIssue =
  | 'missing_public_key'
  | 'missing_private_key'
  | 'invalid_private_key'
  | 'key_mismatch';

export interface BlitzVaultResponse {
  /** Where the server expects wagers, or null when it has no valid vault address. */
  vault_public_key: string | null;
  /** True when the server can sign payouts from that address. */
  payouts_ready: boolean;
  issue: BlitzVaultIssue | null;
  /** Price of one Blitz ticket in lamports. Missing on a server that does not sell tickets yet. */
  ticket_lamports?: number;
}

/** A cash-out of unspent tickets. SENT: signed and on its way. CONFIRMED: landed on-chain. */
export interface BlitzTicketRefund {
  refund_id: string;
  tickets: number;
  lamports: number;
  payout_tx_sig: string | null;
  payout_state: 'SENT' | 'CONFIRMED';
}

export interface BlitzTicketsResponse {
  tickets: number;
  pending_refund: BlitzTicketRefund | null;
}

export interface BlitzTicketPurchaseResponse {
  /** Balance after this call. */
  tickets: number;
  /** Tickets this call added: 0 when the transaction was already credited. */
  credited: number;
}

/** A bet paid with a ticket: `client_bet_id` names one swipe and makes the call idempotent. */
export interface BlitzTicketBetRequest {
  token_address: string;
  token_symbol: string;
  direction: Direction;
  client_bet_id: string;
  duration_seconds?: BlitzDurationSeconds;
  debug_sgt?: boolean;
  /** Only look the swipe's bet up; never create one. */
  recover_only?: boolean;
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
  duration_seconds?: BlitzDurationSeconds;
  debug_sgt?: boolean;
}

export interface BlitzBetResponse {
  bet_id: string;
  entry_price: number;
  /** Server timestamp (ms). Compare against serverNow(), not Date.now(). */
  expires_at: number;
  duration_seconds?: BlitzDurationSeconds;
  rug_hunter_bonus?: boolean;
  seeker_multiplier: 1 | 2;
  server_time: number;
  /** Present when the same wager signature was already registered (lost-response retry). */
  replayed?: boolean;
  status?: BlitzStatus;
  /** Ticket bets only: the balance after this bet. */
  tickets_left?: number;
}

export interface BlitzSettleRequest {
  debug_sgt?: boolean;
}

/** null: nothing owed. SENT: payout signed and queued. CONFIRMED: landed on-chain. */
export type PayoutState = 'SENT' | 'CONFIRMED' | null;

export interface BlitzSettleResponse {
  bet_id: string;
  status: 'WON' | 'LOST' | 'TIE';
  entry_price: number;
  exit_price: number;
  payout_tx_sig: string | null;
  payout_state: PayoutState;
  /** What the vault owes for this bet, in lamports; null when nothing is paid on-chain. */
  payout_lamports?: number | null;
  /** 2_500_000 for a ticket bet, 50_000_000 for a signed wager from the first release. */
  stake_lamports?: number;
  /** Ticket bets only: the balance after settlement (a tie returns the ticket). */
  tickets?: number | null;
  points_awarded: number;
  rug_hunter_bonus?: boolean;
  current_streak: number;
  best_streak: number;
  total_points: number;
  server_time: number;
}

export type ArcadeCandle = [number, number, number, number, number, number];

export interface ArcadeRoundResponse {
  round_id: string;
  timeframe: '1m' | '15m';
  candles: ArcadeCandle[];
  /**
   * Groups a guest's practice rounds so their streak carries from one chart to the next.
   * null for signed-in players, whose streak is kept on their profile.
   */
  session_id: string | null;
  guess_seconds: number;
  /** Server timestamp (ms) after which a guess is refused; null while prefetched and unstarted. */
  deadline_at: number | null;
  server_time: number;
  prefetched?: boolean;
  overdrive_tier?: ArcadeOverdriveTier;
  streak_multiplier?: number;
  snap_bonus_seconds?: number;
  active_streak?: number;
  /** True for a guest's chart: free, never scored. Absent on servers older than Arcade tickets. */
  practice?: boolean;
  /** The signed-in wallet's tickets when the chart was dealt; null for a guest. */
  tickets?: number | null;
}

export interface ArcadeStartResponse {
  round_id: string;
  started_at: number;
  deadline_at: number;
  guess_seconds: number;
  server_time: number;
}

export interface ArcadeTimeoutResponse {
  ok: boolean;
  current_streak: number;
  server_time: number;
  /** What the wallet holds after the burnt fuse took the run's ticket; null for practice. */
  tickets?: number | null;
}

export interface ArcadeGuessRequest {
  round_id: string;
  direction: Direction;
  debug_sgt?: boolean;
}

/** Where an Arcade chart came from, sent with a losing answer so it can be checked. */
export interface ArcadeChartProof {
  /** The CoinGecko (GeckoTerminal) pool the candles were read from. */
  pool_address: string;
  timeframe: string;
  /** Open time of the first shown candle, unix seconds. */
  window_start?: number | null;
  /** Open time of the hidden candle, unix seconds. */
  candle_time: number;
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
  /** Null on a win and for a simulated chart; absent on servers that do not send it yet. */
  chart_proof?: ArcadeChartProof | null;
  points_awarded: number;
  current_streak: number;
  credited: boolean;
  /** Only meaningful when `credited` is true. */
  total_points?: number;
  /** What the wallet holds after the call: a lost run took one. null for practice. */
  tickets?: number | null;
  session_id?: string | null;
  streak_multiplier?: number;
  overdrive_tier?: ArcadeOverdriveTier;
  snap_call?: boolean;
  elapsed_ms?: number;
  next_overdrive_tier?: ArcadeOverdriveTier;
  next_streak_multiplier?: number;
  next_guess_seconds?: number;
}

export interface LeaderboardResponse {
  updated_at: number;
  entries: LeaderboardEntry[];
  caller_rank: LeaderboardEntry | null;
  /** The top 50 by best streak, `rank` being the place on that board. Absent on older servers. */
  streak_entries?: LeaderboardEntry[];
  /** The caller's place by best streak; null without a streak. Absent on older servers. */
  caller_streak_rank?: number | null;
}

