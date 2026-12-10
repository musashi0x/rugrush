-- The player's primary .skr name (Seeker ID), resolved on mainnet at sign-in. NULL when the
-- wallet has none or it has never been looked up. Shown next to the address, never instead of it.
ALTER TABLE users ADD COLUMN skr_name TEXT;
