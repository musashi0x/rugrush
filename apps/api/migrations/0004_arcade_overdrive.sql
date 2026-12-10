-- Arcade Overdrive: dynamic per-tier guess timers, prefetch start timestamps,
-- Streak Overdrive multipliers, Snap Call speed bonuses, and per-round pre-SGT points
-- so guest session claims reconcile exact Overdrive + Snap Call rewards.
ALTER TABLE arcade_rounds ADD COLUMN guess_seconds INTEGER NOT NULL DEFAULT 10;
ALTER TABLE arcade_rounds ADD COLUMN started_at INTEGER;
ALTER TABLE arcade_rounds ADD COLUMN streak_multiplier REAL NOT NULL DEFAULT 1.0;
ALTER TABLE arcade_rounds ADD COLUMN speed_bonus INTEGER NOT NULL DEFAULT 0;
ALTER TABLE arcade_rounds ADD COLUMN points_awarded INTEGER NOT NULL DEFAULT 0;
