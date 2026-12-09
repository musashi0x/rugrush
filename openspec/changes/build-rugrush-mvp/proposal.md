# Proposal

## Why

Hackathon prediction market demos typically suffer from 15-minute to 24-hour settlement cycles that leave evaluators waiting idly during a short APK review window. RugRush solves this by delivering a native Android, Solana Seeker-optimized binary prediction arcade with two zero-wait loops: a 60-second live Devnet prediction game powered by CoinGecko on-chain DEX data and an instant-play anonymized historical chart arcade.

## What Changes

- Scaffold a decoupled TypeScript monorepo containing a native Expo React Native Android client (`apps/mobile`, generated via `npx solana-mobile@latest create`) and a Cloudflare Workers Hono edge gateway (`apps/api`) backed by Cloudflare D1 and KV.
- Introduce end-to-end Solana Mobile Wallet Adapter (MWA) authentication using Sign-In With Solana (SIWS) nonce/Ed25519 verification, encrypted JWT persistence (`expo-secure-store`), Seeker Genesis Token (SGT) / SKR perk detection (2x streak multiplier, complimentary X-Ray token security analysis per session, plus Devnet debug toggle), and a Devnet SOL airdrop helper on the connect screen.
- Introduce a secure CoinGecko Pro on-chain proxy layer in Cloudflare Workers with tiered KV caching (3s–600s TTLs) so no API keys or Vault private keys ever enter the mobile client, paired with mandatory CoinGecko attribution across all market-data screens.
- Introduce **Mode A: Live 60s Blitz**, enabling users to swipe right (PUMP) or left (DUMP) on trending Solana DEX pools, sign a 0.05 SOL Devnet wager + SPL Memo (`blitz:<token_address>:<direction>`) via MWA, track a live 3-second sparkline with final-5s heartbeat haptics, and receive automated Devnet Vault settlement (0.095 SOL win payout, 0.05 SOL tie refund, or loss streak reset).
- Introduce **Mode B: Blind Chart Arcade**, serving 30 anonymized historical OHLCV candles while retaining candles 31–40 in D1, giving players 10 seconds to predict candle 31, revealing the real token metadata and percentage delta, and updating streaks/points.
- Introduce a global top-50 leaderboard with caller rank lookup and MWA-signed session score submission.
- Deliver native Android polish styled with a bold **anime pirate** visual theme (cel-shaded ink borders, wanted-poster token cards, nautical compass timers, comic swipe stamps, 60fps `react-native-reanimated` swipe cards, differentiated `expo-haptics`, `expo-sensors` shake-to-skip, Expo Push Notifications for settled bets and >15% 5m volatility alerts) and package a standalone release APK verified on an Android API 34 emulator with Solana Mobile Fake Wallet.

## Capabilities

### New Capabilities

- `wallet-auth`: MWA wallet connection, SIWS nonce challenge and Ed25519 signature verification, JWT session management, Seeker Genesis Token (SGT) / SKR perk detection with Devnet debug override, and Devnet airdrop utility.
- `market-data-proxy`: Cloudflare Workers + KV cache-aside proxy for CoinGecko Pro Solana on-chain endpoints (trending pools, token security/holder info, live token prices, historical OHLCV) with strict secret isolation and mandatory CoinGecko UI attribution.
- `live-blitz`: Real-time 60-second Devnet binary prediction loop covering trending pool cards, 0.05 SOL + SPL Memo wager submission and on-chain verification, entry/exit price locking, live sparkline polling, and automated Devnet Vault settlement (win payout, loss reset, tie refund).
- `blind-chart-arcade`: Instant-play anonymized historical candlestick prediction mode covering 40-candle OHLCV slicing, 30-candle masked rendering, 10-second guess timer, server-side candle-31 resolution, and token reveal.
- `leaderboard`: Global top-50 player rankings, caller rank resolution, streak/point aggregation with SGT 2x multiplier, and MWA-signed leaderboard score submission.
- `mobile-ux`: Native Android mobile interaction architecture including an anime pirate design system (cel-shaded ink borders, wanted-poster cards, nautical color tokens), 60fps swipe card physics, differentiated haptic feedback, accelerometer shake-to-skip, Expo Push Notifications, and standalone release APK packaging.

### Modified Capabilities

<!-- Greenfield project; no existing capabilities are modified. -->

## Impact

- **New Monorepo Code**: `apps/api/` (Hono on Cloudflare Workers, D1 SQLite migrations, KV caching, CoinGecko & Solana Web3 services) and `apps/mobile/` (Expo React Native TypeScript Android app with MWA, Reanimated, Gesture Handler, Wagmi Charts, Haptics, Sensors, SecureStore, Notifications).
- **External Dependencies & Services**: CoinGecko Pro/Analyst On-Chain API (`x-cg-pro-api-key`), Solana Devnet RPC (transaction verification and Vault payouts), Cloudflare Workers / D1 / KV, Solana Mobile Wallet Adapter & Fake Wallet APK (API 34 emulator), and Expo Push Notifications.
- **Security & Compliance**: Strict boundary ensuring `COINGECKO_API_KEY`, `VAULT_PRIVATE_KEY`, and `JWT_SECRET` live exclusively in Cloudflare Workers secrets; mandatory CoinGecko brand attribution on all market-data views; native Android runtime only (no PWA/WebView wrappers).
