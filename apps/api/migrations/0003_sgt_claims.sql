-- Seeker Genesis Token anti-sybil: one SGT mint grants the Seeker perk to one wallet only.
-- The first wallet that signs in holding a given SGT mint claims it; the token can be moved
-- to another wallet afterwards, but it does not carry the perk with it.
CREATE TABLE IF NOT EXISTS sgt_claims (
  mint TEXT PRIMARY KEY,
  wallet_address TEXT NOT NULL,
  claimed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sgt_claims_wallet ON sgt_claims(wallet_address);
