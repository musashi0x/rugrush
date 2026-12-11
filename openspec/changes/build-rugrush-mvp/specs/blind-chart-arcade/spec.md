# Spec Delta

## Purpose

Delivers Mode B (Blind Chart Arcade), a fast-paced anonymized historical candlestick prediction loop with a free unscored guest demo and ticketed scored runs for signed-in wallets.

## ADDED Requirements

### Requirement: Gate demo loop and ticketed vs practice entry
Before a run starts, the Arcade screen SHALL sit at a `GATE` state playing a local how-to-play chart loop (`useArcadeDemo`) without dealing any server chart.
- Guests (no wallet connected) SHALL see `PLAY DEMO`, starting free practice runs that cost no tickets, display no bounty points, and never score.
- Signed-in wallets SHALL see `PLAY`: with at least 1 shared ticket (`users.blitz_tickets`), pressing `PLAY` requests a scored chart (`GET /api/arcade/round?ticket=1`); with 0 tickets, pressing `PLAY` opens the Ticket Counter sheet.

#### Scenario: Signed-in player with no tickets taps PLAY
- **WHEN** a signed-in wallet with `blitz_tickets === 0` taps `PLAY` (or requests `GET /api/arcade/round?ticket=1`)
- **THEN** the UI opens the Ticket Counter instead of dealing a chart, and the backend refuses the deal with HTTP `402` (`code: 'no_tickets'`)

#### Scenario: Guest plays a free demo run
- **WHEN** an unauthenticated user taps `PLAY DEMO`
- **THEN** the backend deals a practice chart (`practice: true`, `tickets: null`) under a `session_id` without charging tickets or crediting points

### Requirement: Anonymized 30-candle window and two-step clock start
`GET /api/arcade/round` SHALL pick a non-overlapping 31-candle window (`1m` or `15m`) from cached CoinGecko OHLCV history (weighted toward dramatic candle-31 moves, with synthetic fallback if upstream is unavailable), rebase prices so the first open is `100`, strip token identity, pool address, and absolute timestamps, persist `entry_close_price` (candle 30), `next_close_price` (candle 31), and pool/timeframe proof metadata in D1, and return only the first 30 candles.
- Scored charts (`ticket=1`) and prefetched charts (`prefetch=1`) SHALL be dealt unstarted (`started_at: null`, `deadline_at: null`).
- `POST /api/arcade/start` SHALL start the server clock atomically only if the wallet holds at least 1 ticket, has no other scored Arcade chart currently on the clock, and the prefetched chart has not exceeded its 120-second TTL (otherwise returning `402 no_tickets`, `409 round_in_progress`, or `410 prefetch_expired`).

#### Scenario: Prefetched chart expires before starting
- **WHEN** a client calls `POST /api/arcade/start` for a prefetched chart older than 120 seconds
- **THEN** the backend returns HTTP `410` with `code: 'prefetch_expired'` without charging a ticket or resetting streak, and the mobile client deals a fresh chart instead of showing a timeout loss

### Requirement: Dynamic Overdrive fuse, Snap Call bonus, and live-chart tab guard
The Arcade countdown SHALL scale with the player's active winning streak via Overdrive tiers (from `10s / 1×` at streak 0 down to `5s / 5×` at streak 8+), with a 3-second Snap Call bonus (`+25%`) and `2×` Seeker SGT multiplier.
- While a scored chart is loading or on the clock, switching away from the Arcade tab on mobile SHALL prompt for confirmation (`Stay` / `Forfeit & Leave`), since leaving forfeits the chart, resets the streak, and spends 1 ticket via `POST /api/arcade/timeout`.
- While a scored Arcade chart is on the clock, Blitz ticket bets and ticket cash-outs SHALL be refused with HTTP `409` (`code: 'arcade_in_progress'`).

#### Scenario: Timer expires before player swipes
- **WHEN** the fuse reaches zero or a guess arrives after `deadline_at`
- **THEN** `POST /api/arcade/timeout` or `POST /api/arcade/guess` (`410`, `code: 'round_expired'`) closes the round unanswered, atomically debits 1 ticket on scored runs, resets `current_streak` to `0`, and invalidates the cached leaderboard

### Requirement: Server-side candle-31 resolution, reveal, and GeckoTerminal proof
`POST /api/arcade/guess` SHALL evaluate `direction` against D1-stored `entry_close_price` and `next_close_price`, require `started_at` on scored charts (`409 not_started` otherwise), reject replays (`409`), and resolve the round atomically:
- **Correct call:** keeps the ticket, awards `round(50 × overdrive_multiplier × snap_multiplier) × sgt_multiplier` points on scored runs, increments `current_streak` / `best_streak` / `wins`, invalidates `leaderboard:top50`, reveals `revealed_token`, and omits `chart_proof` while the run continues.
- **Wrong call:** atomically debits 1 ticket and resets `current_streak` to `0` on scored runs, increments `losses`, invalidates `leaderboard:top50`, reveals `revealed_token`, and returns `chart_proof` (`pool_address`, `timeframe`, `window_start`, `candle_time`) for GeckoTerminal verification when candles came from a real pool.
