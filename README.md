# RugRush

> **Swipe Memecoins. Dodge Rugs. Claim the Grand Line Bounty.**

RugRush is a native Android crypto prediction arcade built for **Solana Mobile / Seeker** (`apps/mobile`) backed by an edge **Cloudflare Workers + Hono + D1 + KV** API (`apps/api`) and **CoinGecko Pro On-Chain** market telemetry.

---

## Table of Contents

1. [How to Play](#how-to-play)
2. [Architecture](#architecture)
3. [Art & Visual Style](#art--visual-style)
4. [CoinGecko On-Chain Usage, Caching & Attribution](#coingecko-on-chain-usage-caching--attribution)
5. [Solana Mobile & Seeker Features](#solana-mobile--seeker-features)
6. [Security Boundary](#security-boundary)
7. [Local Setup](#local-setup)
8. [Verification & Release APK Commands](#verification--release-apk-commands)
9. [Known Limitations](#known-limitations)

---

## How to Play

RugRush is an anime pirate crypto prediction arcade built for **Solana Mobile / Seeker**. Browse cel-shaded wanted posters of trending Solana tokens, make a quick **PUMP** or **DUMP** call, and climb the Grand Line Bounty Board.

![How to Play RugRush](docs/diagrams/how-to-play.png)

> Editable diagram source: [`docs/diagrams/how-to-play.excalidraw`](docs/diagrams/how-to-play.excalidraw)

### Mode A — Live 60s Blitz (`BlitzScreen`)
- Swipe a wanted-poster token card **RIGHT (`PUMP`)** or **LEFT (`DUMP`)** (or tap quick action buttons) to stake **0.05 SOL** (`50_000_000` lamports) on Solana Devnet via Mobile Wallet Adapter (MWA).
- Tap **Spyglass X-Ray** before swiping to inspect CoinGecko on-chain rug-safety telemetry: live USD price, 5m `%` change, pool liquidity, 5m buys vs. sells, Top-10 holder concentration, and Solana Mint / Freeze authority revocation badges.
- **Shake-to-Skip**: Shake the phone to cycle to the next trending token without placing a wager.
- Watch the live sparkline chart update every **3s** during the 60-second countdown (synced to server time) with final-5s heartbeat haptics.
- When time runs out, the server settles automatically against live CoinGecko spot pricing — no extra tap needed. Pending wagers survive network drops or app restarts via `expo-secure-store`, so a confirmed stake is never lost.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="apps/mobile/assets/art/modal-win.png" alt="Blitz Win Treasure Chest" width="240" /><br />
      <strong>WIN</strong><br />
      Vault auto-sends <strong>0.095 SOL</strong><br />
      + <code>100 × multiplier</code> pts &amp; streak +1
    </td>
    <td align="center" width="33%">
      <img src="apps/mobile/assets/art/modal-tie.png" alt="Blitz Tie Horizon" width="240" /><br />
      <strong>TIE</strong><br />
      Vault refunds <strong>0.05 SOL</strong><br />
      Streak stays unchanged
    </td>
    <td align="center" width="33%">
      <img src="apps/mobile/assets/art/modal-loss.png" alt="Blitz Loss Shipwreck" width="240" /><br />
      <strong>LOSS</strong><br />
      Round forfeited<br />
      Streak resets to <code>0</code>
    </td>
  </tr>
</table>

### Mode B — Blind Chart Arcade (`ArcadeScreen`)
- Study **30 anonymized OHLCV candles** (`1m` or `15m`) with the token name, real prices, and timestamps stripped server-side so charts cannot be looked up.
- Beat the **10-second** compass timer to predict whether hidden **Candle 31** closes **PUMP** (above Candle 30) or **DUMP** (below Candle 30). Candle 31 never leaves the server until your guess is locked in.
- Watch the wanted-poster identity & `%` delta reveal (`+50 × multiplier` points per correct call).
- Play **signed-in** (live credit) or **as a guest**: guest rounds share a server-issued session, and one MWA wallet signature later credits the entire session in order so winning rounds cannot be cherry-picked.

### Grand Line Bounty Board (`LeaderboardScreen`)
- Tracks the **Top 50** captains ranked by total bounty points, win/loss records, best streaks, a pinned personal rank card, and **Seeker SGT `2X`** perk badges.

---

## Architecture

![How RugRush Works](docs/diagrams/architecture.png)

> Editable diagram source: [`docs/diagrams/architecture.excalidraw`](docs/diagrams/architecture.excalidraw)

This monorepo is split into two packages:
- **`apps/mobile`** — Native Android / Solana Seeker app (Expo React Native + TypeScript) handling swipe physics, haptics, shake-to-skip, and MWA wallet signing.
- **`apps/api`** — Cloudflare Workers + Hono backend acting as the fair referee: serves cached CoinGecko market data, enforces round timers, settles wagers automatically via Durable Objects, triggers Solana Vault payouts, and sends Expo push alerts.

---

## Art & Visual Style

RugRush uses a custom **anime pirate** cel-shaded visual system (`#0B1020` Abyssal Sea, `#161E35` Pirate Hull, `#F4E4BC` Parchment, `#FFB800` Treasure Gold, `#00E5A0` Sea-Devil Emerald, `#FF3358` Kraken Crimson, `#9945FF` Seeker Haki Violet). All art is drawn procedurally (no image model) by Python scripts in `apps/mobile/art-src/` using [`claude-drawing`](https://github.com/cloveric/claude-drawing-skill).

![RugRush Art Assets Contact Sheet](apps/mobile/assets/art/contact-sheet.png)

- **Frame-by-frame sprite sheets** (not tweened bitmaps): `gen_sprites_ui.py` draws HUD & control animations (doubloon, streak flame, tab icons, fuse spark, powder keg, hourglass, ship, helm loader, flag, PUMP flare, DUMP anchor, spyglass); `gen_sprites_fx.py` draws scenes & effects (win/loss/tie/timeout scenes, verdict stamps, fog over candle 31, wave-wipe transition, waterline strip) plus static textures.
- `sprite_common.py` packs frames into `apps/mobile/assets/art/sprites/<name>.png` + `<name>.json`, and `build_sprites_ts.py` builds `src/components/art/sprites.ts` (never edit `sprites.ts` by hand).
- Bundled Google Fonts under SIL OFL (`apps/mobile/assets/fonts/OFL-*.txt`): **Alfa Slab One** for titles and **Barlow / Barlow Condensed** for text and numbers.

<details>
<summary>Regenerate sprite sheets &amp; TypeScript manifest</summary>

```bash
cd apps/mobile/art-src
# Expects the skill library at ~/.claude/skills/claude-drawing/lib (or set CLAUDE_DRAWING_LIB)
python3 gen_sprites_ui.py          # or: python3 gen_sprites_ui.py coin-spin
python3 gen_sprites_fx.py          # or: python3 gen_sprites_fx.py scene-win
python3 build_sprites_ts.py        # regenerate the TypeScript manifest
RR_PREVIEW_DIR=/tmp/rr python3 gen_sprites_ui.py   # also writes a GIF and frame strip per sprite
```

</details>

---

## CoinGecko On-Chain Usage, Caching & Attribution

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

## Solana Mobile & Seeker Features

- **MWA 2.0 SIWS Ed25519 Authentication (`useMwaAuth.ts`, `routes/auth.ts`)**:
  - `POST /api/auth/nonce` issues a single-use `300s` nonce in KV. The app requests it **before** opening the wallet (body `{}`), so the wallet session only has to authorize and sign; the nonce is bound to the wallet at verify time. Passing `wallet_address` up front (`nonce:<wallet>:<nonce>`) still works.
  - The wallet step has a 90s timeout and a cancel link, so an unanswered prompt can no longer hang the sign-in.
  - Wallet signs `` `Sign in to RugRush Arcade: ${nonce}` `` via MWA `signMessages`; `POST /api/auth/verify` verifies the 64-byte Ed25519 signature with `tweetnacl`, consumes the nonce, and returns an `HS256` JWT persisted in `expo-secure-store`.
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
  - Includes a **Devnet SGT Debug Override** switch on `ConnectScreen` backed by `POST /api/auth/debug-sgt` (strictly disabled with `403` when `ENVIRONMENT === 'production'`).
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

### 4. Android Prebuild & Release APK Build

```bash
cd apps/mobile
npx expo prebuild --platform android --non-interactive
cd android
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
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
1. **Connect tab (`Crew`)**: Connect Wallet via MWA SIWS, toggle **Devnet SGT Debug Override**, check the Devnet balance, and fund the wallet through **Open Solana Faucet** if it is empty.
2. **Arcade tab (`Arcade`)**: Predict Candle 31 within the 10-second timer, verify the wanted-poster identity & `%` delta reveal, and test MWA-signed leaderboard reconciliation for guest rounds.
3. **Blitz tab (`Blitz`)**: Open the complimentary **Spyglass X-Ray** drawer, test shake-to-skip, swipe **PUMP** / **DUMP** to send the `0.05 SOL` + SPL Memo Devnet wager (in Fake Wallet: **Authorize**, then **Send transaction to cluster**), observe 3s sparkline updates + final-5s heartbeat haptics, and verify automated Vault settlement (`0.095 SOL` win / `0.05 SOL` tie refund) ending in *Payout confirmed on Devnet*.
4. **Bounties tab (`Bounties`)**: Confirm Top-50 ranking, Seeker `SGT 2X` badge, and pinned caller rank card.

Fake Wallet notes:
- Its authorize screen shows **Status: Verification failed**. That is the wallet failing to verify the dapp identity URI (`https://rugrush.app`) against a Digital Asset Links file on that domain; it is cosmetic for testing and can only be fixed by hosting `/.well-known/assetlinks.json` on a domain the project owns.
- It creates a **new account on every fresh authorization**. Signing out and back in therefore yields a new, empty wallet; real wallets keep the same account.

---

## Known Limitations

- **Not deployed.** `wrangler.toml` still carries placeholder D1 / KV ids; everything above is verified against local `wrangler dev` and Solana Devnet only.
- **Arcade is not bot-proof.** Guessing is rate-limited (60 rounds per 10 minutes) and deadline-bound, but a script can still play it. A guest may also abandon a bad session and start a new one; only whole sessions can be credited, and submissions have a 10-minute cooldown per wallet.
- **Streak is shared** between Blitz and Arcade by design.
- **Push notifications** need Firebase credentials (`google-services.json`); without them registration is skipped and the rest of the app is unaffected.
