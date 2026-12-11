# Spec Delta

## Purpose

Delivers Mode A (Live Blitz), a real-time 5s / 15s / 30s Solana Devnet binary prediction loop powered by CoinGecko on-chain data, shared 0.0025 SOL Devnet tickets (one wallet approval per stack), automated Durable Object Vault settlement, GeckoTerminal chart verification, and Solscan explorer links.

## ADDED Requirements

### Requirement: Trending pool swipe deck with safety indicators
The Blitz screen SHALL render an interactive deck of trending Solana DEX pool cards displaying USD liquidity, 5-minute buy/sell transaction counts, top-10 holder concentration percentage, and Mint Authority Revoked / Freeze Authority Revoked safety indicators, plus an on-demand Spyglass X-Ray security drawer for connected wallets.

#### Scenario: User views a Blitz pool card
- **WHEN** the Blitz screen loads `/api/blitz/feed`
- **THEN** each card displays the token symbol, name, price, 5m price change, USD liquidity, 5m buy/sell ratio, top-10 holder concentration, and mint/freeze authority revoked badges

### Requirement: Shared ticket stack purchase, restoration, and cash-out
Players SHALL purchase 1–1000 shared tickets (`0.0025 SOL` / `2_500_000` lamports each) in one Solana Devnet transaction carrying SPL Memo `blitz-tickets:<N>` to `VAULT_PUBLIC_KEY` and register it idempotently via `POST /api/blitz/tickets/purchase`.
- Unspent tickets SHALL cash out at full price in one Vault transfer via `POST /api/blitz/tickets/refund` (memo `blitz-refund:<refund_id>`), blocked with `409 arcade_in_progress` while a scored Arcade chart is on the clock.
- Pending purchases, in-flight refunds, and confirmed refunds with a transaction signature SHALL expose tappable Solscan transaction links (`?cluster=devnet` on Devnet).

### Requirement: Ticket-backed Blitz call with Arcade clock lock
Swiping right (`PUMP`) or left (`DUMP`) on a selected duration (`5s`, `15s`, or `30s`) SHALL submit a ticket bet (`use_ticket: true`, idempotent `client_bet_id`) to `POST /api/blitz/bet` with no wallet prompt.
- Before checking or debiting `users.blitz_tickets`, the backend SHALL settle any expired Arcade runs (`settleAbandonedRuns`) and atomically reject the bet with HTTP `409` (`code: 'arcade_in_progress'`) if the wallet has a scored Arcade chart currently on the clock, or `402` (`code: 'no_tickets'`) if balance is 0.
- Legacy signed `0.05 SOL` wagers (`bet_tx_sig` with memo `blitz:<token_address>:<direction>`) SHALL remain supported for backward compatibility.

#### Scenario: Blitz ticket bet blocked while scored Arcade chart is live
- **WHEN** a signed-in wallet with a live scored Arcade chart submits a ticket bet to `POST /api/blitz/bet`
- **THEN** the backend returns HTTP `409` with `code: 'arcade_in_progress'` without debiting a ticket or creating a Blitz bet

### Requirement: Live countdown, sparkline polling, and automated Devnet Vault settlement
While a Blitz bet is `ACTIVE`, the client SHALL display a server-synced countdown, poll `GET /api/blitz/price/:address` every 3 seconds, and trigger final-5s heartbeat haptics.
- At `expires_at`, the `BetSettler` Durable Object alarm (with cron fallback) and `POST /api/blitz/settle/:betId` SHALL settle idempotently against live CoinGecko spot price:
  - **WIN (ticket bet):** Vault signs and persists a `0.00475 SOL` (`4_750_000` lamports, memo `blitz-win:<bet_id>`) payout before broadcast, increments streak/wins, and awards points (with `1.5×` Rug Hunter bonus on flagged `DUMP` calls and `2×` Seeker SGT multiplier).
  - **TIE (ticket bet):** returns 1 ticket to `users.blitz_tickets` with no on-chain transfer and preserves streak.
  - **LOSS:** spends the ticket, resets `current_streak` to `0`, and increments losses.
- The settlement scroll SHALL show GeckoTerminal verification links and a tappable Solscan link whenever `payout_tx_sig` is present.
