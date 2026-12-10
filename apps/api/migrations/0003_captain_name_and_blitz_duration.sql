-- Captain alias (editable pirate name shown on Captain Wanted Poster & Bounty Board)
ALTER TABLE users ADD COLUMN captain_name TEXT;

-- Blitz customizable round duration (15s / 30s / 60s) and Rug Hunter Bonus (+50% bounty pts on risky DUMP calls)
ALTER TABLE blitz_bets ADD COLUMN duration_seconds INTEGER NOT NULL DEFAULT 60;
ALTER TABLE blitz_bets ADD COLUMN rug_hunter_bonus INTEGER NOT NULL DEFAULT 0;
