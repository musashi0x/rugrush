# Publishing checklist

What is ready in this repository, and what only the publisher can do.

## Ready here

- [x] Listing copy within the limits: `listing.md`
- [x] Icon 512 × 512 without transparency, banner 1200 × 600, six 9:16 screenshots of one size (`python3 apps/mobile/art-src/gen_store_screenshots.py`)
- [x] API deployed at `https://rugrush-api.mtblaser2002.workers.dev`, serving the privacy policy and terms (`/privacy`, `/terms`); website at `https://rugrush-landing.mtblaser2002.workers.dev`; both URLs are in `listing.md`
- [x] In-app account deletion (Crew → Delete my data) and a link to the policy
- [x] Release build script that signs with a dedicated key and rejects the debug key: `npm run apk:release` in `apps/mobile`
- [x] `python3 dapp-store/verify.py [WORKER_URL]` checks the sizes, the limits and, given the URL, the three links

## Before submitting (publisher)

1. **Set `SUPPORT_CONTACT`** on the deployed API to a support email (`mailto:...`); the store asks for one. Until it is set, the privacy and terms pages point at the repository's issue tracker, which reviewers can open only while the repository is public.
2. **Run `python3 dapp-store/verify.py https://rugrush-api.mtblaser2002.workers.dev`**. All lines must say `ok`.
3. **Create the release keystore once** and back it up together with its password. Every update must be signed with the same key. Do not reuse a key that signs a Google Play build.
   `keytool -genkeypair -v -keystore ~/.rugrush/rugrush-release.keystore -alias rugrush -keyalg RSA -keysize 2048 -validity 10000`
4. **Build the APK**: `apps/mobile/.env.production` with the deployed `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_VAULT_PUBLIC_KEY`, then `npm run apk:release`. Install it on a device and play one Arcade round and one Blitz round before uploading.
5. **Retake the screenshots from that APK** if anything on screen changed since these were taken: replace the captures in `docs/screenshots/` and run `python3 apps/mobile/art-src/gen_store_screenshots.py`. The round and settlement shown now are a Practice Blitz round; a ticket round shows the payout confirmed on Devnet.

## In the publisher portal

1. Sign up at `publish.solanamobile.com` and complete identity verification (KYC or KYB).
2. Connect a publisher wallet. It signs the release and pays for storage, so it needs a little SOL on mainnet. Keep using the same wallet for updates.
3. Create the app. The package name must be exactly `com.rugrush.app`.
4. Paste the fields from `listing.md`, upload the icon, banner and screenshots from this folder, and upload the signed APK.
5. Submit for review. Reviews usually take a few business days.

## Ask before submitting

Two points are not settled by the public guidelines. Ask in the Solana Mobile Discord (dApp Store channel) first, so the review does not bounce on them:

- **Is a Devnet-only app accepted?** RugRush sells tickets and pays out in Devnet SOL only.
- **Is a wagering game allowed** when the stake has no monetary value? If real-value wagering is ever added, the gambling rules of the publisher policy and local law apply.

## Later

- Push notifications (settlement and volatility alerts) are in the app, but a build registers for them only when it carries Firebase credentials (`google-services.json`) for `com.rugrush.app`. Confirm them on the release APK before mentioning them in the listing.
- The Seeker Connect sign-in path is covered by unit tests but has not run on a physical Seeker. Test it on a device before claiming it in the listing review notes.
