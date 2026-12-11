#!/bin/bash
# Build build/Write_On.app with SwiftPM and the Command Line Tools (no Xcode needed).
#   scripts/build-app.sh [release|debug]
# The app is built for Apple silicon only.
# WRITEON_APP names another place for the bundle, so that a copy can be built and tested
# while the one in build/ is open.
# WRITEON_BUILD_MODE=swiftc skips SwiftPM and compiles directly with swiftc; otherwise
# SwiftPM is tried first and direct swiftc is used as an automatic fallback when Command
# Line Tools hits the Swift 6.3.2 PackageDescription manifest link failure.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CONFIG="${1:-release}"
APP="${WRITEON_APP:-$ROOT/build/Write_On.app}"

compile_with_swiftc() {
  local out="$ROOT/.build/manual/$CONFIG"
  local flags=(-swift-version 5 -target arm64-apple-macosx13.0)
  if [ "$CONFIG" = release ]; then flags+=(-O); else flags+=(-Onone -g); fi
  mkdir -p "$out"
  swiftc "${flags[@]}" -module-name WriteOn "$ROOT"/Sources/WriteOn/*.swift -o "$out/WriteOn"
  if [ -d "$ROOT/Sources/WriteOnCLI" ]; then
    swiftc "${flags[@]}" -module-name WriteOnCLI "$ROOT"/Sources/WriteOnCLI/*.swift -o "$out/WriteOnCLI"
  fi
  BIN_DIR="$out"
}

BIN_DIR=""
if [ "${WRITEON_BUILD_MODE:-}" = "swiftc" ]; then
  compile_with_swiftc
else
  # The build has a folder of its own. SwiftPM keeps one plan to a folder, and in one that it
  # shares with a plain `swift build`, a build can be handed the wrong plan, and fail.
  build=(swift build -c "$CONFIG" --package-path "$ROOT" --scratch-path "$ROOT/.build/arm64" --arch arm64)
  build_log="$(mktemp)"
  trap 'rm -f "$build_log"' EXIT
  if "${build[@]}" >"$build_log" 2>&1; then
    cat "$build_log"
    BIN_DIR="$("${build[@]}" --show-bin-path)"
  elif grep -qE "PackageDescription|manifest.*link|ld: symbol\(s\) not found" "$build_log"; then
    echo "build-app: SwiftPM manifest linking failed on this CLT; falling back to swiftc" >&2
    compile_with_swiftc
  else
    cat "$build_log" >&2
    exit 1
  fi
fi

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$APP/Contents/SharedSupport/bin"
cp "$BIN_DIR/WriteOn" "$APP/Contents/MacOS/WriteOn"
if [ -f "$BIN_DIR/WriteOnCLI" ]; then
  cp "$BIN_DIR/WriteOnCLI" "$APP/Contents/SharedSupport/bin/writeon"
fi
# A release build may go to someone else's Mac. What a debugger would use to find the source
# names every file by its full path on the Mac that built it, home folder and all, so it is
# taken out. (The signature this breaks is made again below.)
if [ "$CONFIG" = release ]; then
  strip -S -no_code_signature_warning "$APP/Contents/MacOS/WriteOn"
  [ -f "$APP/Contents/SharedSupport/bin/writeon" ] && strip -S -no_code_signature_warning "$APP/Contents/SharedSupport/bin/writeon"
fi
[ -f "$APP/Contents/SharedSupport/bin/writeon" ] && codesign --force --sign - "$APP/Contents/SharedSupport/bin/writeon" >/dev/null 2>&1 || true
cp "$ROOT/packaging/Info.plist" "$APP/Contents/Info.plist"
# The name the app shows, Write On (the file is Write_On.app).
cp -R "$ROOT/packaging/en.lproj" "$APP/Contents/Resources/en.lproj"
# Where the build came from, as git names it: v1.0.1 at a release's tag, v1.0.1-1-g0ce718c a
# commit after it, and -dirty on the end with changes not committed; and the commit itself.
# About shows the commit for a release and the rest for any other build.
# A copy with no history has nothing to say.
if [ "$(git -C "$ROOT" rev-parse --show-toplevel 2>/dev/null)" = "$(cd "$ROOT" && pwd -P)" ]; then
  SOURCE="$(git -C "$ROOT" describe --tags --match 'v[0-9]*' --dirty 2>/dev/null || true)"
  COMMIT="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || true)"
  [ -z "$SOURCE" ] || plutil -insert WriteOnSource -string "$SOURCE" "$APP/Contents/Info.plist"
  [ -z "$COMMIT" ] || plutil -insert WriteOnCommit -string "$COMMIT" "$APP/Contents/Info.plist"
fi
# The page ships as one minified bundle: web/dist/app.js and the static files beside it.
node "$ROOT/scripts/build-web.mjs" --minify
cp -R "$ROOT/web" "$APP/Contents/Resources/web"
rm -rf "$APP/Contents/Resources/web/src"
# The icon is drawn by a script and kept in the repository; it is drawn again only if missing.
[ -f "$ROOT/packaging/AppIcon.icns" ] || swift "$ROOT/scripts/make-icon.swift" >/dev/null
cp "$ROOT/packaging/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
# The signature (scripts/sign-app.sh): this Mac's own identity where it has one, so that every
# build has the same designated requirement, and ad hoc elsewhere.
SIGNED="$("$ROOT/scripts/sign-app.sh" "$APP")"
if [ "$SIGNED" = "signed ad hoc" ]; then echo "built $APP"; else echo "built $APP, $SIGNED"; fi
