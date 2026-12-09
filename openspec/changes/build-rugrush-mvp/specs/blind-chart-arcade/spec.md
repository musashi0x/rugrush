# Spec Delta

## Purpose

Delivers Mode B (Blind Chart Arcade), an instant-play, zero-wait anonymized historical candlestick prediction loop allowing immediate gameplay and evaluation within 5 seconds of app launch.

## ADDED Requirements

### Requirement: Anonymized 30-candle round generation
`GET /api/arcade/round` SHALL fetch 40 historical 1-minute or 15-minute OHLCV candles for a Solana pool via the CoinGecko proxy, strip the token symbol, token name, pool identity, and absolute timestamps from the response, persist candles 31–40 metadata (including `entry_close_price` from candle 30 and `next_close_price` from candle 31) in D1 keyed by a unique `round_id`, and return only the first 30 candles and `timeframe` to the client.

#### Scenario: Client fetches a blind arcade round
- **WHEN** a client requests `GET /api/arcade/round`
- **THEN** the backend returns HTTP `200` with `round_id`, `timeframe`, and exactly 30 anonymized OHLCV candles, without exposing the token name, symbol, or address

#### Scenario: Instant playability without prior wallet setup
- **WHEN** a user opens the Arcade screen within 5 seconds of app launch (even before connecting a wallet)
- **THEN** the screen loads and renders an interactive 30-candle anonymized chart ready for immediate play

### Requirement: 10-second swipe prediction timer
The Arcade screen SHALL run a 10-second countdown timer per round during which the player swipes right (PUMP) or left (DUMP) to predict the direction of candle 31 relative to candle 30's close price.

#### Scenario: Player submits guess within 10 seconds
- **WHEN** the player swipes PUMP or DUMP before the 10-second timer reaches zero
- **THEN** the client stops the timer and posts `{ round_id, direction }` to `POST /api/arcade/guess`

#### Scenario: Timer expires before player swipes
- **WHEN** the 10-second timer reaches zero without a user swipe
- **THEN** the client treats the round as missed, resets the session streak, and offers an immediate transition to the next round

### Requirement: Server-side candle-31 resolution and token reveal
`POST /api/arcade/guess` SHALL evaluate the player's `direction` against the D1-stored `entry_close_price` (candle 30) and `next_close_price` (candle 31), mark the round resolved so it cannot be re-scored, compute the percentage delta, update the player's streak and points if authenticated, and return `is_correct`, `entry_close_price`, `next_close_price`, `pct_change`, `revealed_token` (`symbol`, `name`, `address`), `points_awarded`, and `current_streak`.

#### Scenario: Correct arcade guess reveals token and increments streak
- **WHEN** a player submits `direction: "PUMP"` to `POST /api/arcade/guess` and `next_close_price > entry_close_price`
- **THEN** the backend marks the round resolved, awards `50 * seeker_multiplier` points (50 base points), increments `current_streak`, and returns HTTP `200` with `is_correct: true` and `revealed_token`

#### Scenario: Incorrect arcade guess reveals token and resets streak
- **WHEN** a player submits a direction opposite to candle 31's movement
- **THEN** the backend marks the round resolved, resets `current_streak` to `0`, awards `0` points, and returns HTTP `200` with `is_correct: false` and `revealed_token`

#### Scenario: Replayed guess on an already resolved round
- **WHEN** a client submits a second guess for a `round_id` that already has a `resolved_at` timestamp
- **THEN** the backend rejects the duplicate guess with HTTP `409` without awarding additional points
