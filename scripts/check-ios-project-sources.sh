#!/usr/bin/env bash
#
# Fails when the generated Xcode project is older than the Swift sources.
#
# dayglance-ios/DayGlance.xcodeproj is generated from project.yml by
# `npm run ios:generate` and is not in git, so `git pull` brings new .swift
# files without adding them to the project. Xcode then compiles the new
# version of an existing file against a list that lacks the file it now
# uses, and reports a bare "Cannot find 'X' in scope" (this is how
# AppleIntelligenceMessageHandler went missing from a simulator build while a
# freshly generated archive built fine). Run as the app target's first build
# phase (project.yml), this names the missing files and the fix instead.
#
# Usage: check-ios-project-sources.sh <dayglance-ios dir> <project.pbxproj>
#
# A file counts as in the project when some target compiles it: the
# pbxproj lists each one as "/* Name.swift in Sources */".

set -euo pipefail

IOS_DIR="${1:?usage: check-ios-project-sources.sh <dayglance-ios dir> <project.pbxproj>}"
PBXPROJ="${2:?usage: check-ios-project-sources.sh <dayglance-ios dir> <project.pbxproj>}"

if [ ! -f "$PBXPROJ" ]; then
  echo "error: $PBXPROJ not found" >&2
  exit 1
fi

missing=()
for dir in DayGlance Shared ShareExtension DayGlanceWidget; do
  [ -d "$IOS_DIR/$dir" ] || continue
  while IFS= read -r -d '' file; do
    name="$(basename "$file")"
    if ! grep -qF "/* $name in Sources */" "$PBXPROJ"; then
      missing+=("${file#"$IOS_DIR"/}")
    fi
  done < <(find "$IOS_DIR/$dir" -name '*.swift' -not -path '*/Resources/web/*' -print0)
done

if [ "${#missing[@]}" -gt 0 ]; then
  for file in "${missing[@]}"; do
    echo "error: $file is not in the Xcode project. The project is older than the sources: run 'npm run ios:generate' from the repository root, then build again." >&2
  done
  exit 1
fi

echo "check-ios-project-sources: every Swift source is in the project"
