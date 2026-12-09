CREATE TABLE IF NOT EXISTS users (
  wallet_address TEXT PRIMARY KEY,
  has_seeker_sgt INTEGER DEFAULT 0,
  current_streak INTEGER DEFAULT 0,
  best_streak INTEGER DEFAULT 0,
  total_points INTEGER DEFAULT 0,
  wins INTEGER DEFAULT 0,
  losses INTEGER DEFAULT 0,
  expo_push_token TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS blitz_bets (
  id TEXT PRIMARY KEY,
  wallet_address TEXT NOT NULL,
  token_address TEXT NOT NULL,
  token_symbol TEXT NOT NULL,
  direction TEXT CHECK(direction IN ('PUMP', 'DUMP')) NOT NULL,
  amount_lamports INTEGER NOT NULL,
  entry_price REAL NOT NULL,
  exit_price REAL,
  bet_tx_sig TEXT UNIQUE NOT NULL,
  payout_tx_sig TEXT,
  status TEXT CHECK(status IN ('ACTIVE', 'WON', 'LOST', 'TIE')) DEFAULT 'ACTIVE',
  points_awarded INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (wallet_address) REFERENCES users(wallet_address)
);

CREATE TABLE IF NOT EXISTS arcade_rounds (
  id TEXT PRIMARY KEY,
  wallet_address TEXT,
  token_address TEXT NOT NULL,
  token_symbol TEXT NOT NULL,
  token_name TEXT NOT NULL,
  entry_close_price REAL NOT NULL,
  next_close_price REAL NOT NULL,
  user_guess TEXT CHECK(user_guess IN ('PUMP', 'DUMP')),
  is_correct INTEGER,
  credited INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_blitz_wallet ON blitz_bets(wallet_address, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_blitz_status ON blitz_bets(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_users_points ON users(total_points DESC);

CREATE TABLE IF NOT EXISTS used_nonces (
  nonce_key TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
