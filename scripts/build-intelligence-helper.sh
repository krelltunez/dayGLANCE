#!/usr/bin/env bash
#
# Compiles the macOS Apple Intelligence helper (the Foundation Models
# framework: Apple's on-device language model) to a universal (x64 + arm64)
# binary that electron-builder bundles into the app via `mac.extraResources`.
# It is the desktop leg of the "Apple Intelligence" AI provider: see
# electron/intelligence.ts and docs/apple-intelligence.md.
#
# Output: electron/native/intelligence-helper/build/dayglance-intelligence-helper
#
# Two sources go into it: the helper's own main.swift (the pipe) and
# dayglance-ios/DayGlance/Bridges/AppleIntelligenceCore.swift (the model
# calls), the same file the iPhone app compiles.
#
# THE SDK MATTERS. The framework is in the macOS 26 SDK (Xcode 26) and later.
# Built with an older SDK the helper still compiles and ships, but it answers
# "unsupported" on every Mac and the app never offers the provider. So this
# script does not just use the selected Xcode: it uses the first one it finds
# whose SDK has the framework, and says loudly when there is none.
#
# The helper runs on macOS 11 and later like the others: the framework is
# weak-linked and every use is behind an availability check. The Intel half
# never references it at all (no Intel Mac runs Apple Intelligence).
#
# No-op (exit 0) on non-macOS hosts or when `swiftc` is unavailable, so the rest
# of the build pipeline still runs on Linux/Windows/CI.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HELPER_DIR="$ROOT/electron/native/intelligence-helper"
SRC="$HELPER_DIR/Sources/main.swift"
CORE="$ROOT/dayglance-ios/DayGlance/Bridges/AppleIntelligenceCore.swift"
OUT_DIR="$HELPER_DIR/build"
OUT="$OUT_DIR/dayglance-intelligence-helper"

if [[ "$(uname)" != "Darwin" ]]; then
  echo "build-intelligence-helper: skipping (not macOS)"
  exit 0
fi

if ! command -v swiftc >/dev/null 2>&1; then
  echo "build-intelligence-helper: skipping (swiftc not found — install Xcode command line tools)"
  exit 0
fi

has_framework() {
  local sdk
  sdk="$(DEVELOPER_DIR="$1" xcrun --sdk macosx --show-sdk-path 2>/dev/null)" || return 1
  [[ -d "$sdk/System/Library/Frameworks/FoundationModels.framework" ]]
}

# The selected toolchain first, then every installed Xcode, newest first.
DEVELOPER=""
SELECTED="$(xcode-select -p 2>/dev/null || true)"
CANDIDATES=()
[[ -n "$SELECTED" ]] && CANDIDATES+=("$SELECTED")
while IFS= read -r app; do
  [[ -n "$app" ]] && CANDIDATES+=("$app/Contents/Developer")
done < <(ls -d /Applications/Xcode*.app 2>/dev/null | sort -rV)
for dir in "${CANDIDATES[@]}"; do
  if has_framework "$dir"; then DEVELOPER="$dir"; break; fi
done

WEAK=()
if [[ -n "$DEVELOPER" ]]; then
  echo "build-intelligence-helper: using $DEVELOPER"
  WEAK=(-Xlinker -weak_framework -Xlinker FoundationModels)
else
  DEVELOPER="$SELECTED"
  MSG="no installed Xcode has the macOS 26 SDK (FoundationModels). The helper will be built WITHOUT the on-device model: the Mac app will not offer Apple Intelligence. Install Xcode 26 or later."
  echo "build-intelligence-helper: WARNING: $MSG" >&2
  # Shown on the workflow run's summary page when this is a GitHub runner.
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then echo "::warning title=Apple Intelligence helper::$MSG"; fi
fi

mkdir -p "$OUT_DIR"

run_swiftc() {
  if [[ -n "$DEVELOPER" ]]; then DEVELOPER_DIR="$DEVELOPER" xcrun swiftc "$@"; else swiftc "$@"; fi
}

echo "build-intelligence-helper: compiling universal binary → $OUT"
run_swiftc -O -swift-version 5 \
  -framework Foundation \
  ${WEAK[@]+"${WEAK[@]}"} \
  -target arm64-apple-macos11.0 \
  -o "$OUT_DIR/dayglance-intelligence-helper-arm64" \
  "$SRC" "$CORE"

run_swiftc -O -swift-version 5 \
  -framework Foundation \
  -target x86_64-apple-macos11.0 \
  -o "$OUT_DIR/dayglance-intelligence-helper-x64" \
  "$SRC" "$CORE"

lipo -create \
  "$OUT_DIR/dayglance-intelligence-helper-arm64" \
  "$OUT_DIR/dayglance-intelligence-helper-x64" \
  -output "$OUT"

rm -f "$OUT_DIR/dayglance-intelligence-helper-arm64" "$OUT_DIR/dayglance-intelligence-helper-x64"
chmod +x "$OUT"

echo "build-intelligence-helper: done"
lipo -info "$OUT" || true
# The framework must be an optional dependency, or the helper cannot start on
# a Mac older than macOS 26. Fail the build rather than ship that.
if otool -arch arm64 -L "$OUT" | grep -q FoundationModels; then
  if otool -arch arm64 -L "$OUT" | grep FoundationModels | grep -vq weak; then
    echo "build-intelligence-helper: ERROR: FoundationModels is not weak-linked" >&2
    exit 1
  fi
  echo "build-intelligence-helper: FoundationModels is weak-linked"
fi
