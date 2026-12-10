#!/usr/bin/env bash
# Builds the release APK and signs it with the RugRush release key.
#
#   RUGRUSH_KEYSTORE=~/.rugrush/rugrush-release.keystore RUGRUSH_KS_PASS=... npm run apk:release
#
# Reads the public build settings from apps/mobile/.env.production (untracked):
#   EXPO_PUBLIC_API_URL=https://<your-worker>          must be https
#   EXPO_PUBLIC_VAULT_PUBLIC_KEY=<vault public key>    must match the deployed API's vault
#   EXPO_PUBLIC_SOLANA_RPC_URL=...                     optional
#
# Why re-sign: `expo prebuild` generates a Gradle project whose release build is signed with the
# Android debug key. Stores reject that key, and an update must carry the same key as the first
# upload, so the APK is re-signed here and the result is checked before it is handed out.
#
# Output: apps/mobile/build/rugrush-v<version>.apk
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE="${RUGRUSH_ENV_FILE:-.env.production}"
KEY_ALIAS="${RUGRUSH_KEY_ALIAS:-rugrush}"

fail() { echo "error: $*" >&2; exit 1; }

# ---- 1. settings -------------------------------------------------------------------------------
[ -f "$ENV_FILE" ] || fail "$ENV_FILE not found. Create it with EXPO_PUBLIC_API_URL and EXPO_PUBLIC_VAULT_PUBLIC_KEY."

trim() {
  local v="$1"
  v="${v#"${v%%[![:space:]]*}"}"
  v="${v%"${v##*[![:space:]]}"}"
  printf '%s' "$v"
}

# Only EXPO_PUBLIC_* lines are read, and they are never evaluated as shell
PINNED=" "
while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  case "$line" in
    EXPO_PUBLIC_*=*)
      name="$(trim "${line%%=*}")"
      [[ "$name" =~ ^EXPO_PUBLIC_[A-Z0-9_]+$ ]] || continue
      value="$(trim "${line#*=}")"
      case "$value" in
        \"*|\'*) ;;
        # A comment after an unquoted value is not part of it
        *) value="$(trim "${value%%[[:space:]]#*}")" ;;
      esac
      value="${value#\"}"; value="${value%\"}"
      value="${value#\'}"; value="${value%\'}"
      export "$name=$value"
      PINNED="$PINNED$name "
      ;;
  esac
done < "$ENV_FILE"

API_URL="${EXPO_PUBLIC_API_URL:-}"
VAULT="${EXPO_PUBLIC_VAULT_PUBLIC_KEY:-}"
case "$API_URL" in
  https://*) ;;
  *) fail "API URL must be https (EXPO_PUBLIC_API_URL in $ENV_FILE is '${API_URL}'). A release build cannot reach a plain-http or local server." ;;
esac
[[ "$API_URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^[:space:]]*)?$ ]] \
  || fail "API URL is not a plain URL (EXPO_PUBLIC_API_URL in $ENV_FILE is '${API_URL}')."
[ -n "$VAULT" ] || fail "EXPO_PUBLIC_VAULT_PUBLIC_KEY is empty in $ENV_FILE. Without it the app refuses every wager."
echo "› API URL: $API_URL"

# Expo also reads the other .env files, and anything they set that the settings file does not
# pin would be built in silently
for other in .env .env.local .env.production.local; do
  [ -f "$other" ] && [ "$other" != "$ENV_FILE" ] || continue
  for name in $(grep -oE '^[[:space:]]*EXPO_PUBLIC_[A-Z0-9_]+' "$other" | tr -d '[:space:]' | sort -u); do
    case "$PINNED" in
      *" $name "*) ;;
      *) echo "note: $other sets $name, which $ENV_FILE does not: its value will be built in." >&2 ;;
    esac
  done
done

# ---- 2. signing inputs, checked before the long build ------------------------------------------
[ -n "${RUGRUSH_KEYSTORE:-}" ] || fail "RUGRUSH_KEYSTORE is not set (path of the release keystore)."
[ -f "$RUGRUSH_KEYSTORE" ] || fail "keystore not found: $RUGRUSH_KEYSTORE"
[ -n "${RUGRUSH_KS_PASS:-}" ] || fail "RUGRUSH_KS_PASS is not set (keystore password)."

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
APKSIGNER="$(ls -1 "$SDK"/build-tools/*/apksigner 2>/dev/null | sort -V | tail -1 || true)"
[ -n "$APKSIGNER" ] || fail "apksigner not found under $SDK/build-tools. Install the Android SDK build-tools."

VERSION="$(node -p "require('./app.json').expo.version")"
OUT_DIR="build"
OUT="$OUT_DIR/rugrush-v$VERSION.apk"

# ---- 3. build ----------------------------------------------------------------------------------
echo "› Building RugRush $VERSION against $API_URL"
export NODE_ENV=production
CI=1 npx expo prebuild --platform android
(cd android && ./gradlew assembleRelease)

UNSIGNED="android/app/build/outputs/apk/release/app-release.apk"
[ -f "$UNSIGNED" ] || fail "Gradle did not produce $UNSIGNED"

# The settings are baked into the JS bundle at build time: make sure these are the ones that got in
"$(dirname "$0")/zip-entry-contains.sh" "$UNSIGNED" assets/index.android.bundle "$API_URL" \
  || fail "the built bundle does not contain $API_URL (a .env.local may be overriding it)."
"$(dirname "$0")/zip-entry-contains.sh" "$UNSIGNED" assets/index.android.bundle "$VAULT" \
  || fail "the built bundle does not contain the vault key from $ENV_FILE (a .env.local may be overriding it)."

# ---- 4. sign and verify ------------------------------------------------------------------------
mkdir -p "$OUT_DIR"
cp "$UNSIGNED" "$OUT"
"$APKSIGNER" sign --ks "$RUGRUSH_KEYSTORE" --ks-key-alias "$KEY_ALIAS" --ks-pass env:RUGRUSH_KS_PASS "$OUT"
rm -f "$OUT.idsig"

# An APK that does not verify must not be left where it could be handed out
CERTS="$("$APKSIGNER" verify --print-certs "$OUT")" || { rm -f "$OUT"; fail "apksigner could not verify the signed APK."; }
# The label differs between build-tools versions ("Signer #1 certificate DN", "V2 Signer: certificate DN")
echo "$CERTS" | grep -q "certificate DN" || { rm -f "$OUT"; fail "apksigner printed no certificate for the signed APK."; }
if echo "$CERTS" | grep -qi "Android Debug"; then
  rm -f "$OUT"
  fail "the APK is still signed with the Android debug key."
fi

echo "$CERTS" | grep "certificate \(DN\|SHA-256\)"
echo "✓ $(pwd)/$OUT"
