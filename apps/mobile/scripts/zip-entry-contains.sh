#!/usr/bin/env bash
# Succeeds when the named entry of a zip (an APK is one) contains the text.
#   zip-entry-contains.sh <zip> <entry> <text>
set -euo pipefail
[ "$#" -eq 3 ] || { echo "usage: $0 <zip> <entry> <text>" >&2; exit 2; }
# grep must read to the end: with -q it leaves at the first match, unzip dies on the closed pipe,
# and under pipefail a bundle that does contain the text would count as a failure.
unzip -p "$1" "$2" | LC_ALL=C grep -a -c -F -- "$3" >/dev/null
