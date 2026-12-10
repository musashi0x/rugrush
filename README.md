# RugRush

> **Swipe Memecoins. Dodge Rugs. Claim the Grand Line Bounty.**

RugRush is a native Android crypto prediction arcade built for **Solana Mobile / Seeker** (`apps/mobile`) backed by an edge **Cloudflare Workers + Hono + D1 + KV** API (`apps/api`) and **CoinGecko Pro On-Chain** market telemetry.

**Call PUMP or DUMP on a trending Solana token, stake 0.05 Devnet SOL from your wallet, and get paid on-chain 60 seconds later.**

**Download the APK:** <https://github.com/musashi0x/rugrush/releases/latest> (published with the first release) · built for the *Long Tail: Seeker Mobile Apps with CoinGecko Data* hackathon

| Blind Chart Arcade | Blitz: the wanted poster | Blitz: a live round | Settlement |
|---|---|---|---|
| ![Arcade: thirty candles and a fogged candle 31](docs/screenshots/arcade.png) | ![Blitz poster with CoinGecko on-chain data](docs/screenshots/blitz-poster.png) | ![A live 60-second Blitz round](docs/screenshots/blitz-round.png) | ![Settlement scroll with the payout confirmed on Devnet](docs/screenshots/settlement.png) |

### Try it in two minutes (judges)

1. Install the APK on an Android phone or emulator. On a Seeker, sign-in goes through Seeker Connect; anywhere else install any Mobile Wallet Adapter wallet set to **Devnet** (on an emulator, the Solana Mobile *Fake Wallet*).
2. **Arcade needs nothing:** open the app and call candle 31. No wallet, no SOL.
3. **Blitz needs 0.05 Devnet SOL per round:** tap *Crew*, connect, copy your address into <https://faucet.solana.com>, then swipe a poster. The result and the payout arrive after 60 seconds.

### Built during Long Tail

Every commit in this repository dates from 9 December 2026 onward (`git log --reverse --format='%ad %s' --date=short | head`). The mobile app was scaffolded with `npx solana-mobile@latest create` in commit `d08ce5d`.

---

## Table of Contents

