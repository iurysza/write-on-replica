#!/bin/bash
# Run the three measurements a change is judged by (typing, launch, scroll) several times
# over, and write what each run found and the median, least and most across the runs.
#   scripts/bench-all.sh [--runs N] [--out DIR]
# N is 5 unless given. DIR is build/results/bench-all unless given; it gets raw/run-N/<name>.json
# for every run, summary.json and summary.md.
# WRITEON_APP names the bundle, if not build/Write_On.app, and WRITEON_WEB_ROOT the page it
# shows, if not this working copy's web/: so the same measurements run on any build.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUNS=5
OUT="$ROOT/build/results/bench-all"
while [ $# -gt 0 ]; do
  case "$1" in
    --runs) RUNS="${2:?--runs needs a number}"; shift 2 ;;
    --out) OUT="${2:?--out needs a folder}"; shift 2 ;;
    *) echo "usage: bench-all.sh [--runs N] [--out DIR]" >&2; exit 2 ;;
  esac
done
case "$RUNS" in ''|*[!0-9]*) RUNS=0 ;; *) RUNS=$((10#$RUNS)) ;; esac
case "$RUNS" in 0) echo "bench-all: --runs needs a number above 0" >&2; exit 2 ;; esac
APP="${WRITEON_APP:-$ROOT/build/Write_On.app}"
WEB="${WRITEON_WEB_ROOT:-$ROOT/web}"
[ -x "$APP/Contents/MacOS/WriteOn" ] || { echo "bench-all: no app at $APP (build it, or name one with WRITEON_APP)" >&2; exit 2; }
[ -f "$WEB/index.html" ] || { echo "bench-all: no page at $WEB" >&2; exit 2; }
# bench.sh works from the project's folder, so a path given from anywhere else is made whole here.
APP="$(cd "$APP" && pwd)"
WEB="$(cd "$WEB" && pwd)"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
rm -rf "$OUT/raw" "$OUT/summary.json" "$OUT/summary.md"
NAMES=(launch typing scroll)

plist() { plutil -extract "$1" raw "$APP/Contents/Info.plist" 2>/dev/null || echo "?"; }
node -e '
const [app, web, version, source, commit, runs, load, machine, memory, os, when] = process.argv.slice(1);
process.stdout.write(JSON.stringify({
  app, page: web, version: `${version} (${source}, ${commit})`, runs: Number(runs), when,
  machine: `${machine}, ${Math.round(memory / 2 ** 30)} GB, macOS ${os}`, "load average at the start": load,
}, null, 2));
' "$APP" "$WEB" "$(plist CFBundleShortVersionString)" "$(plist WriteOnSource)" "$(plist WriteOnCommit)" "$RUNS" \
  "$(sysctl -n vm.loadavg | tr -d '{}' | xargs)" "$(sysctl -n machdep.cpu.brand_string)" "$(sysctl -n hw.memsize)" \
  "$(sw_vers -productVersion)" "$(date '+%Y-%m-%d %H:%M %z')" >"$OUT/about.json"

for run in $(seq "$RUNS"); do
  mkdir -p "$OUT/raw/run-$run"
  for name in "${NAMES[@]}"; do
    echo "── run $run of $RUNS: $name"
    WRITEON_APP="$APP" WRITEON_WEB_ROOT="$WEB" "$ROOT/scripts/bench.sh" "$name" || { echo "bench-all: $name failed in run $run" >&2; exit 1; }
    cp "$ROOT/build/results/bench/$name/result.json" "$OUT/raw/run-$run/$name.json"
  done
done
echo
node "$ROOT/tests/perf/summary.mjs" "$OUT" "$OUT/about.json"
echo "bench-all: wrote $OUT/summary.md, summary.json and raw/"
