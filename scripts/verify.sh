#!/bin/bash
# Prove the app works, and keep the proof: the unit tests, a build, and the UI scenarios of
# the features named (default: all of them), with what each left copied into one folder.
#
#   scripts/verify.sh [feature | scenario]… [--evidence DIR] [--no-build] [--no-unit] [--launch]
#   scripts/verify.sh --list      the features, and the scenarios that prove each
#   scripts/verify.sh --doctor    is there a build worth driving? Changes nothing.
#
# A feature is a line of tests/ui/features.txt; a scenario is a file in tests/ui. The evidence
# folder (default build/results/verify) is emptied first and gets:
#   SUMMARY.md, summary.json    what ran, from which commit, and how it went
#   doctor.log, build.log, unit.log
#   ui/<scenario>/              result.json, the snapshots (*.png), app.log (the app's stderr),
#                               run.log (what ui-test.sh printed), and the run's own files
# Exit status is 0 only if everything asked for passed.
#
# WRITEON_BUILD names another command to build with, given the project's folder, where
# scripts/build-app.sh cannot be used. WRITEON_APP names the bundle, as for ui-test.sh.
# --launch adds scripts/launch-check.sh, which opens the app for real for a few seconds
# and needs no other copy of it running; it is left out unless asked for.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Folders and files named by the caller are meant from where the caller stands.
FROM="$PWD"
from_caller() { case "$1" in /*) echo "$1" ;; *) echo "$FROM/$1" ;; esac; }
[ -z "${WRITEON_APP:-}" ] || export WRITEON_APP="$(from_caller "$WRITEON_APP")"
[ -z "${WRITEON_WEB_ROOT:-}" ] || export WRITEON_WEB_ROOT="$(from_caller "$WRITEON_WEB_ROOT")"
# A build command with a slash in it is a path; one without is looked for on the PATH.
case "${WRITEON_BUILD:-}" in */*) WRITEON_BUILD="$(from_caller "$WRITEON_BUILD")" ;; esac
cd "$ROOT"
APP="${WRITEON_APP:-$ROOT/build/Write_On.app}"
BIN="$APP/Contents/MacOS/WriteOn"
MAP="$ROOT/tests/ui/features.txt"
NEVER="ai-live" # asks a real service, with a real key

EVIDENCE="$ROOT/build/results/verify"
build=1
unit=1
launch=0
mode=run
asked=()
while [ $# -gt 0 ]; do
  case "$1" in
    --evidence) EVIDENCE="$(from_caller "${2:?--evidence needs a folder}")"; shift ;;
    --no-build) build=0 ;;
    --no-unit) unit=0 ;;
    --launch) launch=1 ;;
    --list) mode=list ;;
    --doctor) mode=doctor ;;
    -h | --help) sed -n '2,20s/^# \{0,1\}//p' "$0"; exit 0 ;;
    -*) echo "verify: unknown option $1" >&2; exit 2 ;;
    *) asked+=("$1") ;;
  esac
  shift
done

