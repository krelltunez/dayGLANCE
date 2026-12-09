#!/usr/bin/env bash
#
# Asserts that a built DayGlance.app links FoundationModels, and only weakly.
#
# The app deploys to iOS 16 and FoundationModels arrived in iOS 26
# (docs/apple-intelligence.md). If the binary records the framework as a
# required library, dyld refuses to start the app on iOS 16 to 25: no app
# code runs and there is no app crash log, and no device on iOS 26 or later
# shows it. project.yml weak-links it explicitly; this checks the result on
# the binary actually built, Debug simulator and Release device alike.
#
# Usage: verify-ios-weak-link.sh <path/to/DayGlance.app>

set -euo pipefail

APP="${1:?usage: verify-ios-weak-link.sh <path/to/DayGlance.app>}"
if [ ! -d "$APP" ]; then
  echo "::error::built app not found at $APP"
  exit 1
fi

# A Debug build keeps the code in DayGlance.debug.dylib; a Release build in
# the executable itself.
LINKS=$(for bin in "$APP/DayGlance" "$APP"/*.dylib; do [ -f "$bin" ] && otool -L "$bin"; done | grep FoundationModels || true)
echo "$LINKS"
if [ -z "$LINKS" ]; then
  echo "::error::FoundationModels is not linked in $APP: AppleIntelligenceCore.swift compiled to its stand-in."
  exit 1
fi
if echo "$LINKS" | grep -v weak | grep -q .; then
  echo "::error::FoundationModels is linked as a required library in $APP: the app would not launch before iOS 26."
  exit 1
fi
echo "FoundationModels is linked, and only weakly, in $APP."
