# RugRush

> **Swipe Memecoins. Dodge Rugs. Claim the Grand Line Bounty.**

RugRush is a native Android crypto prediction arcade built for **Solana Mobile / Seeker** (`apps/mobile`) backed by an edge **Cloudflare Workers + Hono + D1 + KV** API (`apps/api`) and **CoinGecko Pro On-Chain** market telemetry.

---

## Table of Contents

1. [Overview & Dual-Mode Gameplay](#overview--dual-mode-gameplay)
2. [Architecture & Monorepo Structure](#architecture--monorepo-structure)
3. [CoinGecko On-Chain Usage, Caching & Attribution](#coingecko-on-chain-usage-caching--attribution)
4. [Solana Mobile & Seeker Features](#solana-mobile--seeker-features)
5. [Security Boundary](#security-boundary)
6. [Local Setup](#local-setup)
7. [Verification & Release APK Commands](#verification--release-apk-commands)

---

## Overview & Dual-Mode Gameplay

RugRush uses an **anime pirate** cel-shaded UI (`#0B1020` Abyssal Sea, `#161E35` Pirate Hull, `#F4E4BC` Parchment, `#FFB800` Treasure Gold, `#00E5A0` Sea-Devil Emerald, `#FF3358` Kraken Crimson, `#9945FF` Seeker Haki Violet) while keeping all REST payloads and on-chain SPL Memo payloads strictly canonical (`PUMP` / `DUMP`, `ACTIVE` / `WON` / `LOST` / `TIE`).

### Mode A — Live 60s Blitz (`BlitzScreen`)
- Swipe a cel-shaded wanted-poster token card **RIGHT (`PUMP`)** or **LEFT (`DUMP`)** (or tap quick action buttons) to wager **0.05 SOL** (`50_000_000` lamports) on Solana Devnet via Mobile Wallet Adapter (MWA).
- Displays CoinGecko on-chain telemetry: live USD price, 5m `%` change, pool liquidity, 5m buys vs. sells, Top-10 holder concentration, and Solana Mint / Freeze authority revocation badges.
- Polls live token price every **3s** on a live sparkline chart during the 60-second countdown with final-5s heartbeat haptics.
- Automatically settles against live CoinGecko spot pricing (`<= 2s` timeout, bypassing KV cache):
  - **WIN**: Vault sends **0.095 SOL** (`95_000_000` lamports) + `100 × multiplier` bounty points and increments streak.
  - **TIE**: Vault refunds **0.05 SOL** (`50_000_000` lamports); streak unchanged.
  - **LOSS**: Streak resets to `0`.
- **Shake-to-Skip**: Shake the phone (accelerometer X/Y threshold + 1s debounce) to cycle to the next trending pool without placing a wager.

### Mode B — Blind Chart Arcade (`ArcadeScreen`)
- Fetches **30 anonymized OHLCV candles** (`1m` or `15m`) with token identity and real Unix timestamps stripped server-side.
- Gives players a **10-second** nautical compass timer to predict whether hidden **Candle 31** closes `PUMP` (above Candle 30) or `DUMP` (below Candle 30).
- Animates a wanted-poster identity & `%` delta reveal (`+50 × multiplier` points per correct call).
- Works both **signed-in** (live D1 credit) and **as a guest** (tracks `uncreditedRoundIds` locally and reconciles them onto the leaderboard later with a single MWA Ed25519 signature).

### Grand Line Bounty Board (`LeaderboardScreen`)
- Displays the Top 50 players ranked by `total_points` (`60s` KV cache, invalidated on every score mutation), Seeker SGT `2X` badges, win/loss records, best streaks, and a pinned caller rank card.

---

## Architecture & Monorepo Structure

```
+-----------------------------------------------------------------------+
|  apps/mobile  (Expo React Native 0.88.0 + TypeScript + Android Native)|
|  - MWA 2.0 SIWS Auth & 0.05 SOL + SPL Memo Transactions               |
|  - Reanimated / Gesture Handler Swipe Physics, Haptics, Accelerometer |
|  - Encrypted JWT storage (expo-secure-store)                          |
+-----------------------------------+-----------------------------------+
                                    | HTTPS / JSON (Bearer JWT)
                                    v
+-----------------------------------------------------------------------+
|  apps/api  (Cloudflare Workers + Hono + TypeScript)                   |
|  - Routes: /api/auth/*, /api/blitz/*, /api/arcade/*, /api/leaderboard |
|  - Cron Trigger (* * * * *): settles expired ACTIVE Blitz wagers      |
|  - Bindings: D1 (DB: rugrush-db), KV (CACHE)                          |
+------------------+----------------------------------+-----------------+
                   | x-cg-pro-api-key (Workers Secret) | @solana/web3.js
                   v                                  v
+----------------------------------+  +---------------------------------+
|  CoinGecko Pro On-Chain API      |  |  Solana Devnet RPC & Vault      |
|  pro-api.coingecko.com/api/v3    |  |  - getParsedTransaction verify  |
|  - trending_pools, token info,   |  |  - SPL & Token-2022 SGT checks  |
|    token_price, pool ohlcv       |  |  - Vault 0.095 / 0.05 SOL send  |
+----------------------------------+  +---------------------------------+
                   |
                   v
+----------------------------------+
|  Expo Push API                   |
|  exp.host/--/api/v2/push/send    |
|  - Blitz settlement & >15% 5m    |
|    volatility alerts             |
+----------------------------------+
```

### Repository Layout

```
.
├── package.json                                  # Root npm workspaces & scripts
├── .env.example                                  # Non-sensitive env template
├── README.md
├── apps/
│   ├── api/                                      # Cloudflare Workers Hono backend
│   │   ├── wrangler.toml                         # DB (rugrush-db), CACHE KV, cron trigger
│   │   ├── migrations/0001_init.sql              # users, blitz_bets, arcade_rounds + indexes
│   │   ├── src/
│   │   │   ├── index.ts                          # Hono app, CORS, routes, scheduled() sweep
│   │   │   ├── types.ts                          # Bindings, DTOs, D1 row types
│   │   │   ├── middleware/auth.ts                # HS256 JWT verification (requireAuth/optionalAuth)
│   │   │   ├── routes/{auth,blitz,arcade,leaderboard}.ts
│   │   │   └── services/{coingecko,solana,notifications}.ts
│   │   └── tests/                                # Vitest unit & route suites
│   └── mobile/                                   # Expo React Native Android app
│       ├── index.js                              # Loads ./polyfill before registerRootComponent(App)
│       ├── polyfill.js                           # react-native-get-random-values, Buffer, quick-crypto
│       ├── metro.config.js                       # Buffer resolver & isolated Metro cache
│       ├── app.json                              # com.rugrush.app Android config & Expo plugins
│       ├── android/                              # Generated via expo prebuild --platform android
│       ├── src/
│       │   ├── App.tsx                           # Tab navigation & MwaAuthProvider
│       │   ├── config/env.ts                     # EXPO_PUBLIC_* & Solana constants
│       │   ├── theme/pirateTheme.ts              # Anime pirate cel-shaded design tokens
│       │   ├── services/apiClient.ts             # Typed REST client + SecureStore JWT injection
│       │   ├── hooks/{useMwaAuth,useBlitzBet,useShakeToSkip}.ts
│       │   ├── components/{CoinGeckoAttribution,LiveChart,CountdownOverlay,SwipeCard}.tsx
│       │   └── screens/{ConnectScreen,BlitzScreen,ArcadeScreen,LeaderboardScreen}.tsx
│       └── __tests__/                            # Vitest mobile client & gameplay unit tests
└── openspec/changes/build-rugrush-mvp/           # OpenSpec proposal, design, specs & tasks
```

---

## CoinGecko On-Chain Usage, Caching & Attribution

All CoinGecko requests run **server-side** in `apps/api/src/services/coingecko.ts` against `https://pro-api.coingecko.com/api/v3` using the `x-cg-pro-api-key` header.

| Purpose | CoinGecko Pro On-Chain Endpoint | KV Cache Key & TTL | Fallback / Resilience |
|---|---|---|---|
| Blitz Trending Feed | `GET /onchain/networks/solana/trending_pools?include=base_token` | `cg:trending_pools:solana` (`30s`) | Serves `cg:trending_pools:solana:stale` (`120s` TTL) on HTTP `200` if upstream fails |
| Token Rug-Safety Info | `GET /onchain/networks/solana/tokens/{address}/info` | `cg:token_info:solana:<token_address>` (`300s`) | Defaults authorities to `false`, preserves last known Top-10 holder `%` |
| Live Blitz Sparkline | `GET /onchain/simple/networks/solana/token_price/{addresses}` | `cg:price:solana:<token_address>` (`3s`) | `1000ms` retry on transient failure |
| Blitz Settlement Spot | `GET /onchain/simple/networks/solana/token_price/{addresses}` | **Bypassed** (no KV read) | Strict max `2s` timeout; returns `502`/`503` and leaves bet `ACTIVE` for retry/cron |
| Blind Chart OHLCV | `GET /onchain/networks/solana/pools/{pool}/ohlcv/minute?limit=40` (`&aggregate=15` for `15m`) | `cg:ohlcv:solana:<pool_address>:<timeframe>` (`600s`) | Falls back to pre-cached alternate seed pools or deterministic static seed-pool candles |

### Mandatory UI Attribution
`apps/mobile/src/components/CoinGeckoAttribution.tsx` renders:
- Visible text: **`Market data powered by CoinGecko`**
- Inline SVG CoinGecko brand mark
- Tappable outbound link to `https://www.coingecko.com` via `Linking.openURL`

Mounted on **`BlitzScreen`**, **`ArcadeScreen`**, and inside the **Spyglass X-Ray** security drawer modal.

---

## Solana Mobile & Seeker Features

- **MWA 2.0 SIWS Ed25519 Authentication (`useMwaAuth.ts`, `routes/auth.ts`)**:
  - `POST /api/auth/nonce` issues a single-use `300s` nonce in KV (`nonce:<wallet>:<nonce>`).
  - Wallet signs `` `Sign in to RugRush Arcade: ${nonce}` `` via MWA `signMessages`; `POST /api/auth/verify` verifies the 64-byte Ed25519 signature with `tweetnacl`, consumes the nonce, and returns an `HS256` JWT persisted in `expo-secure-store`.
- **On-Chain Devnet Wager & SPL Memo (`useBlitzBet.ts`, `services/solana.ts`)**:
  - Builds a Solana transaction containing `SystemProgram.transfer` (`50_000_000` lamports = `0.05 SOL` to `VAULT_PUBLIC_KEY`) + an SPL Memo (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) instruction with UTF-8 payload `` `blitz:${token_address}:${direction}` ``.
  - Signs & broadcasts via MWA `signAndSendTransactions`, then `POST /api/blitz/bet` verifies the confirmed transaction on Devnet RPC (`getParsedTransaction` with `maxSupportedTransactionVersion: 0`) and guards against replay via `bet_tx_sig UNIQUE`.
- **Automated Vault Settlement (`routes/blitz.ts`, `index.ts`)**:
  - Protected by KV `settle_lock:<betId>` (`60s` TTL) + atomic D1 `WHERE id = ? AND status = 'ACTIVE'` update before broadcasting Vault transfers (`0.095 SOL` win / `0.05 SOL` tie refund).
  - Also runs every minute via Cloudflare Workers `[triggers] crons = ["* * * * *"]` (`settleExpiredBets`).
- **Seeker Genesis Token (SGT / SKR) Perks**:
  - Backend inspects both `TOKEN_PROGRAM_ID` (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`) and `TOKEN_2022_PROGRAM_ID` (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`) including `tokenGroupMember` extensions.
  - Grants **2x bounty points** across Blitz & Arcade and unlocks 1 complimentary **Spyglass X-Ray** token security scan per session.
  - Includes a **Devnet SGT Debug Override** switch on `ConnectScreen` backed by `POST /api/auth/debug-sgt` (strictly disabled with `403` when `ENVIRONMENT === 'production'`).
- **Devnet Treasury Airdrop Helper**:
  - `ConnectScreen` includes a **Request Devnet Airdrop (1 SOL)** button using `connection.requestAirdrop(..., 1_000_000_000)` with friendly `429` rate-limit guidance.
- **Native Feedback & Push Notifications**:
  - **Differentiated Haptics** (`expo-haptics`): medium impact when crossing the swipe threshold, heavy heartbeat every second during the final 5s of Blitz, and success/warning/error notification feedback on settlement/reveal.
  - **Shake-to-Skip** (`useShakeToSkip.ts`): `expo-sensors` accelerometer listener with `1.75g` X/Y magnitude / `1.25g` delta threshold and `1000ms` debounce.
  - **Expo Push Notifications** (`services/notifications.ts`): dispatches `https://exp.host/--/api/v2/push/send` alerts for Blitz settlements and `> 15%` 5m volatility surges (with `300s` `volatility_alert:<token_address>` KV cooldown). Best-effort client registration ensures missing Firebase/`google-services.json` on emulator builds never blocks MWA login.

---

## Security Boundary

- **Zero secrets in `apps/mobile/` or git history**:
  - `COINGECKO_API_KEY`, `VAULT_PRIVATE_KEY`, and `JWT_SECRET` live exclusively in Cloudflare Workers secrets (`apps/api/.dev.vars` locally, `wrangler secret put` in production).
  - `apps/mobile/` uses only public config: `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SOLANA_RPC_URL`, and `EXPO_PUBLIC_VAULT_PUBLIC_KEY`.
  - `.gitignore` excludes `.env`, `.env.*` (except `!.env.example`), `.dev.vars`, `.wrangler/`, and Android keystores (`*.jks`, `*.keystore`).

---

## Local Setup

### 1. Install Monorepo Dependencies

```bash
npm install
```

### 2. Configure Backend Secrets (`apps/api/.dev.vars`) & Local D1 Database

Create `apps/api/.dev.vars` (gitignored):

```dotenv
COINGECKO_API_KEY=your_coingecko_pro_api_key
VAULT_PRIVATE_KEY=your_devnet_vault_base58_or_64_byte_json_array
JWT_SECRET=replace_with_a_long_random_secret
```

Update `VAULT_PUBLIC_KEY` (and optional `SGT_MINT_ADDRESSES`) in `apps/api/wrangler.toml` `[vars]` to match your Devnet Vault public key, then initialize the local D1 schema and start Wrangler:

```bash
cd apps/api
npx wrangler d1 execute rugrush-db --local --file=./migrations/0001_init.sql
npm run dev
```

Or from the repo root:

```bash
npm run dev:api
```

### 3. Configure Mobile Public Env (`apps/mobile/.env`)

Copy the mobile public variables from `.env.example` into `apps/mobile/.env` (use `http://10.0.2.2:8787` when running on an Android emulator so it reaches the host machine's Wrangler dev server):

```dotenv
EXPO_PUBLIC_API_URL=http://10.0.2.2:8787
EXPO_PUBLIC_SOLANA_RPC_URL=https://api.devnet.solana.com
EXPO_PUBLIC_VAULT_PUBLIC_KEY=11111111111111111111111111111111
```

Start the Metro bundler when developing with Expo:

```bash
npm run dev:mobile
```

---

## Verification & Release APK Commands

### 1. Backend Tests, Typecheck, D1 Migration & Worker Dry-Run

```bash
cd apps/api && npm test
cd apps/api && npx tsc --noEmit && npx wrangler d1 execute rugrush-db --local --file=./migrations/0001_init.sql && npx wrangler deploy --dry-run --outdir dist
```

### 2. Mobile Typecheck & Unit Tests

```bash
cd apps/mobile && npx tsc --noEmit && npm test
```

*(Or run both workspaces from root with `npm run typecheck && npm test`.)*

### 3. Secret Audit (Zero Tolerance)

```bash
grep -rnw 'apps/mobile/' -e 'COINGECKO' -e 'PRIVATE_KEY' -e 'SECRET'
git log -p -S 'COINGECKO_API_KEY'
git log -p -S 'VAULT_PRIVATE_KEY'
```

### 4. Android Prebuild & Release APK Build

```bash
cd apps/mobile
npx expo prebuild --platform android --non-interactive
cd android
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="/Users/maverick/Library/Android/sdk"
./gradlew assembleRelease
```

The release APK is emitted at:
`apps/mobile/android/app/build/outputs/apk/release/app-release.apk`

### 5. Android API 34 Emulator & Solana Mobile Fake Wallet Verification

Once an Android API 34 emulator (`adb devices`) with the Solana Mobile Fake Wallet APK is booted alongside a running `apps/api` server (`COINGECKO_API_KEY` + funded Devnet `VAULT_PRIVATE_KEY`):

```bash
adb install -r apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

Verify end-to-end on device:
1. **Connect tab (`Crew`)**: Connect Wallet via MWA SIWS, toggle **Devnet SGT Debug Override**, and tap **Request Devnet Airdrop (1 SOL)**.
2. **Arcade tab (`Arcade`)**: Predict Candle 31 within the 10-second timer, verify the wanted-poster identity & `%` delta reveal, and test MWA-signed leaderboard reconciliation for guest rounds.
3. **Blitz tab (`Blitz`)**: Open the complimentary **Spyglass X-Ray** drawer, test shake-to-skip, swipe **PUMP** / **DUMP** to send the `0.05 SOL` + SPL Memo Devnet wager, observe 3s sparkline updates + final-5s heartbeat haptics, and verify automated Vault settlement (`0.095 SOL` win / `0.05 SOL` tie refund).
4. **Bounties tab (`Bounties`)**: Confirm Top-50 ranking, Seeker `SGT 2X` badge, and pinned caller rank card.
