-- Chart proof: which CoinGecko pool an Arcade chart was cut from, at which timeframe, when the
-- first shown candle opened and when the hidden candle opened (unix seconds). Revealed only with
-- a losing answer, when the run is over, so a player can check the chart against the public pool
-- page. All four stay NULL for a simulated chart.
ALTER TABLE arcade_rounds ADD COLUMN pool_address TEXT;
ALTER TABLE arcade_rounds ADD COLUMN timeframe TEXT;
ALTER TABLE arcade_rounds ADD COLUMN next_candle_at INTEGER;
ALTER TABLE arcade_rounds ADD COLUMN window_start_at INTEGER;
