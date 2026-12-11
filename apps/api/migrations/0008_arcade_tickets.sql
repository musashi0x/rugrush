-- Arcade runs ride on a ticket. A round dealt to a signed-in wallet is "ticketed": losing it
-- (a wrong call, a burnt fuse, or leaving the chart unanswered) costs one ticket. Guest rounds
-- and every round dealt before this migration stay 0: practice, never charged, never scored.
ALTER TABLE arcade_rounds ADD COLUMN ticketed INTEGER NOT NULL DEFAULT 0;

-- The unanswered ticketed rounds of one wallet, checked every time a chart is dealt
CREATE INDEX IF NOT EXISTS idx_arcade_open_ticketed
  ON arcade_rounds(wallet_address) WHERE ticketed = 1 AND resolved_at IS NULL;
