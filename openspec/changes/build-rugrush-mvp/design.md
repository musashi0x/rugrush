# Design

## Context

RugRush is a greenfield monorepo targeting the Solana Seeker mobile ecosystem and CoinGecko on-chain data track (see `proposal.md` for motivation and `specs/` for behavioral contracts). The repository currently contains only the OpenSpec scaffold and the source specification document.

Hard platform constraints:
- Native Android runtime scaffolded via `npx solana-mobile@latest create` (Expo React Native + TypeScript); no PWAs or WebViews.
- Zero secret leakage: `COINGECKO_API_KEY`, `VAULT_PRIVATE_KEY`, and `JWT_SECRET` live strictly in Cloudflare Workers secrets.
- End-to-end MWA execution on Solana Devnet against the Solana Mobile Fake Wallet on an Android API 34 emulator and physical hardware.
- Mandatory CoinGecko attribution across every market-data view.

## Goals / Non-Goals

**Goals:**
- Decoupled monorepo with `apps/api` (Cloudflare Workers + Hono + D1 + KV) and `apps/mobile` (Expo React Native Android).
- Sub-second API responses for trending feeds, live sparklines, and blind arcade rounds via tiered KV caching.
- Verifiable on-chain Devnet wagers (0.05 SOL + SPL Memo) and idempotent automated Vault settlements (0.095 SOL win / 0.05 SOL tie refund).
- Instant (<5s) Blind Chart Arcade playability independent of live market volatility or prior wallet connection.
- Reproducible release APK (`app-release.apk`) validated on a clean Android API 34 emulator.

**Non-Goals:**
- Mainnet-beta real-money wagering or audited on-chain Anchor escrow smart contracts.
- iOS build or App Store distribution (Solana Seeker / Android MWA only).
- Multi-token collateral (SOL Devnet wagers only).
- Complex order-book or AMM liquidity routing.

## Architecture Overview

```
[apps/mobile — Expo React Native Android]
    │  MWA transact() -> Solana Mobile Fake Wallet / Seeker Seed Vault (Devnet)
    │  HTTPS + Bearer JWT (stored in expo-secure-store)
    ▼
[apps/api — Cloudflare Workers (Hono)]
    ├── Cloudflare KV   (SIWS nonces 300s, CoinGecko cache 3s–600s, Leaderboard 60s)
    ├── Cloudflare D1   (SQLite: users, blitz_bets, arcade_rounds)
    ├── CoinGecko Pro   (https://pro-api.coingecko.com/api/v3, x-cg-pro-api-key)
    ├── Solana Devnet   (RPC tx verification, SGT/SKR check, Vault payouts)
    └── Expo Push API   (Settlement & >15% 5m volatility alerts)
```

### Monorepo Layout

- `apps/api/`:
  - `migrations/0001_init.sql` — D1 tables (`users`, `blitz_bets`, `arcade_rounds`) and indexes (`idx_blitz_wallet`, `idx_blitz_status`, `idx_users_points`), plus `expo_push_token TEXT` on `users` and `credited INTEGER DEFAULT 0` on `arcade_rounds` to support push notifications and idempotent MWA-signed leaderboard submission.
  - `src/index.ts` — Hono app entrypoint, CORS, JWT auth middleware, route mounting, and optional scheduled handler for backgrounded expired Blitz bets.
  - `src/types.ts` — Cloudflare `Bindings` (`DB`, `CACHE`, `COINGECKO_API_KEY`, `VAULT_PRIVATE_KEY`, `VAULT_PUBLIC_KEY`, `SOLANA_RPC_URL`, `JWT_SECRET`, `ENVIRONMENT`) and shared API DTOs.
  - `src/services/coingecko.ts` — Cache-aside KV client with endpoint-specific TTLs, stale fallback, and response normalization.
  - `src/services/solana.ts` — `tweetnacl` Ed25519 SIWS verification, `getParsedTransaction` wager + SPL Memo validation, SGT/SKR token ownership check, and `@solana/web3.js` Vault payout/refund signer.
  - `src/services/notifications.ts` — Expo Push Notification sender for settled bets and >15% 5m volatility spikes.
  - `src/routes/{auth,blitz,arcade,leaderboard}.ts` — Route handlers matching the API matrix.
