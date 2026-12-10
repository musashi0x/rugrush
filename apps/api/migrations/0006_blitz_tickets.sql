-- Blitz tickets: a player buys tickets with one signed transfer to the Vault, then spends one
-- ticket per bet with no wallet prompt. The balance lives on the user row; a bet debits it in
-- the same write that creates the bet.
ALTER TABLE users ADD COLUMN blitz_tickets INTEGER NOT NULL DEFAULT 0;

-- One row per credited purchase. The primary key is what stops a transaction from being
-- credited twice.
CREATE TABLE IF NOT EXISTS ticket_purchases (
  tx_sig TEXT PRIMARY KEY,
  wallet_address TEXT NOT NULL,
  tickets INTEGER NOT NULL,
  lamports INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Cash-outs of unspent tickets. The payout columns follow blitz_bets: the signed transfer is
-- persisted before it is broadcast, and the reconciler drives 'SENT' to 'CONFIRMED'.
CREATE TABLE IF NOT EXISTS ticket_refunds (
  id TEXT PRIMARY KEY,
  wallet_address TEXT NOT NULL,
  tickets INTEGER NOT NULL,
  lamports INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  payout_tx_sig TEXT,
  payout_state TEXT,
  payout_raw_tx TEXT,
  payout_last_valid_block_height INTEGER
);

CREATE INDEX IF NOT EXISTS idx_ticket_purchases_wallet ON ticket_purchases(wallet_address);
CREATE INDEX IF NOT EXISTS idx_ticket_refunds_state ON ticket_refunds(payout_state);
CREATE INDEX IF NOT EXISTS idx_ticket_refunds_wallet ON ticket_refunds(wallet_address);
