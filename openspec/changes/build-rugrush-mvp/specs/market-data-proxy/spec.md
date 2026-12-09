# Spec Delta

## Purpose

Proxies CoinGecko Pro on-chain Solana market data through a Cloudflare Workers gateway with tiered KV caching, enforcing zero secret exposure on the mobile client and mandatory CoinGecko brand attribution across all market-data screens.

## ADDED Requirements

### Requirement: Strict secret isolation in backend gateway
All CoinGecko API requests and Solana Devnet Vault signing operations SHALL execute exclusively inside the Cloudflare Workers backend. Neither `COINGECKO_API_KEY`, `VAULT_PRIVATE_KEY`, nor `JWT_SECRET` SHALL appear in the mobile application source, bundle, environment manifests, or version control history.

#### Scenario: Security audit of mobile codebase
- **WHEN** the `apps/mobile/` directory and Git history are scanned for `COINGECKO_API_KEY`, `VAULT_PRIVATE_KEY`, and `JWT_SECRET`
- **THEN** zero occurrences are found and all market data requests target the backend gateway URL

### Requirement: Tiered KV cache-aside proxying for CoinGecko on-chain endpoints
The backend gateway SHALL query CoinGecko Pro (`https://pro-api.coingecko.com/api/v3` with `x-cg-pro-api-key`) using Cloudflare KV cache-aside TTLs and fallbacks: trending pools (30s TTL, 120s stale fallback), token security/holder info (300s TTL, safe-default fallback), live pricing (3s TTL, 1000ms retry), settlement pricing (bypass cache, max 2s live lookup), and 40-candle OHLCV (600s TTL, seed-pool fallback).

#### Scenario: Cache hit on trending pools feed
- **WHEN** `GET /api/blitz/feed` is requested within 30 seconds of a prior successful fetch
- **THEN** the backend returns the cached normalized pool list from KV without calling CoinGecko upstream

#### Scenario: Upstream timeout on trending pools with warm stale cache
- **WHEN** CoinGecko times out on a trending pools refresh and a cached payload younger than 120 seconds exists
- **THEN** the backend serves the stale cached payload with HTTP `200` rather than failing the feed

#### Scenario: Settlement bypasses stale price cache
- **WHEN** `POST /api/blitz/settle/:betId` evaluates a matured wager
- **THEN** the backend performs a live CoinGecko price lookup (bypassing the 3s chart cache) before determining the outcome or signing any Vault transfer

### Requirement: Normalized market telemetry payloads
The backend SHALL transform CoinGecko upstream responses into stable, client-oriented JSON contracts for `GET /api/blitz/feed` (top 10 high-signal Solana pools with `token_address`, `pool_address`, `symbol`, `name`, `image_url`, `price_usd`, `price_change_5m`, `liquidity_usd`, `buys_5m`, `sells_5m`, `top_10_holders_pct`, `mint_authority_revoked`, `freeze_authority_revoked`) and `GET /api/blitz/price/:address` (current USD price and timestamp).

#### Scenario: Feed returns normalized pool cards
- **WHEN** a client requests `GET /api/blitz/feed`
- **THEN** the backend returns HTTP `200` with `updated_at` and up to 10 normalized token objects containing all required telemetry and safety fields

### Requirement: Mandatory CoinGecko attribution on all market-data screens
Every mobile screen displaying market telemetry, token metadata, pricing, charts, or pool metrics SHALL render a visible CoinGecko attribution component displaying "Market data powered by CoinGecko", the official CoinGecko brand mark, and an active link to CoinGecko.

#### Scenario: Attribution visible across gameplay and detail views
- **WHEN** a user views the Blitz screen, the Arcade screen, or a token card expansion / X-Ray drawer
- **THEN** the CoinGecko attribution component is visibly rendered with an active outbound link
