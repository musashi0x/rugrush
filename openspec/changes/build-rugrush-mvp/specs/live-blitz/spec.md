# Spec Delta

## Purpose

Delivers Mode A (Live 60s Blitz), a real-time 60-second Solana Devnet binary prediction loop with trending DEX pool cards, MWA-signed 0.05 SOL wagers with SPL Memo, live sparkline tracking, and automated Devnet Vault settlement.

## ADDED Requirements

### Requirement: Trending pool swipe deck with safety indicators
The Blitz screen SHALL render an interactive deck of trending Solana DEX pool cards displaying USD liquidity, 5-minute buy/sell transaction counts, top-10 holder concentration percentage, and Mint Authority Revoked / Freeze Authority Revoked safety indicators.

#### Scenario: User views a Blitz pool card
- **WHEN** the Blitz screen loads `/api/blitz/feed`
- **THEN** each card displays the token symbol, name, price, 5m price change, USD liquidity, 5m buy/sell ratio, top-10 holder concentration, and mint/freeze authority revoked badges

#### Scenario: User expands X-Ray security analysis with SGT perk
- **WHEN** an SGT-verified user triggers the complimentary session X-Ray analysis on a pool card
- **THEN** the client displays the expanded token security breakdown without consuming additional wager balance and marks the session's complimentary X-Ray as used

### Requirement: On-chain 0.05 SOL Devnet wager submission via MWA
Swiping right (PUMP) or left (DUMP) across the activation threshold SHALL construct a Solana Devnet transaction containing a `50_000_000` lamport (0.05 SOL) transfer from the user's wallet to `VAULT_PUBLIC_KEY` and an SPL Memo instruction (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) with UTF-8 data `blitz:<token_address>:<direction>`, sign and send it via MWA, and submit the resulting `bet_tx_sig` to `POST /api/blitz/bet`.

#### Scenario: User swipes PUMP and signs wager in MWA
- **WHEN** an authenticated user swipes right on a token card and approves the transaction in the wallet
- **THEN** the client submits `token_address`, `token_symbol`, `direction: "PUMP"`, and `bet_tx_sig` to `POST /api/blitz/bet`

#### Scenario: User cancels MWA transaction signing
- **WHEN** a user swipes a card and rejects or cancels the MWA prompt
- **THEN** the card snaps back to the deck, no request is sent to `/api/blitz/bet`, and the user can continue browsing

### Requirement: Server-side on-chain wager verification and price lock
`POST /api/blitz/bet` (JWT-protected) SHALL verify `bet_tx_sig` on Solana Devnet RPC to confirm sender ownership, `VAULT_PUBLIC_KEY` recipient, `50_000_000` lamports transferred, `blitz:<token_address>:<direction>` SPL Memo, and transaction uniqueness. Once verified, it SHALL lock `entry_price` from CoinGecko, store an `ACTIVE` 60-second bet, and return HTTP `201` with `bet_id`, `entry_price`, `expires_at`, and `seeker_multiplier`.

#### Scenario: Valid Devnet wager transaction locks entry price
- **WHEN** `POST /api/blitz/bet` receives a confirmed Devnet transaction matching sender, Vault recipient, 0.05 SOL amount, and memo
- **THEN** the backend inserts the bet in D1 with status `ACTIVE`, `expires_at = created_at + 60000`, and returns HTTP `201` with `bet_id`, `entry_price`, `expires_at`, and `seeker_multiplier`

#### Scenario: Duplicate or forged transaction signature rejected
- **WHEN** `POST /api/blitz/bet` receives a `bet_tx_sig` that was already used, failed on-chain, transferred less than `50_000_000` lamports, targeted a different recipient, or carried a mismatched memo
- **THEN** the backend rejects the request with HTTP `400` or `409` and does not create an active bet

### Requirement: Live 60-second countdown and sparkline polling
While a Blitz bet is `ACTIVE`, the client SHALL display a 60-second countdown overlay, poll `GET /api/blitz/price/:address` every 3 seconds to update a live sparkline chart relative to `entry_price`, and trigger rhythmic heartbeat haptics during the final 5 seconds (`t = 55s` through `t = 60s`).

#### Scenario: Active bet updates sparkline and triggers final-5s heartbeat
- **WHEN** a bet is accepted by `/api/blitz/bet`
- **THEN** the client polls `/api/blitz/price/:address` every 3 seconds, plots each sample on the sparkline, and activates heartbeat haptics once 5 seconds or fewer remain

### Requirement: Automated Devnet Vault settlement at t = 60s
At or after `expires_at`, `POST /api/blitz/settle/:betId` (JWT-protected, owner-verified, idempotent) SHALL fetch a live `exit_price` from CoinGecko and settle the bet: a win transfers `0.095 SOL` from the Vault, increments streak/wins, and awards `100 * seeker_multiplier` points; a loss resets streak and increments losses; a tie (`exit_price === entry_price`) refunds `0.05 SOL` and preserves streak.

#### Scenario: Winning bet triggers 0.095 SOL Vault payout
- **WHEN** `POST /api/blitz/settle/:betId` is called at or after `expires_at` for a `PUMP` bet and `exit_price > entry_price`
- **THEN** the Vault signs and broadcasts a `0.095 SOL` Devnet transfer to the player, persists `status = 'WON'` and `payout_tx_sig`, updates streak and points, and returns HTTP `200` with the settlement summary

#### Scenario: Losing bet resets streak without payout
- **WHEN** `POST /api/blitz/settle/:betId` is called at or after `expires_at` for a `PUMP` bet and `exit_price < entry_price`
- **THEN** the backend persists `status = 'LOST'`, resets `current_streak` to `0`, executes no Vault transfer, and returns HTTP `200` with `payout_tx_sig: null`

#### Scenario: Tied price refunds 0.05 SOL and preserves streak
- **WHEN** `POST /api/blitz/settle/:betId` is called at or after `expires_at` and `exit_price === entry_price`
- **THEN** the Vault refunds `0.05 SOL` to the player, persists `status = 'TIE'` and `payout_tx_sig`, leaves `current_streak` unchanged, and returns HTTP `200`

#### Scenario: Early or duplicate settlement call
- **WHEN** `POST /api/blitz/settle/:betId` is called before `expires_at`
- **THEN** the backend returns HTTP `409` indicating the round has not expired; and if called again after settlement has already completed, it returns the previously settled record without issuing a second Vault transfer
