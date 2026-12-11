# RugRush: dApp Store listing

Copy for the Solana dApp Store publisher portal (`publish.solanamobile.com`). Limits are from the
listing page guidelines: name up to 25 characters, short description up to 50, 4 to 8 screenshots.

The API is deployed at `https://rugrush-api.mtblaser2002.workers.dev` and serves the privacy policy and terms; the website is the
landing page. After changing anything here, run `python3 dapp-store/verify.py https://rugrush-api.mtblaser2002.workers.dev`.

| Field | Value |
| --- | --- |
| App name (7 / 25) | `RugRush` |
| Short description (48 / 50) | `Call PUMP or DUMP on live Solana tokens in 5-30s` |
| Package name | `com.rugrush.app` |
| Category | Games |
| Version | 1.0.0 (version code 1) |
| Website | `https://rugrush-landing.mtblaser2002.workers.dev` |
| Privacy policy | `https://rugrush-api.mtblaser2002.workers.dev/privacy` |
| Terms / license | `https://rugrush-api.mtblaser2002.workers.dev/terms` |
| Support contact | the address set as `SUPPORT_CONTACT` on the API (shown on the privacy and terms pages); it is unset today, so they show `https://github.com/musashi0x/rugrush/issues` |
| Languages | English |
| Network | Solana Devnet |
| Demo video | `https://youtu.be/YJw0ZfZjx5w` |

## Long description

RugRush is a fast prediction game for people who watch Solana tokens move.

**Blitz.** A trending token comes up as a wanted poster: live price, 5-minute change, liquidity, buys against sells, top-holder share, and whether mint and freeze authority are revoked. Buy a stack of tickets with one wallet approval (0.0025 SOL each), then swipe right for PUMP or left for DUMP: each call spends a ticket, never opens your wallet again, and runs 5, 15 or 30 seconds on a live price line. Call it right and the vault pays 0.00475 SOL straight to your wallet; a flat price gives the ticket back. Shake the phone to skip a token you don't trust, and cash out unspent tickets at full price whenever you like.

**Blind Chart Arcade.** Thirty anonymous candles, a burning fuse, one question: does candle 31 close higher or lower? The token stays hidden until you call it. Practise free with no wallet, or sign in and press PLAY to put a scored run on one ticket — the ticket stays yours while your calls are right and is only spent when the run ends. Streaks speed up the fuse and multiply points up to 5×.

**Bounty board.** Every right call earns bounty points and builds your streak. The top fifty captains are posted on the points and streak boards.

**Made for Seeker.**
- One-tap Sign In With Solana through Seeker Connect, or any Mobile Wallet Adapter wallet.
- Seeker Genesis Token holders earn double bounty points.
- Your .skr name is your name on the board.

**Honest about the data.** All market data is CoinGecko on-chain data. The game runs on Solana Devnet: Devnet SOL has no monetary value. Tickets are bought, paid out and refunded in Devnet SOL only, and nothing in RugRush can be exchanged for real money. Your wallet key never leaves your wallet app, and you can delete everything RugRush stores about you from the Crew screen.

## What's new

First release.

## Assets in this folder

| File | Requirement | Notes |
| --- | --- | --- |
| `icon-512.png` | 512 × 512, no transparency | the app icon flattened onto navy |
| `banner-1200x600.png` | 1200 × 600 | logo, wordmark, short description |
| `screenshots/01-arcade.png` | 1080 × 1920 (9:16) | Blind Chart Arcade: the next candle under fog, the fuse, the ticket counter |
| `screenshots/02-blitz-poster.png` | same | Blitz wanted poster with CoinGecko data; a call costs one ticket |
| `screenshots/03-tickets.png` | same | the ticket sheet: stack, price per ticket, cash out |
| `screenshots/04-blitz-round.png` | same | a live 30-second round on the price line (practice round, DEMO badge) |
| `screenshots/05-settlement.png` | same | settlement scroll of that practice round |
| `screenshots/06-bounties.png` | same | bounty board |

The icon and banner are generated: `python3 apps/mobile/art-src/gen_store_banner.py`.
The screenshots are generated too: `python3 apps/mobile/art-src/gen_store_screenshots.py` sets each
1080 × 2400 emulator capture in `docs/screenshots/` (the same files the README shows) whole on a
9:16 card under a headline; nothing on a screen is edited. The round and its settlement are a
Practice Blitz round, which signs nothing and pays 0 SOL. Retake those two from a ticket round if the
listing should show a payout.
