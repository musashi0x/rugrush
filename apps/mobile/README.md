# RugRush Mobile

Expo (SDK 58) / React Native Android app for RugRush. Project overview, backend setup and the
end-to-end verification checklist are in the [root README](../../README.md).

## Run

```bash
# from the repo root
npm ci
cp .env.example apps/mobile/.env   # then set EXPO_PUBLIC_VAULT_PUBLIC_KEY
npm run dev:mobile                 # Metro for the development build
```

The app uses native modules (Mobile Wallet Adapter, quick-crypto), so it needs a development
build rather than Expo Go:

```bash
cd apps/mobile
npx expo run:android
```

A wallet that supports Mobile Wallet Adapter must be installed on the device or emulator
(for emulators: the Solana Mobile Fake Wallet).

## Checks

```bash
npx tsc --noEmit
npx eslint .
npm test
```

## Layout

| Path | Contents |
|---|---|
| `src/App.tsx` | Tab shell, wave-wipe transition, auth provider |
| `src/screens/` | Connect (Crew), Blitz, Arcade, Leaderboard (Bounties) |
| `src/hooks/` | MWA sign-in, shared ticket counter, Blitz wager flow, Arcade demo loop, shake-to-skip |
| `src/services/` | API client, server clock, Solana RPC & Solscan explorer helpers, GeckoTerminal chart proof, persisted sessions, error messages |
| `src/components/art/` | Drawn icons, 9-slice frames, scroll modal, effects |
| `assets/art/`, `art-src/` | Generated art and its Python generators (see root README, *Art Assets*) |
| `__tests__/` | Vitest unit tests |