features() { sed -n 's/^\([a-z][a-z0-9-]*\):.*/\1/p' "$MAP"; }
scenarios_of() { awk -v f="$1" 'index($0, f ": ") == 1 || $0 == f ":" { sub(/^[^:]*: */, ""); print }' "$MAP"; }
feature_of() { awk -F': *' -v s="$1" '/^[a-z]/ { n = split($2, a, " "); for (i = 1; i <= n; i++) if (a[i] == s) { print $1; exit } }' "$MAP"; }
all_scenarios() { ls tests/ui/*.js | xargs -n1 basename | sed 's/\.js$//' | grep -v '^_'; }
unmapped() { for s in $(all_scenarios); do [ -n "$(feature_of "$s")" ] || echo "$s"; done; }

if [ "$mode" = list ]; then
  for f in $(features); do printf '%-13s %s\n' "$f" "$(scenarios_of "$f")"; done
  left="$(unmapped | tr '\n' ' ')"
  [ -z "$left" ] || printf '%-13s %s\n' "(no feature)" "$left"
  exit 0
fi

# Is there something worth driving? Reads, and changes nothing.
doctor() {
  local bad=0
  say() { echo "doctor: $1"; }
  for tool in node python3 git; do command -v "$tool" >/dev/null || { say "PROBLEM $tool is not installed"; bad=1; }; done
  if [ -x "$BIN" ]; then
    local built head
    built="$(plutil -extract WriteOnCommit raw -o - "$APP/Contents/Info.plist" 2>/dev/null || echo "?")"
    head="$(git rev-parse --short HEAD 2>/dev/null || echo "?")"
    say "the app is $APP, version $(plutil -extract CFBundleShortVersionString raw -o - "$APP/Contents/Info.plist"), built from $built"
    [ "$built" = "$head" ] || { say "PROBLEM it was built from $built and the working copy is at $head: build again"; bad=1; }
    if [ -n "$(find Sources packaging -newer "$BIN" -type f 2>/dev/null | head -1)" ]; then
      say "PROBLEM Sources or packaging changed after the build: build again (changes under web/ need no build)"; bad=1
    fi
  else
    say "PROBLEM there is no build at $APP"; bad=1
  fi
  [ -f "${WRITEON_WEB_ROOT:-$ROOT/web}/index.html" ] || { say "PROBLEM the page (web/index.html) is missing"; bad=1; }
  # WebKit lays out a page only where someone is logged in at the console, locked or not.
  [ "$(stat -f %Su /dev/console)" = "$(id -un)" ] || { say "PROBLEM $(id -un) is not logged in at the Mac's console: scenarios would time out"; bad=1; }
  local runs
  runs="$(pgrep -f -- "$BIN --ui-test" || true)"
  [ -z "$runs" ] || { say "PROBLEM a scripted run of this build is going already (pid $(echo $runs)): two runs of one scenario share a results folder"; bad=1; }
  # Saved settings belong to every copy of the app at once. A run fails if they change while
  # it goes, and a copy that someone has open may change them.
  local open
  open="$(pgrep -f "Write_On.app/Contents/MacOS/WriteOn" | while read -r pid; do ps -o args= -p "$pid" | grep -qv -- "--ui-test" && echo "$pid"; done || true)"
  [ -z "$open" ] || say "note: a copy of Write On is open (pid $(echo $open)). If it saves a setting during a run, that run fails with \"changed the app's saved settings\": run it again, and leave the open copy alone"
  local left
  left="$(unmapped | tr '\n' ' ')"
  [ -z "$left" ] || say "note: no feature in tests/ui/features.txt names: $left"
  [ "$bad" -eq 0 ] && say "ready" || say "NOT READY"
  return "$bad"
}

if [ "$mode" = doctor ]; then doctor; exit $?; fi

# What to run: each name asked for is a feature or a scenario. Nothing asked for is everything.
wanted=()
add() { # a scenario, after the one whose state it starts from, and once
  local s="$1" before
  if [ "$s" = "$NEVER" ]; then
    echo "verify: $NEVER asks a real service with a real key, and verify.sh never runs it. Run it yourself: scripts/ui-test.sh $NEVER --ai live" >&2
    exit 2
  fi
  [ -f "tests/ui/$s.js" ] || { echo "verify: no scenario tests/ui/$s.js (named in tests/ui/features.txt?)" >&2; exit 2; }
  case " ${wanted[*]-} " in *" $s "*) return ;; esac
  before="$(sed -n '1s|^// launch: .*--state build/results/ui/\([^/]*\)/state.*|\1|p' "tests/ui/$s.js")"
  [ -z "$before" ] || add "$before"
  wanted+=("$s")
}
if [ ${#asked[@]} -eq 0 ]; then
  for f in $(features); do for s in $(scenarios_of "$f"); do [ "$s" = "$NEVER" ] || add "$s"; done; done
  for s in $(unmapped); do add "$s"; done
else
  for name in "${asked[@]}"; do
    found="$(scenarios_of "$name")"
    if [ -n "$found" ]; then for s in $found; do add "$s"; done; else add "$name"; fi
  done
fi

rm -rf "$EVIDENCE"
mkdir -p "$EVIDENCE/ui"
EVIDENCE="$(cd "$EVIDENCE" && pwd)"
failed=()

if [ "$unit" = 1 ]; then
  if npm test --silent >"$EVIDENCE/unit.log" 2>&1; then :; else failed+=("unit"); fi
  echo "unit: $({ grep -E '^ℹ (tests|pass|fail)' "$EVIDENCE/unit.log" || echo "ℹ no count (see unit.log)"; } | sed 's/^ℹ //' | tr '\n' ' ')"
fi

if [ "$build" = 1 ]; then
  if [ -n "${WRITEON_BUILD:-}" ]; then builder=("$WRITEON_BUILD" "$ROOT"); else builder=(scripts/build-app.sh); fi
  if "${builder[@]}" >"$EVIDENCE/build.log" 2>&1; then
    echo "build: $(tail -1 "$EVIDENCE/build.log")"
  else
    tail -20 "$EVIDENCE/build.log"
    failed+=("build")
  fi
fi

ready=1
status=0
doctor >"$EVIDENCE/doctor.log" 2>&1 || status=$?
cat "$EVIDENCE/doctor.log"
[ "$status" -eq 0 ] || { ready=0; failed+=("doctor"); }
ran=()

if [ "$ready" = 1 ]; then
  for s in "${wanted[@]}"; do
    status=0
    scripts/ui-test.sh "$s" --ai mock >"$EVIDENCE/ui-run.log" 2>&1 || status=$?
    ran+=("$s")
    # ui-test.sh prints the app's stderr before its own verdict, so the verdict is looked for.
    verdict="$(grep -E '^(PASS|FAIL) ' "$EVIDENCE/ui-run.log" | tail -1 || true)"
    if [ "$status" -eq 0 ]; then
      echo "${verdict:-PASS $s}"
    else
      echo "${verdict:-FAIL $s: no verdict was printed (ui/$s/run.log)}"
      why="$(grep '✖' "$EVIDENCE/ui-run.log" | head -12 || true)"
      if [ -n "$why" ]; then echo "$why"; else tail -5 "$EVIDENCE/ui-run.log"; fi
      failed+=("$s")
    fi
    # What the run left goes with the proof. Its home folder goes too, so that anything the
    # app kept there can be seen (it should be empty).
    mkdir -p "$EVIDENCE/ui/$s"
    [ ! -d "build/results/ui/$s" ] || cp -R "build/results/ui/$s/." "$EVIDENCE/ui/$s/"
    mv "$EVIDENCE/ui-run.log" "$EVIDENCE/ui/$s/run.log"
  done
fi

if [ "$launch" = 1 ] && [ "$ready" = 1 ]; then
  if scripts/launch-check.sh >"$EVIDENCE/launch.log" 2>&1; then :; else failed+=("launch-check"); fi
  cat "$EVIDENCE/launch.log"
fi

# Only what ran is reported as run. If the doctor said no, nothing ran, and that is said.
notrun=""
[ "$ready" = 1 ] || notrun="${wanted[*]-}"
python3 -I - "$EVIDENCE" "$APP" "$MAP" "${failed[*]-}" "$notrun" ${ran[@]+"${ran[@]}"} <<'PY'
import json, os, plistlib, subprocess, sys, time
evidence, app, feature_map, failed, not_run = sys.argv[1:6]
wanted = sys.argv[6:]
not_run = not_run.split()
def git(*a):
    try: return subprocess.run(["git", *a], capture_output=True, text=True).stdout.strip()
    except OSError: return ""
features = {}
for line in open(feature_map):
    if line[:1].isalpha() and ":" in line:
        name, rest = line.split(":", 1)
        for s in rest.split(): features[s] = name
try: info = plistlib.load(open(os.path.join(app, "Contents/Info.plist"), "rb"))
except OSError: info = {}
unit = {}
try:
    for line in open(os.path.join(evidence, "unit.log")):
        parts = line.split()
        if len(parts) == 3 and parts[0] == "ℹ" and parts[1] in ("tests", "pass", "fail"): unit[parts[1]] = int(parts[2])
except OSError: pass
runs = []
for s in wanted:
    folder = os.path.join(evidence, "ui", s)
    try: r = json.load(open(os.path.join(folder, "result.json")))
    except (OSError, ValueError): r = {"ok": False, "failures": ["the app left no result.json"], "snapshots": [], "durationMs": 0}
    kept = []
    home = os.path.join(folder, "home")
    for base, _, files in os.walk(home): kept += [os.path.relpath(os.path.join(base, f), home) for f in files]
    runs.append({"scenario": s, "feature": features.get(s, ""), "ok": r["ok"], "durationMs": r["durationMs"],
                 "snapshots": r["snapshots"], "failures": r["failures"], "keptInHome": sorted(kept)})
failed = [f for f in failed.split(" ") if f] if failed else []
ok = not failed and all(r["ok"] for r in runs)
summary = {
    "ok": ok,
    "when": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    "commit": git("rev-parse", "HEAD"),
    "branch": git("rev-parse", "--abbrev-ref", "HEAD"),
    "source": git("describe", "--tags", "--match", "v[0-9]*", "--dirty"),
    "uncommitted": [l for l in git("status", "--porcelain").splitlines() if l],
    "app": {"version": info.get("CFBundleShortVersionString"), "builtFrom": info.get("WriteOnCommit"), "source": info.get("WriteOnSource")},
    "macOS": subprocess.run(["sw_vers", "-productVersion"], capture_output=True, text=True).stdout.strip(),
    "unit": unit,
    "failed": failed,
    "notRun": not_run,
    "scenarios": runs,
}
json.dump(summary, open(os.path.join(evidence, "summary.json"), "w"), indent=2, ensure_ascii=False)
lines = [f"# Write On verification: {'PASS' if ok else 'FAIL'}", "",
         f"- when: {summary['when']}",
         f"- commit: {summary['commit']} ({summary['source']}, branch {summary['branch']}, {len(summary['uncommitted'])} uncommitted change(s))",
         f"- app: version {summary['app']['version']}, built from {summary['app']['builtFrom']}",
         f"- macOS: {summary['macOS']}"]
if unit: lines.append(f"- unit tests: {unit.get('pass', 0)} of {unit.get('tests', 0)} pass, {unit.get('fail', 0)} fail (unit.log)")
if failed: lines.append(f"- failed: {', '.join(failed)}")
if not_run: lines.append(f"- not run, because the doctor found a problem (doctor.log): {', '.join(not_run)}")
lines += ["", "| feature | scenario | result | ms | snapshots |", "|---|---|---|---|---|"]
for r in runs:
    shots = " ".join(f"[{n}](ui/{r['scenario']}/{n})" for n in r["snapshots"])
    lines.append(f"| {r['feature']} | [{r['scenario']}](ui/{r['scenario']}/result.json) | {'pass' if r['ok'] else 'FAIL'} | {r['durationMs']} | {shots} |")
for r in runs:
    if r["failures"]:
        lines += ["", f"## {r['scenario']}"] + [f"- {f}" for f in r["failures"]]
    if r["keptInHome"]:
        lines += ["", f"## {r['scenario']} wrote to its home folder"] + [f"- {f}" for f in r["keptInHome"]]
open(os.path.join(evidence, "SUMMARY.md"), "w").write("\n".join(lines) + "\n")
PY

if [ ${#failed[@]} -eq 0 ]; then
  echo "verify: all green (${#ran[@]} scenario(s)); evidence in $EVIDENCE"
else
  [ "$ready" = 1 ] || echo "verify: no scenario was run: the doctor found a problem"
  echo "verify: FAILED: ${failed[*]}; evidence in $EVIDENCE"
  exit 1
fi