1. [Overview & Dual-Mode Gameplay](#overview--dual-mode-gameplay)
2. [Architecture & Monorepo Structure](#architecture--monorepo-structure)
3. [How CoinGecko API is used](#how-coingecko-api-is-used)
4. [How Solana Mobile is used](#how-solana-mobile-is-used)
5. [Security Boundary](#security-boundary)
6. [Local Setup](#local-setup)
7. [Verification & Release APK Commands](#verification--release-apk-commands)
8. [Art Assets](#art-assets)
9. [Known Limitations](#known-limitations)

---

## Overview & Dual-Mode Gameplay

RugRush uses an **anime pirate** cel-shaded UI (`#0B1020` Abyssal Sea, `#161E35` Pirate Hull, `#F4E4BC` Parchment, `#FFB800` Treasure Gold, `#00E5A0` Sea-Devil Emerald, `#FF3358` Kraken Crimson, `#9945FF` Seeker Haki Violet) while keeping all REST payloads and on-chain SPL Memo payloads strictly canonical (`PUMP` / `DUMP`, `ACTIVE` / `WON` / `LOST` / `TIE`).

### Mode A — Live 60s Blitz (`BlitzScreen`)
- Swipe a cel-shaded wanted-poster token card **RIGHT (`PUMP`)** or **LEFT (`DUMP`)** (or tap quick action buttons) to wager **0.05 SOL** (`50_000_000` lamports) on Solana Devnet via Mobile Wallet Adapter (MWA).
- Displays CoinGecko on-chain telemetry: live USD price, 5m `%` change, pool liquidity, 5m buys vs. sells, Top-10 holder concentration, and Solana Mint / Freeze authority revocation badges.
- Polls live token price every **3s** on a live sparkline chart during the 60-second countdown with final-5s heartbeat haptics. The countdown runs on **server time** (every API response carries `server_time`), so a phone with a wrong clock still sees a true 60s round.
- Settles **server-side at the moment the round expires** (Durable Object alarm, no client call needed) against live CoinGecko spot pricing (`<= 2s` timeout, bypassing KV cache):
  - **WIN**: Vault sends **0.095 SOL** (`95_000_000` lamports) + `100 × multiplier` bounty points and increments streak.
  - **TIE**: Vault refunds **0.05 SOL** (`50_000_000` lamports); streak unchanged.
  - **LOSS**: Streak resets to `0`.
- The result is shown immediately; the payout line on the settlement scroll moves from *on its way* to *confirmed on Devnet* (`payout_state`: `SENT` → `CONFIRMED`).
- A wager whose transaction landed but could not be registered (network drop, app killed) is kept in `expo-secure-store` and re-submitted with the same signature until the server accepts it — the stake is never silently lost.
- **Shake-to-Skip**: Shake the phone (accelerometer X/Y threshold + 1s debounce) to cycle to the next trending pool without placing a wager.

### Mode B — Blind Chart Arcade (`ArcadeScreen`)
- Fetches **30 anonymized OHLCV candles** (`1m` or `15m`) with token identity and real Unix timestamps stripped server-side.
- Gives players a **10-second** nautical compass timer to predict whether hidden **Candle 31** closes `PUMP` (above Candle 30) or `DUMP` (below Candle 30). The deadline is enforced by the server (10s + 5s network grace; later guesses get `410`).
- Candle 31 never leaves the server before the guess: each round is a random 31-candle window cut from a longer series, with prices rebased so the window cannot be matched against a public chart.
- Animates a wanted-poster identity & `%` delta reveal (`+50 × multiplier` points per correct call).
- Works both **signed-in** (live D1 credit) and **as a guest**: guest rounds share a server-issued `session_id`, and one MWA Ed25519 signature later credits the **whole session** — wins and losses, in order — so winning rounds cannot be cherry-picked.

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
|  - Durable Object BetSettler: alarm settles each bet at its expiry    |
|  - Cron Trigger (* * * * *): fallback sweep + payout reconciliation   |
|  - Bindings: D1 (DB: rugrush-db), KV (CACHE), DO (SETTLER)            |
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
│   │   ├── wrangler.toml                         # DB (rugrush-db), CACHE KV, SETTLER DO, cron trigger
│   │   ├── .dev.vars.example                     # Template for local secrets (.dev.vars is gitignored)
│   │   ├── migrations/0001_init.sql              # users, blitz_bets, arcade_rounds + indexes
│   │   ├── migrations/0002_payout_state_and_arcade_sessions.sql
│   │   ├── src/
│   │   │   ├── index.ts                          # Hono app, CORS, routes, scheduled() sweep
│   │   │   ├── settler.ts                        # BetSettler Durable Object (settle at expiry)
│   │   │   ├── types.ts                          # Bindings, DTOs, D1 row types
│   │   │   ├── middleware/auth.ts                # HS256 JWT verification (requireAuth/optionalAuth)
│   │   │   ├── routes/{auth,blitz,arcade,leaderboard}.ts
│   │   │   ├── routes/site.ts                    # Public landing page, /privacy and /terms
│   │   │   └── services/{coingecko,solana,notifications}.ts
│   │   └── tests/                                # Vitest unit & route suites
│   └── mobile/                                   # Expo React Native Android app
│       ├── index.js                              # Loads ./polyfill before registerRootComponent(App)
│       ├── polyfill.js                           # react-native-get-random-values, Buffer, quick-crypto
│       ├── metro.config.js                       # Buffer resolver & isolated Metro cache
│       ├── app.json                              # com.rugrush.app Android config & Expo plugins
│       ├── android/                              # Generated via expo prebuild --platform android
│       ├── assets/art/                           # Procedurally drawn textures; sprites/ holds the animation sheets
│       ├── assets/fonts/                         # Alfa Slab One, Barlow, Barlow Condensed (OFL)
│       ├── art-src/                              # Python generators for assets/art (see Art Assets)
│       ├── src/
│       │   ├── App.tsx                           # Tab navigation, wave-wipe transition & MwaAuthProvider
│       │   ├── config/env.ts                     # EXPO_PUBLIC_* & Solana constants
│       │   ├── theme/pirateTheme.ts              # Anime pirate cel-shaded design tokens
│       │   ├── services/apiClient.ts             # Typed REST client, timeouts, SecureStore JWT injection
│       │   ├── services/serverClock.ts           # Device-vs-server clock offset for countdowns
│       │   ├── services/solanaRpc.ts             # Shared Connection, balance, HTTP signature polling
│       │   ├── services/errors.ts                # Player-facing error messages, timeouts
│       │   ├── services/{blitzSession,arcadeSession}.ts  # Persisted pending wager / round / guest session
│       │   ├── hooks/{useMwaAuth,useBlitzBet,useShakeToSkip}.ts
│       │   ├── components/{CoinGeckoAttribution,SwipeCard,FuseTimer,TabBar}.tsx
│       │   ├── components/charts/                # PriceVoyage (live round), SealedCandles (arcade), chartData
│       │   ├── components/ui/                    # ChunkyButton, DuelBar, ScreenHeader, LedgerRow
│       │   ├── components/{IntroScene.tsx,introSequence.ts}  # Opening sequence and its state machine
│       │   ├── components/art/                   # Sprite player, sprites.ts manifest, ScrollCard, WaveWipe, Tiled
│       │   ├── navigation/stage.ts               # Which screen fills the stage (Crew without a wallet is sign-in)
│       │   └── screens/{LoginScreen,ConnectScreen,BlitzScreen,ArcadeScreen,LeaderboardScreen}.tsx
│       └── __tests__/                            # Vitest mobile client, gameplay & resilience unit tests
└── openspec/changes/build-rugrush-mvp/           # OpenSpec proposal, design, specs & tasks
```

---

## How CoinGecko API is used

All CoinGecko requests run **server-side** in `apps/api/src/services/coingecko.ts` against `https://pro-api.coingecko.com/api/v3` using the `x-cg-pro-api-key` header.

| Purpose | CoinGecko Pro On-Chain Endpoint | KV Cache Key & TTL | Fallback / Resilience |
|---|---|---|---|
| Blitz Trending Feed | `GET /onchain/networks/solana/trending_pools?include=base_token` | `cg:trending_pools:solana` (`30s`) | Serves `cg:trending_pools:solana:stale` (`120s` TTL) on HTTP `200` if upstream fails |
| Token Rug-Safety Info | `GET /onchain/networks/solana/tokens/{address}/info` | `cg:token_info:solana:<token_address>` (`300s`) | Defaults authorities to `false`, preserves last known Top-10 holder `%` |
| Live Blitz Sparkline | `GET /onchain/simple/networks/solana/token_price/{addresses}` | `cg:price:solana:<token_address>` (`3s`) | `1000ms` retry on transient failure |
| Blitz Settlement Spot | `GET /onchain/simple/networks/solana/token_price/{addresses}` | **Bypassed** (no KV read) | Strict max `2s` timeout; returns `502`/`503` and leaves bet `ACTIVE` for retry/cron |
| Blind Chart OHLCV | `GET /onchain/networks/solana/pools/{pool}/ohlcv/minute?limit=1000` (`&aggregate=15` for `15m`) | `cg:ohlcv:solana:<pool_address>:<timeframe>` (`600s`) | At most 2 upstream attempts (5s budget) per round, then KV-cached alternate seed pools, then synthetic candles — an outage never stalls a round |

### Mandatory UI Attribution
`apps/mobile/src/components/CoinGeckoAttribution.tsx` renders:
- Visible text: **`Market data powered by CoinGecko`**
- Inline SVG CoinGecko brand mark
- Tappable outbound link to `https://www.coingecko.com` via `Linking.openURL`

Mounted on **`BlitzScreen`**, **`ArcadeScreen`**, and inside the **Spyglass X-Ray** security drawer modal.

---

## How Solana Mobile is used

- **Scaffold**: the app started from the official template (`npx solana-mobile@latest create`, commit `d08ce5d`): Expo, React Native and the Mobile Wallet Adapter libraries.
- **Sign In With Solana, one prompt (`useMwaAuth.ts`, `services/wallet/`, `routes/auth.ts`, `services/siws.ts`)**:
  - `POST /api/auth/nonce` returns a single-use `300s` nonce and a ready `sign_in_payload` (domain, statement *"Sign in to RugRush. This does not move any funds."*, nonce, issue and expiry time). The app requests it **before** opening the wallet, so the wallet visit is a single step.
  - The wallet receives that payload in `authorize({ sign_in_payload })` and shows its native sign-in screen: connect and sign in are **one approval**, not two. A wallet without sign-in support signs the same text as a message instead (the MWA library's fallback), and the server accepts both.
  - `POST /api/auth/verify` checks the signed message with `verifySignIn` from `@solana/wallet-standard-util`: the signature, that the message is the one this server issued (domain `SIWS_DOMAIN`, nonce, statement), and that it has not expired. The nonce is consumed and an `HS256` JWT is returned and kept in `expo-secure-store`.
  - The wallet step has a 90s timeout and a cancel link, so an unanswered prompt cannot hang the sign-in.
- **Seeker Connect on a Seeker, Mobile Wallet Adapter everywhere else (`services/wallet/transport.ts`)**:
  - At start the app asks `SeekerConnect.walletAvailability()`. On a certified device (`'certified'`) sign-in, message signing and wager signing go through the **Seeker Connect** native SDK and the sign-in screen shows the official `SeekerConnectButton`; on any other device, or if the check fails, the same calls go through **MWA**. Both sit behind one `WalletTransport` interface, so the game code does not know which one it is talking to.
  - **The authorization is remembered**: the wallet's `auth_token` is stored in `expo-secure-store` and reused, so a wager opens straight on *Sign → Send* with no second authorize prompt. If the wallet comes back with a different account than the one signed in, the wager is refused before anything is signed.
- **`.skr` names (`services/skrName.ts`)**: at sign-in the server resolves the wallet's primary `.skr` name with `@solana-mobile/skr-domain` (cached `6h` in KV, 2s budget so a slow RPC never delays sign-in). It is shown as the player's name on the Crew poster and the bounty board, with the wallet address still printed underneath: a name is a label, not proof of who someone is.
- **On-Chain Devnet Wager & SPL Memo (`useBlitzBet.ts`, `services/solana.ts`)**:
  - Builds a Solana transaction containing `SystemProgram.transfer` (`50_000_000` lamports = `0.05 SOL` to `VAULT_PUBLIC_KEY`) + an SPL Memo (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) instruction with UTF-8 payload `` `blitz:${token_address}:${direction}` ``.
  - Signs & broadcasts via MWA `signAndSendTransactions`, stores the signature in `expo-secure-store`, waits for confirmation by **HTTP polling** `getSignatureStatuses` (no WebSocket), then `POST /api/blitz/bet` verifies the confirmed transaction on Devnet RPC (`getParsedTransaction` with `maxSupportedTransactionVersion: 0`).
  - `POST /api/blitz/bet` is **idempotent** on `bet_tx_sig`: a retry from the same wallet returns the existing bet (`200`, `replayed: true`); the same signature from another wallet is rejected (`409`).
- **Automated Vault Settlement (`routes/blitz.ts`, `index.ts`)**:
  - Each bet schedules a `BetSettler` Durable Object alarm for its `expires_at`, so settlement happens within a few seconds of expiry even if the app is closed. `POST /api/blitz/settle/:betId` returns the stored result (or `409` with `expires_at` / `server_time` while the round is still running).
  - **Exactly-once payout**: the payout transaction is signed, then its signature, raw bytes and `lastValidBlockHeight` are written to D1 together with the outcome in a single `UPDATE … WHERE status = 'ACTIVE'`, and only then broadcast. A crash or RPC timeout after that point re-broadcasts the *same* signed bytes; a new transaction is signed only once the first one has provably expired or failed.
  - The cron trigger (`* * * * *`) is the fallback: it settles anything the alarm missed, reconciles `SENT` payouts to `CONFIRMED`, and purges expired nonces.
- **Seeker Genesis Token (SGT / SKR) Perks**:
  - Backend inspects both `TOKEN_PROGRAM_ID` (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`) and `TOKEN_2022_PROGRAM_ID` (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`) including `tokenGroupMember` extensions.
  - Grants **2x bounty points** across Blitz & Arcade and unlocks 1 complimentary **Spyglass X-Ray** token security scan per session.
  - **One token, one player (`services/seekerClaims.ts`, table `sgt_claims`)**: each Genesis Token mint is recorded against the first wallet that signs in holding it, so passing one token between wallets does not multiply the perk. The check reads mainnet through `SGT_RPC_URL`; without it no perk is granted on-chain.
  - Includes a **Devnet SGT Debug Override** switch on `ConnectScreen` backed by `POST /api/auth/debug-sgt` (strictly disabled with `403` when `ENVIRONMENT === 'production'`).
- **Your data, deletable (`ConnectScreen` → *Delete my data*)**:
  - `DELETE /api/auth/account` removes the wallet's rows from `users`, `blitz_bets`, `arcade_rounds` and `sgt_claims` in one D1 transaction, clears the cached board, and signs the player out. It answers `409` while a round is `ACTIVE` or a payout is still `SENT`.
  - Only the signatures of the deleted wagers are kept (`spent_wager_sigs`, no wallet or outcome beside them), because `bet_tx_sig` uniqueness is what stops a settled wager from being registered and paid again.
  - The Worker serves the public pages a store listing needs: `/` (landing), `/privacy` (exactly what is stored and how to delete it) and `/terms`. The support link on them comes from the optional `SUPPORT_CONTACT` variable.
- **Devnet Balance & Faucet**:
  - `ConnectScreen` and the Blitz header show the wallet's Devnet SOL balance. `requestAirdrop` on the public RPC is almost always rate-limited, so the app links to the official faucet (`https://faucet.solana.com`) instead, and Blitz offers the same link when the balance cannot cover a wager.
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
npm ci
```

The repo is an npm workspace with a single root `package-lock.json`.

### 2. Configure Backend Secrets (`apps/api/.dev.vars`) & Local D1 Database

Copy the template and fill it in (`.dev.vars` is gitignored):

```bash
cd apps/api
cp .dev.vars.example .dev.vars
```

```dotenv
COINGECKO_API_KEY=your_coingecko_pro_api_key
VAULT_PRIVATE_KEY=your_devnet_vault_base58_or_64_byte_json_array
VAULT_PUBLIC_KEY=the_matching_public_key
JWT_SECRET=replace_with_a_long_random_secret
SOLANA_RPC_URL=https://solana-devnet.api.onfinality.io/public
ENVIRONMENT=development
```

- **Do not point `SOLANA_RPC_URL` at `https://api.devnet.solana.com`.** That endpoint answers `403` to every request carrying the `CF-Worker` header, which Cloudflare Workers — including local `wrangler dev` — always add. Use a Worker-friendly endpoint (the default above, or a keyed provider).
- `wrangler.toml` defaults `ENVIRONMENT` to `production`. Set `ENVIRONMENT=development` in `.dev.vars` to enable the local-only helpers (Devnet SGT debug override).
- `VAULT_PUBLIC_KEY` must match `VAULT_PRIVATE_KEY` and the mobile `EXPO_PUBLIC_VAULT_PUBLIC_KEY`. Fund the Vault with Devnet SOL so it can pay winners.

Apply the D1 migrations and start Wrangler (restart it after editing `.dev.vars`):

```bash
cd apps/api
npx wrangler d1 migrations apply rugrush-db --local
npm run dev
```

To exercise the cron sweep locally, run `npx wrangler dev --test-scheduled` and call `curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"`.

Or from the repo root:

```bash
npm run dev:api
```

### 3. Configure Mobile Public Env (`apps/mobile/.env`)

Copy the mobile public variables from `.env.example` into `apps/mobile/.env` (use `http://10.0.2.2:8787` when running on an Android emulator so it reaches the host machine's Wrangler dev server):

```dotenv
EXPO_PUBLIC_API_URL=http://10.0.2.2:8787
EXPO_PUBLIC_SOLANA_RPC_URL=https://api.devnet.solana.com
EXPO_PUBLIC_VAULT_PUBLIC_KEY=your_devnet_vault_public_key
```

`EXPO_PUBLIC_VAULT_PUBLIC_KEY` has no default: without it the app refuses to build a wager instead of sending SOL to a placeholder address. (The phone talks to the public Devnet RPC directly, which is fine — the `403` above only affects Workers.)

Start the Metro bundler when developing with Expo:

```bash
npm run dev:mobile
```

---

## Verification & Release APK Commands

### 1. Backend Tests, Typecheck, D1 Migration & Worker Dry-Run

```bash
cd apps/api && npm test
cd apps/api && npx tsc --noEmit && npx wrangler d1 migrations apply rugrush-db --local && npx wrangler deploy --dry-run --outdir dist
```

### 2. Mobile Typecheck, Lint & Unit Tests

```bash
cd apps/mobile && npx tsc --noEmit && npx eslint . && npm test
```

*(Or run both workspaces from root with `npm run typecheck && npm test`.)*

### 3. Secret Audit (Zero Tolerance)

```bash
grep -rnw 'apps/mobile/' -e 'COINGECKO' -e 'PRIVATE_KEY' -e 'SECRET'
git log -p -S 'COINGECKO_API_KEY'
git log -p -S 'VAULT_PRIVATE_KEY'
```

### 4. Signed Release APK

```bash
cd apps/mobile
# .env.production (untracked) holds the public settings of the deployed API:
#   EXPO_PUBLIC_API_URL=https://<your-worker>      (must be https)
#   EXPO_PUBLIC_VAULT_PUBLIC_KEY=<vault public key>
export RUGRUSH_KEYSTORE=~/.rugrush/rugrush-release.keystore   # keytool -genkeypair ... -alias rugrush
export RUGRUSH_KS_PASS=...                                     # keystore password
npm run apk:release
```

`scripts/build-release-apk.sh` refuses a non-https API URL or an empty vault key, runs `expo prebuild` and `./gradlew assembleRelease`, checks that the built bundle really contains that API URL, re-signs the APK with the release key (the generated Gradle project signs release builds with the Android **debug** key, which stores reject) and fails if the result still carries a debug certificate. The APK lands in `apps/mobile/build/rugrush-v<version>.apk`. Keep the keystore and its password safe: every update must be signed with the same key.

For a quick local look at a release build without signing: `cd apps/mobile/android && NODE_ENV=production ./gradlew assembleRelease` (output in `app/build/outputs/apk/release/`). A release build cannot talk to a plain-http server such as `wrangler dev`.

### 5. Android API 34 Emulator & Solana Mobile Fake Wallet Verification

Once an Android API 34 emulator (`adb devices`) with the Solana Mobile Fake Wallet APK is booted alongside a running `apps/api` server (`COINGECKO_API_KEY` + funded Devnet `VAULT_PRIVATE_KEY`):

```bash
adb install -r apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

Verify end-to-end on device:
1. **Connect tab (`Crew`)**: Connect Wallet via MWA SIWS, toggle **Devnet SGT Debug Override**, check the Devnet balance, and fund the wallet through **Open Solana Faucet** if it is empty.
2. **Arcade tab (`Arcade`)**: Predict Candle 31 within the 10-second timer, verify the wanted-poster identity & `%` delta reveal, and test MWA-signed leaderboard reconciliation for guest rounds.
3. **Blitz tab (`Blitz`)**: Open the complimentary **Spyglass X-Ray** drawer, test shake-to-skip, swipe **PUMP** / **DUMP** to send the `0.05 SOL` + SPL Memo Devnet wager (in Fake Wallet: **Authorize**, then **Send transaction to cluster**), observe 3s sparkline updates + final-5s heartbeat haptics, and verify automated Vault settlement (`0.095 SOL` win / `0.05 SOL` tie refund) ending in *Payout confirmed on Devnet*.
4. **Bounties tab (`Bounties`)**: Confirm Top-50 ranking, Seeker `SGT 2X` badge, and pinned caller rank card.

Fake Wallet notes:
- Its authorize screen shows **Status: Verification failed**. That is the wallet failing to verify the dapp identity URI (`https://rugrush.app`) against a Digital Asset Links file on that domain; it is cosmetic for testing and can only be fixed by hosting `/.well-known/assetlinks.json` on a domain the project owns.
- It creates a **new account on every fresh authorization**. Signing out and back in therefore yields a new, empty wallet; real wallets keep the same account.

---

## Art Assets

All art is drawn procedurally (no image model) by the Python scripts in `apps/mobile/art-src/`, using the [`claude-drawing`](https://github.com/cloveric/claude-drawing-skill) skill library.

- **Animations are frame-by-frame sprite sheets**, not tweened bitmaps: every frame is a separate drawing (anticipation, squash and stretch, smears, overshoot). `gen_sprites_ui.py` draws the HUD and control sprites (spinning doubloon, streak flame, tab icons, fuse spark, powder keg, hourglass, ship, helm loader, flag, PUMP flare, DUMP anchor, spyglass); `gen_sprites_fx.py` draws the scenes and effects (win / loss / tie / timeout scenes, verdict stamps, fog over candle 31, breaking-wave transition, waterline strip) plus the static textures (sea-chart background, rope, pin, wax seal); `gen_sprites_intro.py` draws the opening sequence (`intro-roll`: the coin rolls in and settles, `intro-crown`: the straw hat lands and it becomes the logo, `intro-plunge`: the logo dives), which `IntroScene` plays over the plain navy native splash before the breaking wave lifts on the Arcade screen. A tap skips it; with system animations off it is a still logo and a cut. `gen_sprites_login.py` draws the sign-in screen's backdrop (`login-logo`: the logo riding a swell, `login-rays`: a sunburst turning behind it, `login-twinkle`: a star).
- `sprite_common.py` packs frames into `assets/art/sprites/<name>.png` + `<name>.json` (frame size, grid, fps, loop / intro frames, and an optional per-frame `track` that pans the whole cel across the screen, so a coin rolling in from off-screen still fits a small cell), and `build_sprites_ts.py` turns those sidecars into `src/components/art/sprites.ts`. The `<Sprite>` component steps through the sheet one cell at a time on the UI thread.

```bash
cd apps/mobile/art-src
# Expects the skill library at ~/.claude/skills/claude-drawing/lib (or set CLAUDE_DRAWING_LIB)
python3 gen_sprites_ui.py          # or: python3 gen_sprites_ui.py coin-spin
python3 gen_sprites_fx.py          # or: python3 gen_sprites_fx.py scene-win
python3 gen_sprites_intro.py       # or: python3 gen_sprites_intro.py intro-crown
python3 gen_sprites_login.py       # or: python3 gen_sprites_login.py login-logo
python3 build_sprites_ts.py        # regenerate the TypeScript manifest (never edit sprites.ts by hand)
RR_PREVIEW_DIR=/tmp/rr python3 gen_sprites_ui.py   # also writes a GIF and a frame strip per sprite
```

Typefaces are bundled from Google Fonts under the SIL Open Font License (`apps/mobile/assets/fonts/OFL-*.txt`): **Alfa Slab One** for titles and **Barlow / Barlow Condensed** for text and numbers.

---

## Known Limitations

- **Not deployed.** `wrangler.toml` still carries placeholder D1 / KV ids; everything above is verified against local `wrangler dev` and Solana Devnet only.
- **Arcade is not bot-proof.** Guessing is rate-limited (60 rounds per 10 minutes) and deadline-bound, but a script can still play it. A guest may also abandon a bad session and start a new one; only whole sessions can be credited, and submissions have a 10-minute cooldown per wallet.
- **Streak is shared** between Blitz and Arcade by design.
- **Push notifications** need Firebase credentials (`google-services.json`); without them registration is skipped and the rest of the app is unaffected.
- **Seeker Connect has not run on a physical Seeker.** The path is covered by unit tests and the native module builds, but the only devices used so far were emulators, where the app correctly falls back to Mobile Wallet Adapter.
- **A transferred Genesis Token gives nobody the perk.** The token stays claimed by the first wallet that presented it, so its new owner does not get the 2x multiplier, and the first wallet loses it at its next sign-in because it no longer holds the token.
- **Devnet only.** Wagers and payouts use Devnet SOL, which has no monetary value.
