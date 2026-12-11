# RugRush

> **Swipe Memecoins. Dodge Rugs. Claim the Grand Line Bounty.**

**▶ Watch the 90-second demo:** <https://youtu.be/YJw0ZfZjx5w> · **Website:** <https://rugrush-landing.mtblaser2002.workers.dev>

[![Watch the RugRush demo on YouTube](https://img.youtube.com/vi/YJw0ZfZjx5w/maxresdefault.jpg)](https://youtu.be/YJw0ZfZjx5w)

RugRush is a native Android crypto prediction arcade built for **Solana Mobile / Seeker** (`apps/mobile`) backed by an edge **Cloudflare Workers + Hono + D1 + KV** API (`apps/api`) and **CoinGecko Pro On-Chain** market telemetry.

**Buy a stack of Blitz tickets with one wallet approval (0.0025 Devnet SOL each), call PUMP or DUMP on a trending Solana token with a swipe, and get paid on-chain 5, 15 or 30 seconds later.**

**Download the APK:** the *Download for Android* button on the [website](https://rugrush-landing.mtblaser2002.workers.dev), or [GitHub Releases](https://github.com/musashi0x/rugrush/releases/latest) · built for the *Long Tail: Seeker Mobile Apps with CoinGecko Data* hackathon

| Blind Chart Arcade | Blitz: the wanted poster | Tickets |
|---|---|---|
| ![Arcade: thirty candles, the next one under fog, and a burning fuse](docs/screenshots/arcade.png) | ![Blitz wanted poster with CoinGecko on-chain data; a call costs one ticket](docs/screenshots/blitz-poster.png) | ![Ticket sheet: the stack, the price per ticket and cash out](docs/screenshots/tickets.png) |
| **Blitz: a live round** | **Settlement** | **Bounty board** |
| ![A Blitz round on the live price line (practice round)](docs/screenshots/blitz-round.png) | ![Settlement scroll of the practice round](docs/screenshots/settlement.png) | ![Bounty board with the top captains](docs/screenshots/bounties.png) |

### Try it in two minutes (judges)

1. Install the APK on an Android phone or emulator. On a Seeker, sign-in goes through Seeker Connect; anywhere else install any Mobile Wallet Adapter wallet set to **Devnet** (on an emulator, the Solana Mobile *Fake Wallet*).
2. **The Arcade demo needs nothing:** a first launch opens on a four-page introduction (Crew → *How to play* shows it again), then the Arcade plays a how-to-play loop on its own chart. Press *PLAY DEMO* and call candle 31. No wallet, no SOL, no points. Signed in, press *PLAY*: the run scores points and rides on one ticket (the same tickets as Blitz), which is lost only when the run is.
3. **Blitz runs on tickets (0.0025 Devnet SOL each):** tap *Crew*, connect, and copy your address into <https://faucet.solana.com>. Open *Blitz*, tap the ticket counter (🎟) in the header and buy a stack: that purchase is the only wallet approval. Then pick a 5s, 15s or 30s round and swipe posters; every call spends one ticket and never opens the wallet. A win pays 0.00475 SOL to your wallet when the round ends, a flat price returns the ticket, and unspent tickets cash out at full price from the same sheet.

### Built during Long Tail

Every commit in this repository dates from 9 December 2026 onward (`git log --reverse --format='%ad %s' --date=short | head`). The mobile app was scaffolded with `npx solana-mobile@latest create` in commit `d08ce5d`.

---

## Table of Contents

1. [How to Play](#how-to-play)
2. [Architecture](#architecture)
3. [Art & Visual Style](#art--visual-style)
4. [How CoinGecko API is used](#how-coingecko-api-is-used)
5. [How Solana Mobile is used](#how-solana-mobile-is-used)
6. [Security Boundary](#security-boundary)
7. [Local Setup](#local-setup)
8. [Verification & Release APK Commands](#verification--release-apk-commands)
9. [Known Limitations](#known-limitations)

---

## How to Play

RugRush is an anime pirate crypto prediction arcade built for **Solana Mobile / Seeker**. Browse cel-shaded wanted posters of trending Solana tokens, make a quick **PUMP** or **DUMP** call, and climb the Grand Line Bounty Board.

![How to Play RugRush](docs/diagrams/how-to-play.png)

> Editable diagram source: [`docs/diagrams/how-to-play.excalidraw`](docs/diagrams/how-to-play.excalidraw)

### Mode A — Live Blitz: 5s, 15s or 30s (`BlitzScreen`)
- Buy **Blitz tickets** first: any number from 1 to 1000 at **0.0025 SOL** (`2_500_000` lamports) each, paid in **one** Solana Devnet transaction signed through Seeker Connect or Mobile Wallet Adapter (MWA). Tap the 🎟 counter in the header to open the ticket sheet.
- Swipe a wanted-poster token card **RIGHT (`PUMP`)** or **LEFT (`DUMP`)** (or tap the quick action buttons) to spend **one ticket** on a call. No wallet prompt, no waiting for a confirmation: the round starts as soon as the server locks the entry price.
- Tap **Spyglass X-Ray** before swiping to inspect CoinGecko on-chain rug-safety telemetry: live USD price, 5m `%` change, pool liquidity, 5m buys vs. sells, Top-10 holder concentration, and Solana Mint / Freeze authority revocation badges.
- **Shake-to-Skip**: Shake the phone to cycle to the next trending token without spending a ticket.
- Watch the live sparkline chart update every **3s** during the 5s / 15s / 30s countdown you picked (synced to server time) with final-5s heartbeat haptics.
- When time runs out, the server settles automatically against live CoinGecko spot pricing — no extra tap needed. A purchase or a call whose answer was lost (network drop, app killed while the wallet was open) is saved in `expo-secure-store` and finished on the next launch, so paid tickets are never lost.
- **Cash out** any time: the ticket sheet returns every unspent ticket at the price paid, in one transfer from the vault to your wallet.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="apps/mobile/assets/art/modal-win.png" alt="Blitz Win Treasure Chest" width="240" /><br />
      <strong>WIN</strong><br />
      Vault auto-sends <strong>0.00475 SOL</strong> (1.9×)<br />
      + <code>100 × multiplier</code> pts &amp; streak +1
    </td>
    <td align="center" width="33%">
      <img src="apps/mobile/assets/art/modal-tie.png" alt="Blitz Tie Horizon" width="240" /><br />
      <strong>TIE</strong><br />
      Ticket returns to your stack<br />
      Streak stays unchanged
    </td>
    <td align="center" width="33%">
      <img src="apps/mobile/assets/art/modal-loss.png" alt="Blitz Loss Shipwreck" width="240" /><br />
      <strong>LOSS</strong><br />
      Ticket spent<br />
      Streak resets to <code>0</code>
    </td>
  </tr>
</table>

### Mode B — Blind Chart Arcade (`ArcadeScreen`)
- Study **30 anonymized OHLCV candles** (`1m` or `15m`) with the token name, real prices, and timestamps stripped server-side so charts cannot be looked up.
- Beat the **Overdrive fuse** (`10s` at streak 0, compressing down to `5s` at streak 8+) to predict whether hidden **Candle 31** closes **PUMP** (above Candle 30) or **DUMP** (below Candle 30). Candle 31 never leaves the server until your guess is locked in.
- Watch the live Candle 31 battle and wanted-poster identity & `%` delta reveal (`+50 × Overdrive (1×–5×) × Snap Call (+25% within 3s) × Seeker SGT (2×)` points on scored runs), plus a **GeckoTerminal** verification link after any loss.
- **Signed in, a run rides on one ticket** (the same tickets Blitz uses). Before a run the chart plays a how-to-play loop (a swipe each way, a right call, a wrong one and a burnt fuse) and nothing is dealt until you press *PLAY*; with no ticket, *PLAY* opens the ticket sheet; the ticket stays yours while your calls are right and is taken when the run is lost: a wrong call, a burnt fuse, or leaving a live chart unanswered (switching tabs mid-chart asks to confirm `Stay` / `Forfeit & Leave`, and Blitz ticket bets/cash-outs are blocked while a scored Arcade chart is on the clock). The Arcade pays points, never SOL.
- **As a guest the charts are practice:** free, show no points, never score, and never credit later.

### Grand Line Bounty Board (`LeaderboardScreen`)
- Tracks the **Top 50** captains ranked by total bounty points, win/loss records, best streaks, a pinned personal rank card, and **Seeker SGT `2X`** perk badges.

---

## Architecture

![How RugRush Works](docs/diagrams/architecture.png)

> Editable diagram source: [`docs/diagrams/architecture.excalidraw`](docs/diagrams/architecture.excalidraw)

This monorepo is split into three packages:
- **`apps/mobile`** — Native Android / Solana Seeker app (Expo React Native + TypeScript) handling swipe physics, haptics, shake-to-skip, and MWA wallet signing.
- **`apps/api`** — Cloudflare Workers + Hono backend acting as the fair referee: serves cached CoinGecko market data, enforces round timers, sells and refunds Blitz tickets, settles rounds automatically via Durable Objects, triggers Solana Vault payouts, and sends Expo push alerts.
- **`apps/landing`** — the public website (Vite, static): a scrolling introduction built from the game's own sprite sheets. `VITE_DOWNLOAD_URL` sets where its *Download for Android* button points and `VITE_LEGAL_URL` where its privacy and terms links go (`apps/landing/.env.example`). Run it with `npm --prefix apps/landing run dev`.

---

## Art & Visual Style

RugRush uses a custom **anime pirate** cel-shaded visual system (`#0B1020` Abyssal Sea, `#161E35` Pirate Hull, `#F4E4BC` Parchment, `#FFB800` Treasure Gold, `#00E5A0` Sea-Devil Emerald, `#FF3358` Kraken Crimson, `#9945FF` Seeker Haki Violet). All art is drawn procedurally (no image model) by Python scripts in `apps/mobile/art-src/` using [`claude-drawing`](https://github.com/cloveric/claude-drawing-skill).

![RugRush Art Assets Contact Sheet](apps/mobile/assets/art/contact-sheet.png)

- **Frame-by-frame sprite sheets** (not tweened bitmaps): `gen_sprites_ui.py` draws HUD & control animations (doubloon, streak flame, tab icons, fuse spark, powder keg, hourglass, ship, helm loader, flag, PUMP flare, DUMP anchor, spyglass); `gen_sprites_fx.py` draws scenes & effects (win/loss/tie/timeout scenes, verdict stamps, fog over candle 31, the tab-change swash: foam front, crest and light on the water, waterline strip) plus static textures; `gen_sprites_intro.py` draws the opening sequence (the coin rolls in, the straw hat lands and it becomes the logo, the logo dives), which `IntroScene` plays over the native splash (a tap skips it; with system animations off it is a still logo and a cut); `gen_sprites_login.py` draws the sign-in screen's backdrop (the logo riding a swell, a turning sunburst, a twinkling star).
- `sprite_common.py` packs frames into `apps/mobile/assets/art/sprites/<name>.png` + `<name>.json` (frame size, grid, fps, loop / intro frames, and an optional per-frame `track` that pans the whole cel across the screen), and `build_sprites_ts.py` builds `src/components/art/sprites.ts` (never edit `sprites.ts` by hand).
- Bundled Google Fonts under SIL OFL (`apps/mobile/assets/fonts/OFL-*.txt`): **Alfa Slab One** for titles and **Barlow / Barlow Condensed** for text and numbers.

<details>
<summary>Regenerate sprite sheets &amp; TypeScript manifest</summary>

```bash
cd apps/mobile/art-src
# Expects the skill library at ~/.claude/skills/claude-drawing/lib (or set CLAUDE_DRAWING_LIB)
python3 gen_sprites_ui.py          # or: python3 gen_sprites_ui.py coin-spin
python3 gen_sprites_fx.py          # or: python3 gen_sprites_fx.py scene-win
python3 gen_sprites_intro.py       # or: python3 gen_sprites_intro.py intro-crown
python3 gen_sprites_login.py       # or: python3 gen_sprites_login.py login-logo
python3 build_sprites_ts.py        # regenerate the TypeScript manifest
RR_PREVIEW_DIR=/tmp/rr python3 gen_sprites_ui.py   # also writes a GIF and frame strip per sprite
```

</details>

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
  - At start the app asks `SeekerConnect.walletAvailability()`. On a certified device (`'certified'`) sign-in, message signing and ticket purchases go through the **Seeker Connect** native SDK and the sign-in screen shows the official `SeekerConnectButton`; on any other device, or if the check fails, the same calls go through **MWA**. Both sit behind one `WalletTransport` interface, so the game code does not know which one it is talking to.
  - **The authorization is remembered**: the wallet's `auth_token` is stored in `expo-secure-store` and reused, so a ticket purchase opens straight on *Sign → Send* with no second authorize prompt. If the wallet comes back with a different account than the one signed in, the purchase is refused before anything is signed.
- **`.skr` names (`services/skrName.ts`)**: at sign-in the server resolves the wallet's primary `.skr` name with `@solana-mobile/skr-domain` (cached `6h` in KV, 2s budget so a slow RPC never delays sign-in). It is shown as the player's name on the Crew poster and the bounty board, with the wallet address still printed underneath: a name is a label, not proof of who someone is.
- **Blitz tickets: one signed purchase, many calls (`useBlitzTickets.ts`, `useBlitzBet.ts`, `routes/tickets.ts`, `services/tickets.ts`)**:
  - **Why tickets**: signing every call meant a wallet prompt plus three network waits per round. A ticket stack keeps the wallet where it matters (sign-in and the purchase) and makes a call as fast as a swipe.
  - **The purchase** is one transaction built in the app and sent through the wallet's `signAndSendTransactions`: `SystemProgram.transfer` of `N × 2_500_000` lamports to `VAULT_PUBLIC_KEY` plus an SPL Memo (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) with the UTF-8 payload `` `blitz-tickets:${N}` `` (`N` from 1 to 1000). The app waits for confirmation by **HTTP polling** `getSignatureStatuses` (no WebSocket), then `POST /api/blitz/tickets/purchase` reads the confirmed transaction from Devnet RPC and credits `N` tickets only if it holds exactly that transfer and that memo.
  - **A purchase is credited once**: the call is idempotent on the transaction signature (a retry returns the balance with `credited: 0`), and a signature already used as a wager, or by another wallet, is refused with `409`.
  - **A paid purchase is never lost**: the app saves the purchase before the wallet opens and adds the signature as soon as the wallet returns it. If the answer never arrives, the next launch finishes it, and *Restore purchases* finds `blitz-tickets:` memos in the wallet's own history.
  - **A call** is `POST /api/blitz/bet` with a `client_bet_id` (a UUID naming one swipe): the server settles any expired Arcade charts first, blocks while a scored Arcade chart is still on the clock (`409 arcade_in_progress`), and takes one ticket and opens the round in a single D1 transaction, so two fast swipes—or an overlapping Arcade run—can never spend the last ticket twice, and a repeated request returns the round it already opened. One ticket round runs per wallet at a time.
  - **On-chain explorer links (`services/solscan.ts`)**: Blitz settlement Vault payouts, pending wager/purchase banners, Ticket Counter purchases/cash-outs, and the Crew screen's *"View wallet on Solscan"* row link directly to Solscan (with `?cluster=devnet` inferred from the configured RPC URL).
  - **Outcomes**: a win pays `4_750_000` lamports (1.9×) from the vault with the memo `` `blitz-win:${bet_id}` ``; a flat price puts the ticket back in the stack with no transaction; a miss spends it.
  - **Cash-out**: `POST /api/blitz/tickets/refund` sets the stack to zero and sends every unspent ticket back at `2_500_000` lamports each in one vault transfer with the memo `` `blitz-refund:${refund_id}` ``, signed and stored before it is broadcast, like a payout.
  - **Wagers signed with the first APK still work**: `POST /api/blitz/bet` keeps accepting the earlier `0.05 SOL` transfer (`bet_tx_sig`, memo `` `blitz:${token_address}:${direction}` ``) with its `0.095 SOL` win and `0.05 SOL` tie refund, so an older install is not broken by the server update.
- **Automated Vault Settlement (`routes/blitz.ts`, `index.ts`)**:
  - Each bet schedules a `BetSettler` Durable Object alarm for its `expires_at`, so settlement happens within a few seconds of expiry even if the app is closed. `POST /api/blitz/settle/:betId` returns the stored result (or `409` with `expires_at` / `server_time` while the round is still running).
  - **Exactly-once payout**: the payout transaction is signed, then its signature, raw bytes and `lastValidBlockHeight` are written to D1 together with the outcome in a single `UPDATE … WHERE status = 'ACTIVE'`, and only then broadcast. A crash or RPC timeout after that point re-broadcasts the *same* signed bytes; a new transaction is signed only once the first one has provably expired or failed.
  - The cron trigger (`* * * * *`) is the fallback: it settles anything the alarm missed, reconciles `SENT` payouts and ticket cash-outs to `CONFIRMED`, and purges expired nonces.
- **Seeker Genesis Token (SGT / SKR) Perks**:
  - Backend inspects both `TOKEN_PROGRAM_ID` (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`) and `TOKEN_2022_PROGRAM_ID` (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`) including `tokenGroupMember` extensions.
  - Grants **2x bounty points** across Blitz & Arcade. (Unlimited **Spyglass X-Ray** token security scans are available to every connected wallet.)
  - **One token, one player (`services/seekerClaims.ts`, table `sgt_claims`)**: each Genesis Token mint is recorded against the first wallet that signs in holding it, so passing one token between wallets does not multiply the perk. The check reads mainnet through `SGT_RPC_URL`; without it no perk is granted on-chain.
  - Includes a **Devnet SGT Debug Override** switch on `ConnectScreen` backed by `POST /api/auth/debug-sgt` (strictly disabled with `403` when `ENVIRONMENT === 'production'`).
- **Your data, deletable (`ConnectScreen` → *Delete my data*)**:
  - `DELETE /api/auth/account` removes the wallet's rows from `users`, `blitz_bets`, `arcade_rounds` and `sgt_claims` in one D1 transaction, clears the cached board, and signs the player out. It answers `409` while a round is `ACTIVE`, a payout is still `SENT`, the wallet still holds tickets, or a cash-out has not confirmed: cash out first, then delete.
  - Only the signatures of the deleted wagers and ticket purchases are kept (`spent_wager_sigs`, no wallet or outcome beside them), because signature uniqueness is what stops a settled wager from being paid again and a purchase from being credited twice.
  - The Worker serves the public pages a store listing needs: `/` (landing), `/privacy` (exactly what is stored and how to delete it) and `/terms`. The support link on them comes from the optional `SUPPORT_CONTACT` variable.
- **Devnet Balance & Faucet**:
  - `ConnectScreen` and the Blitz header show the wallet's Devnet SOL balance. `requestAirdrop` on the public RPC is almost always rate-limited, so the app links to the official faucet (`https://faucet.solana.com`) instead, and the ticket sheet offers the same link when the balance cannot cover one ticket.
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

`EXPO_PUBLIC_VAULT_PUBLIC_KEY` has no default: without it the app refuses to sell tickets instead of sending SOL to a placeholder address. (The phone talks to the public Devnet RPC directly, which is fine — the `403` above only affects Workers.)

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

**Rolling out Blitz tickets to a deployed server.** Order matters:

1. Apply the D1 migrations that add ticket tables, chart proof, and Arcade ticket tracking: `cd apps/api && npx wrangler d1 migrations apply rugrush-db --remote` (`0006_blitz_tickets.sql`, `0007_arcade_chart_proof.sql`, `0008_arcade_tickets.sql`).
2. Deploy the Worker. It answers both kinds of call, so the first APK (a `0.05 SOL` transfer per round) keeps working.
3. Only then ship the ticket APK. Before any purchase the app asks `GET /api/blitz/vault` whether the server sells tickets at the price it expects; against an older server it refuses and nothing leaves the wallet.

Wins and cash-outs are paid from the vault, so keep it funded: a transfer the vault cannot cover waits in the queue until it is topped up.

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

The full procedure, from the version bump to publishing the GitHub release and checking the uploaded file, is in [`docs/release-apk.md`](docs/release-apk.md).

For a quick local look at a release build without signing: `cd apps/mobile/android && NODE_ENV=production ./gradlew assembleRelease` (output in `app/build/outputs/apk/release/`). A release build cannot talk to a plain-http server such as `wrangler dev`.

### 5. Android API 34 Emulator & Solana Mobile Fake Wallet Verification

Once an Android API 34 emulator (`adb devices`) with the Solana Mobile Fake Wallet APK is booted alongside a running `apps/api` server (`COINGECKO_API_KEY` + funded Devnet `VAULT_PRIVATE_KEY`):

```bash
adb install -r apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

Verify end-to-end on device:
1. **Connect tab (`Crew`)**: Connect Wallet via MWA SIWS, toggle **Devnet SGT Debug Override**, check the Devnet balance, tap **View wallet on Solscan**, and fund the wallet through **Get Devnet SOL** if it is empty.
2. **Arcade tab (`Arcade`)**: Predict Candle 31 before the Overdrive fuse runs out, verify the wanted-poster identity, `%` delta reveal, and GeckoTerminal proof on loss. Signed in, press **PLAY** and check the 🎟 counter: a right call keeps it, switching tabs mid-chart prompts before forfeiting, a wrong call or burnt fuse takes one, and at 0 **PLAY** opens the ticket sheet.
3. **Blitz tab (`Blitz`)**: Tap the 🎟 counter, pick a quantity and buy tickets: the single `N × 0.0025 SOL` + SPL Memo Devnet transaction (in Fake Wallet: **Authorize**, then **Send transaction to cluster**). Open the **Spyglass X-Ray** drawer, test shake-to-skip, then swipe **PUMP** / **DUMP**: the round starts with no wallet prompt and the counter drops by one. Observe 3s sparkline updates + final-5s heartbeat haptics, and verify settlement (`0.00475 SOL` win ending in *Payout confirmed on Devnet* with a tappable Solscan link, ticket returned on a tie, ticket spent on a miss). Finish with **Cash out** in the ticket sheet and check the Solscan link and refund arrival in the wallet.
4. **Bounties tab (`Bounties`)**: Confirm Top-50 ranking, Seeker `SGT 2X` badge, and pinned caller rank card.

Fake Wallet notes:
- Its authorize screen shows **Status: Verification failed**. That is the wallet failing to verify the dapp identity URI (`https://rugrush.app`) against a Digital Asset Links file on that domain; it is cosmetic for testing and can only be fixed by hosting `/.well-known/assetlinks.json` on a domain the project owns.
- It creates a **new account on every fresh authorization**. Signing out and back in therefore yields a new, empty wallet; real wallets keep the same account.

---

## Known Limitations

- **Deployed on Devnet only.** The API runs on Cloudflare Workers at `https://rugrush-api.mtblaser2002.workers.dev` (`GET /api/blitz/vault` reports whether the vault can pay) and the website at <https://rugrush-landing.mtblaser2002.workers.dev>. There is no mainnet deployment.
- **Arcade is not bot-proof.** Guessing is rate-limited (60 rounds per 10 minutes) and deadline-bound, but a script can still play it. That is why a scored run costs a ticket when it is lost but pays points only, never SOL: the charts are past data. Guest rounds are practice and never score.
- **Streak is shared** between Blitz and Arcade by design.
- **Push notifications** need Firebase credentials (`google-services.json`); without them registration is skipped and the rest of the app is unaffected.
- **Seeker Connect has not run on a physical Seeker.** The path is covered by unit tests and the native module builds, but the only devices used so far were emulators, where the app correctly falls back to Mobile Wallet Adapter.
- **A transferred Genesis Token gives nobody the perk.** The token stays claimed by the first wallet that presented it, so its new owner does not get the 2x multiplier, and the first wallet loses it at its next sign-in because it no longer holds the token.
- **Devnet only.** Ticket purchases, payouts and cash-outs use Devnet SOL, which has no monetary value.
- **Tickets live on the server.** The purchase, every payout and every cash-out are Solana transactions anyone can check by their memo, but the ticket count itself is a number in the game's database, not an on-chain token. The vault has to hold enough SOL to pay wins and cash-outs.
