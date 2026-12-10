-- Account deletion removes a player's bets. The UNIQUE bet_tx_sig on blitz_bets was the only
-- thing stopping a wager transaction from being registered twice, so the signatures of deleted
-- bets are kept here (a transaction id that is already public on-chain, with no wallet or
-- outcome next to it). POST /api/blitz/bet refuses any signature listed here.
CREATE TABLE IF NOT EXISTS spent_wager_sigs (
  bet_tx_sig TEXT PRIMARY KEY,
  spent_at INTEGER NOT NULL
);