- `apps/mobile/`:
  - `index.js` & `metro.config.js` — Solana Web3.js polyfills (`react-native-get-random-values`, `buffer`).
  - `src/services/apiClient.ts` — Typed HTTP client with base URL config, automatic `expo-secure-store` JWT injection, and 401 session handling.
  - `src/hooks/{useMwaAuth,useBlitzBet,useShakeToSkip}.ts` — MWA SIWS auth + SGT debug toggle, 0.05 SOL + Memo transaction pipeline, and `expo-sensors` accelerometer shake detector.
  - `src/components/{CoinGeckoAttribution,CountdownOverlay,LiveChart,SwipeCard}.tsx` — Shared UI, 60fps Reanimated swipe deck, Wagmi Charts sparkline/candlesticks, and mandatory CoinGecko attribution.
  - `src/screens/{ConnectScreen,BlitzScreen,ArcadeScreen,LeaderboardScreen}.tsx` — Core navigation screens.

## Decisions

### 1. Custodial Devnet Vault + SPL Memo vs. Custom Anchor Program
- **Decision**: Use a backend-controlled Devnet Vault keypair (`VAULT_PRIVATE_KEY` in Wrangler Secrets) paired with a standard `SystemProgram.transfer` (50,000,000 lamports) and an SPL Memo instruction (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`, data `blitz:<token_address>:<direction>`).
- **Rationale**: Eliminates Anchor program compilation/deployment overhead and enables instant off-chain CoinGecko price locking and automated settlement without requiring an on-chain oracle feed for long-tail memecoins.
- **Alternatives Considered**: Custom Anchor escrow program + Switchboard/Pyth oracle (rejected: long-tail trending DEX pools lack Pyth feeds and add unnecessary hackathon complexity).

### 2. Cloudflare Workers (Hono) + D1 + KV vs. Traditional Node/Postgres Stack
- **Decision**: Deploy `apps/api` on Cloudflare Workers using Hono, D1 (SQLite), and KV.
- **Rationale**: Sub-millisecond KV reads buffer CoinGecko rate limits, Wrangler secrets cleanly isolate keys, and zero-cold-start edge routing keeps 3-second sparkline polls responsive.
- **Alternatives Considered**: Express/Fastify on VPS with Redis/Postgres (rejected: heavier ops footprint and violates blueprint architecture).

### 3. SIWS Nonce Storage & JWT Session Auth
- **Decision**: Store single-use SIWS nonces in Cloudflare KV under `nonce:<wallet>:<nonce>` with `expirationTtl: 300`, verify Base58 Ed25519 signatures with `tweetnacl`, delete the KV key immediately on verification, and issue `HS256` JWTs signed with `JWT_SECRET` using Web Crypto / `hono/jwt`.
- **Rationale**: KV TTL natively enforces the 300-second window without D1 cleanup jobs, and `hono/jwt` works natively in the Workers V8 runtime with zero Node polyfills.
- **Alternatives Considered**: Storing nonces in D1 (rejected: requires periodic pruning and adds unnecessary write load).

### 4. Idempotent Atomic Settlement Guard
- **Decision**: Before broadcasting any Vault payout/refund in `POST /api/blitz/settle/:betId`, perform a conditional D1 update (`UPDATE blitz_bets SET status = ? WHERE id = ? AND status = 'ACTIVE'` or claim a short-lived KV settlement lock `settle_lock:<betId>`) so concurrent settlement triggers (e.g., client timer + background cron) can never send duplicate SOL transfers.
- **Rationale**: Prevents race conditions where two simultaneous settle calls both see `status = 'ACTIVE'` and double-pay from the Vault.
- **Alternatives Considered**: Read-then-write without lock (rejected: vulnerable to double-spend on retries).

### 5. Scoring & MWA-Signed Leaderboard Reconciliation
- **Decision**: Standardize base points at `100` for a Live Blitz win and `50` for a Blind Arcade correct guess, multiplied by `2` when `has_seeker_sgt = 1` (or Devnet debug override is active). Authenticated Arcade guesses credit points immediately and mark `credited = 1`; guest Arcade rounds (played before connecting a wallet) remain `credited = 0` until the player signs their session round IDs via MWA and calls `POST /api/leaderboard/submit`, which verifies the Ed25519 signature, credits only valid uncredited rounds, and purges the `leaderboard:top50` KV key.
- **Rationale**: Preserves instant <5s guest playability in Mode B while still supporting verifiable MWA-signed leaderboard submission at session end without double-counting points.

### 6. SGT / SKR Detection & Devnet Debug Override
- **Decision**: Query Solana RPC (`getParsedTokenAccountsByOwner`) for configured SGT / SKR mint addresses during `/api/auth/verify`. In `ENVIRONMENT=development` (Devnet), accept an explicit optional debug flag (or client-side Devnet toggle persisted in app state and passed during Devnet auth/betting) to simulate `has_seeker_sgt = 1` for emulator judges.
- **Rationale**: Mainnet SGT NFTs do not exist on freshly generated Devnet Fake Wallets; a gated Devnet override guarantees evaluators can verify the 2x multiplier, Seeker badge, and complimentary X-Ray analysis.

### 7. Backgrounded Blitz Settlement & Push Notifications
- **Decision**: Expose `POST /api/auth/push-token` (JWT-protected) to save the user's Expo Push Token on `users.expo_push_token`. When a Blitz bet settles (either via client `POST /api/blitz/settle/:betId` or a 1-minute Cloudflare Cron Trigger sweeping expired `ACTIVE` bets) or when feed refreshes detect `|price_change_5m| > 15`, dispatch an Expo Push Notification via `https://exp.host/--/api/v2/push/send`.
- **Rationale**: Ensures backgrounded users still receive timely settlement and volatility notifications even if the mobile JS timer is suspended by Android.

### 8. Package Management & Workspace Setup
- **Decision**: Use a root `package.json` with workspaces coordinating `apps/api` and `apps/mobile`, scaffolding `apps/mobile` via `npx solana-mobile@latest create` and `apps/api` via `npm create hono@latest` as mandated by the blueprint.
- **Rationale**: Keeps Expo/Metro native resolution clean while providing unified root scripts for linting, typechecking, and security audits.

### 9. Anime Pirate Visual System & Wire-Protocol Separation
- **Decision**: Apply a bold shonen **anime pirate** visual theme across `apps/mobile` (Deep Abyssal Sea `#0B1020`, Pirate Hull `#161E35`, Weathered Parchment `#F4E4BC`, Treasure Gold `#FFB800`, Sea-Devil Emerald `#00E5A0`, Kraken Crimson `#FF3358`, Seeker Haki Violet `#9945FF`, crisp cel-shaded ink borders, wanted-poster token cards, nautical compass countdown ring, Spyglass X-Ray security drawer, and Grand Line Bounty Board leaderboard) while keeping all backend API payloads and SPL Memo strings strictly on canonical `'PUMP'` / `'DUMP'` enums.
- **Rationale**: Delivers a distinctive, memorable visual identity suited for an arcade prediction game without breaking API contracts, SPL Memo verification, or CoinGecko brand attribution compliance.
- **Alternatives Considered**: Generic dark fintech/cyber theme (rejected per user preference for anime pirate styling).

## Risks / Trade-offs

- **[Devnet RPC confirmation latency right after MWA broadcast]** → Client waits for transaction signature submission and `/api/blitz/bet` retries `getParsedTransaction` (with `commitment: 'confirmed'`, `maxSupportedTransactionVersion: 0`) up to 5 times with backoff before returning `400`.
- **[CoinGecko Pro API rate limits or transient timeouts]** → Tiered KV cache (3s/30s/300s/600s) + stale-serve up to 120s for trending pools + pre-cached seed pool list for Blind Chart Arcade guarantees uninterrupted demos.
- **[Devnet Vault SOL depletion]** → Log Vault balance warnings when below `1 SOL` and document a one-command Devnet airdrop refill in `README.md`.
- **[React Native Web3.js crypto/Buffer runtime crashes]** → Import `react-native-get-random-values` and polyfill `global.Buffer` at the top of `apps/mobile/index.js` before any `@solana/web3.js` import, and verify on a clean Android API 34 emulator release APK.
- **[Cloudflare Workers `@solana/web3.js` bundle compatibility]** → Enable `nodejs_compat` compatibility flag in `apps/api/wrangler.toml` so `@solana/web3.js` and `Buffer` run cleanly in Workers.

## Migration / Deployment Plan

1. Provision Cloudflare D1 (`wrangler d1 create rugrush-db`) and KV namespace (`wrangler kv namespace create CACHE`), binding both in `apps/api/wrangler.toml`.
2. Apply `apps/api/migrations/0001_init.sql` locally (`--local`) and to remote D1 (`--remote`).
3. Set Wrangler secrets (`COINGECKO_API_KEY`, `VAULT_PRIVATE_KEY`, `JWT_SECRET`) via `wrangler secret put` (and `.dev.vars` locally, gitignored).
4. Configure `apps/mobile` API base URL pointing to the deployed/local Workers gateway (never embedding secrets).
5. Run security audit (`grep -rnw 'apps/mobile/' -e 'COINGECKO' -e 'PRIVATE_KEY' -e 'SECRET'`), execute `npx expo prebuild --platform android` and `./gradlew assembleRelease`, and verify `app-release.apk` end-to-end on a clean Android API 34 emulator with Solana Mobile Fake Wallet.
