-- Blitz payouts: the signed payout transaction is persisted BEFORE it is broadcast,
-- so a crash or RPC timeout can never cause a second, different payout to be signed
-- while the first one may still land.
--   payout_state: NULL (no payout due) | 'SENT' (signed + persisted, awaiting confirmation) | 'CONFIRMED'
ALTER TABLE blitz_bets ADD COLUMN payout_state TEXT;
ALTER TABLE blitz_bets ADD COLUMN payout_lamports INTEGER;
ALTER TABLE blitz_bets ADD COLUMN payout_raw_tx TEXT;
ALTER TABLE blitz_bets ADD COLUMN payout_last_valid_block_height INTEGER;
ALTER TABLE blitz_bets ADD COLUMN settled_at INTEGER;

-- Arcade: server-enforced guess deadline, and guest rounds grouped into a session so a
-- leaderboard submission credits the whole session (wins AND losses), not hand-picked rounds.
ALTER TABLE arcade_rounds ADD COLUMN session_id TEXT;
ALTER TABLE arcade_rounds ADD COLUMN deadline_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_blitz_payout_state ON blitz_bets(payout_state);
CREATE INDEX IF NOT EXISTS idx_arcade_session ON arcade_rounds(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_used_nonces_expiry ON used_nonces(expires_at);
