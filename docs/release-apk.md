# Release APK & GitHub Release Workflow

End-to-end procedure for building, signing, verifying, and publishing a production Android / Solana Seeker APK for **RugRush** (`com.rugrush.app`) to GitHub Releases.

```mermaid
flowchart LR
    A[Verify API & .env.production] --> B[Typecheck, Lint, Test & Secret Audit]
    B --> C[Bump version & versionCode]
    C --> D[npm run apk:release]
    D --> E[Verify Signature, Metadata & SHA-256]
    E --> F[gh release create + Attach APK]
    F --> G[Verify GitHub Release Asset Digest]
```

---

## 1. One-Time Prerequisites

### Toolchain
- **Node.js** 22+ and `npm` (repo uses root `package-lock.json`)
- **Java JDK** (`java` and `keytool`, e.g. Android Studio JBR)
- **Android SDK** with `build-tools` installed (`apksigner` and `aapt2` under `$ANDROID_HOME/build-tools/<ver>/`)
- **GitHub CLI** (`gh`) authenticated with write access to `musashi0x/rugrush` (`gh auth status`)

### Production Mobile Config (`apps/mobile/.env.production`)
Create `apps/mobile/.env.production` (gitignored) pointing at the deployed Cloudflare Worker and matching Devnet vault:

```dotenv
EXPO_PUBLIC_API_URL=https://<your-worker>
EXPO_PUBLIC_SOLANA_RPC_URL=<solana-rpc-url>
EXPO_PUBLIC_VAULT_PUBLIC_KEY=<your-vault-public-key>
```

### Release Signing Keystore (Create Once & Back Up)
Generate the release keystore **outside the repository** and store both the keystore and its password in a password manager. Every future update to `com.rugrush.app` must be signed with this exact key.

```bash
mkdir -p ~/.rugrush && chmod 700 ~/.rugrush
umask 077
openssl rand -base64 32 | tr -d '\n' > ~/.rugrush/keystore.pass

keytool -genkeypair -noprompt \
  -keystore ~/.rugrush/rugrush-release.keystore \
  -alias rugrush \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -storetype PKCS12 \
  -storepass:file ~/.rugrush/keystore.pass \
  -keypass:file ~/.rugrush/keystore.pass \
  -dname "CN=RugRush, OU=Mobile, O=RugRush, C=VN"

chmod 600 ~/.rugrush/rugrush-release.keystore ~/.rugrush/keystore.pass
```

> Never commit `*.keystore`, `*.jks`, or `keystore.pass` to git, and never reuse a Google Play upload key for Solana dApp Store builds.

---

## 2. Pre-Release Checks

### 2.1 Rollout Order (If Backend Changed)
If the release depends on backend migrations or Worker changes, ship the API first:
1. Apply remote D1 migrations: `cd apps/api && npx wrangler d1 migrations apply rugrush-db --remote`
2. Deploy the Worker: `cd apps/api && npx wrangler deploy`
3. Verify the live vault endpoint matches `apps/mobile/.env.production`:
   ```bash
   curl -sS https://<your-worker>/api/blitz/vault
   ```
   Confirm `payouts_ready: true` and that `vault_public_key` matches `EXPO_PUBLIC_VAULT_PUBLIC_KEY`.

### 2.2 Bump Version (For Updates After `1.0.0`)
In `apps/mobile/app.json`:
- Increment `expo.version` (e.g. `"1.0.1"`), and keep `apps/mobile/package.json` `"version"` aligned.
- Increment `expo.android.versionCode` (integer, e.g. `2`; required by Android for in-place upgrades).

Commit and push the version bump to `main` before tagging.

### 2.3 Typecheck, Lint, Unit Tests & Secret Audit
From the repository root:

```bash
cd apps/mobile
npm run typecheck
npx eslint .
npm test
```

Verify no backend secrets leaked into `apps/mobile/`:

```bash
rg -nw 'COINGECKO|PRIVATE_KEY|SECRET' \
  apps/mobile/src apps/mobile/app.json apps/mobile/app.config.js apps/mobile/.env.production
```

Expected: zero matches.

---

## 3. Build & Sign the Production APK

Run the release script from `apps/mobile/`:

```bash
cd apps/mobile
RUGRUSH_KEYSTORE=~/.rugrush/rugrush-release.keystore \
RUGRUSH_KS_PASS="$(cat ~/.rugrush/keystore.pass)" \
npm run apk:release
```

`apps/mobile/scripts/build-release-apk.sh` enforces the full safety chain:
- Refuses a non-`https://` `EXPO_PUBLIC_API_URL` or empty `EXPO_PUBLIC_VAULT_PUBLIC_KEY`.
- Runs `NODE_ENV=production CI=1 npx expo prebuild --platform android` and `(cd android && ./gradlew assembleRelease)`.
- Verifies both `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_VAULT_PUBLIC_KEY` were baked into `assets/index.android.bundle`.
- Re-signs the APK using `apksigner` into `apps/mobile/build/rugrush-v<version>.apk` (because `expo prebuild` generates a Gradle release config signed with the Android debug key).
- Verifies the signature and deletes the output if the Android Debug certificate is still present.

> Do **not** distribute `apps/mobile/android/app/build/outputs/apk/release/app-release.apk` directly—it is debug-signed. Always ship `apps/mobile/build/rugrush-v<version>.apk`.

---

## 4. Verify the Signed APK

Run from the repository root:

```bash
VERSION="$(node -p "require('./apps/mobile/app.json').expo.version")"
APK="apps/mobile/build/rugrush-v${VERSION}.apk"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
BUILD_TOOLS="$(ls -1d "$SDK"/build-tools/* | sort -V | tail -1)"

ls -lh "$APK"
shasum -a 256 "$APK"
"$BUILD_TOOLS/apksigner" verify --verbose --print-certs "$APK"
"$BUILD_TOOLS/aapt2" dump badging "$APK" | head -n 5
bash apps/mobile/scripts/zip-entry-contains.sh "$APK" assets/index.android.bundle "$(grep '^EXPO_PUBLIC_API_URL=' apps/mobile/.env.production | cut -d= -f2-)"
bash apps/mobile/scripts/zip-entry-contains.sh "$APK" assets/index.android.bundle "$(grep '^EXPO_PUBLIC_VAULT_PUBLIC_KEY=' apps/mobile/.env.production | cut -d= -f2-)"
```

Confirm:
- `apksigner` reports `Verifies`, v2 + v3 schemes `true`, `Number of signers: 1`, and the release certificate DN (not `Android Debug`).
- `aapt2` shows `package: name='com.rugrush.app'`, expected `versionName` and `versionCode`.
- Both bundle checks exit `0`.

Optional device / emulator smoke test before publishing:

```bash
adb install -r "$APK"
```

---

## 5. Publish GitHub Release & Attach APK

Publish directly as `Latest` (add `--draft` instead of `--latest` if you want to review in the GitHub UI first):

```bash
VERSION="$(node -p "require('./apps/mobile/app.json').expo.version")"
APK="apps/mobile/build/rugrush-v${VERSION}.apk"
SHA256="$(shasum -a 256 "$APK" | awk '{print $1}')"

gh release create "v${VERSION}" "$APK" \
  --repo musashi0x/rugrush \
  --target main \
  --title "RugRush v${VERSION}" \
  --latest \
  --notes "## RugRush v${VERSION}

Production Android / Solana Seeker release.

### Verification
\`\`\`
SHA-256 (rugrush-v${VERSION}.apk): ${SHA256}
\`\`\`

### Install
Download \`rugrush-v${VERSION}.apk\` and install via \`adb install -r rugrush-v${VERSION}.apk\` or directly on an Android / Solana Seeker device."
```

### Verify the Published Release

```bash
gh release view "v${VERSION}" --repo musashi0x/rugrush \
  --json tagName,name,isDraft,isPrerelease,url,targetCommitish,assets
```

Confirm:
- `isDraft: false`
- Asset `rugrush-v<version>.apk` is in `state: "uploaded"`
- GitHub's `digest` (`sha256:...`) matches your local `shasum -a 256` output byte-for-byte.

---

## 6. Related Docs

- [Solana dApp Store Publishing Checklist](../dapp-store/CHECKLIST.md)
- [Release Build Script](../apps/mobile/scripts/build-release-apk.sh)
