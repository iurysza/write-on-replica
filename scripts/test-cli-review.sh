#!/bin/bash
# End-to-end CLI integration test for Write On's local control socket and `writeon` CLI.
# Launches the worktree's Write_On.app offscreen with an isolated --control-socket and home,
# exercises every read/review CLI command and error case, and verifies direct edits are blocked.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="${WRITEON_APP:-$ROOT/build/Write_On.app}"
APP_BIN="$APP/Contents/MacOS/WriteOn"

if [ -x "$APP/Contents/SharedSupport/bin/writeon" ]; then
  CLI_BIN="$APP/Contents/SharedSupport/bin/writeon"
elif [ -x "$ROOT/.build/manual/WriteOnCLI" ]; then
  CLI_BIN="$ROOT/.build/manual/WriteOnCLI"
else
  echo "test-cli-review: missing compiled writeon CLI binary under $APP/Contents/SharedSupport/bin/writeon" >&2
  exit 2
fi
[ -x "$APP_BIN" ] || { echo "test-cli-review: missing app binary at $APP_BIN" >&2; exit 2; }

TMP="$(mktemp -d /tmp/writeon-cli-XXXXXX)"
SOCK="$TMP/control.sock"
OUT="$TMP/out"
HOME_DIR="$TMP/home"
SCENARIO="$TMP/scenario.js"
mkdir -p "$OUT" "$HOME_DIR"

APP_PID=""
cleanup() {
  if [ -n "$APP_PID" ]; then
    kill "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT

# 1. Verify clear non-zero exit when Write On is not running at the target socket.
set +e
ERR_OUT="$("$CLI_BIN" --socket "$SOCK" windows --json 2>&1)"
ERR_CODE=$?
set -e
[ "$ERR_CODE" -ne 0 ] || { echo "FAIL: expected non-zero exit when socket is absent" >&2; exit 1; }
echo "$ERR_OUT" | grep -q "connection_failed" || { echo "FAIL: expected connection_failed error, got: $ERR_OUT" >&2; exit 1; }
echo "PASS offline connection error"

# 2. Verify disallowed direct-edit commands are rejected with exit code 2.
for bad_cmd in edit insert replace delete bold italic ghost; do
  set +e
  "$CLI_BIN" --socket "$SOCK" "$bad_cmd" >/dev/null 2>&1
  code=$?
  set -e
  [ "$code" -eq 2 ] || { echo "FAIL: expected exit 2 for disallowed command '$bad_cmd', got $code" >&2; exit 1; }
done
echo "PASS disallowed direct-edit commands rejected"

# 3. Launch Write On offscreen with isolated home and control socket.
ln -s "$ROOT/tests/ui/_harness.js" "$TMP/_harness.js"
cat >"$SCENARIO" <<'EOF'
const { editor, ui } = window.writeOn;
ui.set({ read: true });
editor.setState({
  html: [
    '<p># CLI Integration Draft</p>',
    '<p><br></p>',
    '<p>This clear opening feels very good and sets a steady rhythm for readers.</p>',
    '<p><br></p>',
    '<p>The closing paragraph keeps a steady rhythm all the way to the end.</p>',
  ].join(''),
  groups: {},
  overflow: '',
});
await new Promise((resolve) => setTimeout(resolve, 25000));
EOF

CFFIXED_USER_HOME="$HOME_DIR" WRITEON_WEB_ROOT="$ROOT/web" \
  "$APP_BIN" --ui-test "$SCENARIO" --out "$OUT" --timeout 30 --control-socket "$SOCK" \
  >"$TMP/app.log" 2>&1 &
APP_PID=$!

# Wait for control socket AND ready window with our loaded document.
READY=0
for _ in $(seq 100); do
  if [ -S "$SOCK" ]; then
    WIN_JSON="$("$CLI_BIN" --socket "$SOCK" windows --json 2>/dev/null || true)"
    if echo "$WIN_JSON" | python3 -I -c '
import json, sys
try:
    d = json.load(sys.stdin)
    ws = d.get("windows", [])
    sys.exit(0 if ws and ws[0].get("words", 0) >= 20 else 1)
except Exception:
    sys.exit(1)
'; then
      READY=1
      break
    fi
  fi
  kill -0 "$APP_PID" 2>/dev/null || { echo "FAIL: WriteOn exited early:"; cat "$TMP/app.log" >&2; exit 1; }
  sleep 0.1
done
[ "$READY" -eq 1 ] || { echo "FAIL: timed out waiting for WriteOn control socket at $SOCK"; cat "$TMP/app.log" >&2; exit 1; }

# 4. Run full end-to-end verification in Python invoking the real `writeon` binary.
python3 -I - "$CLI_BIN" "$SOCK" <<'PY'
import json
import socket
import subprocess
import sys

CLI = sys.argv[1]
SOCK = sys.argv[2]

def run(*args, stdin=None, expect_ok=True):
    cmd = [CLI, "--socket", SOCK, *args]
    proc = subprocess.run(cmd, input=stdin, text=True, capture_output=True)
    if expect_ok and proc.returncode != 0:
        raise AssertionError(f"Command failed ({proc.returncode}): {cmd}\nstdout: {proc.stdout}\nstderr: {proc.stderr}")
    if not expect_ok and proc.returncode == 0:
        raise AssertionError(f"Expected failure but succeeded: {cmd}\nstdout: {proc.stdout}")
    return proc

# windows
w_res = json.loads(run("windows", "--json").stdout)
assert len(w_res["windows"]) == 1, w_res
w = w_res["windows"][0]
assert w["id"] == "w1" and w["front"] is True and w["reviewCount"] == 0, w
assert "w1" in run("windows").stdout

# read (json, markdown, text)
doc = json.loads(run("read", "--format", "json").stdout)
assert doc["window"] == "w1"
assert doc["ui"]["read"] is True
assert doc["ui"]["review"] is False
assert len(doc["blocks"]) == 5
assert doc["blocks"][0]["kind"] == "h" and doc["blocks"][0]["level"] == 1
assert "CLI Integration Draft" in doc["blocks"][0]["text"]
md_before = run("read", "--format", "markdown").stdout.strip()
txt_before = run("read", "--format", "text").stdout.strip()
assert md_before.startswith("# CLI Integration Draft")
assert txt_before.startswith("CLI Integration Draft")

# review comment: general, block, quote
c_gen = json.loads(run("review", "comment", "--general", "--body", "Tight structure overall.", "--author", "Claude", "--json").stdout)
assert c_gen["review"]["scope"] == "document" and c_gen["review"]["kind"] == "general"
gen_id = c_gen["review"]["id"]

# Adding a review auto-opens sidebar and leaves read mode!
doc_after_open = json.loads(run("read", "--format", "json").stdout)
assert doc_after_open["ui"]["review"] is True, doc_after_open["ui"]
assert doc_after_open["ui"]["read"] is False, doc_after_open["ui"]

c_blk = json.loads(run("review", "comment", "--block", "4", "--body", "Consider a punchier ending.", "--author", "Claude", "--json").stdout)
assert c_blk["review"]["scope"] == "paragraph" and c_blk["review"]["anchor"]["block"] == 4
blk_id = c_blk["review"]["id"]

c_quote = json.loads(run("review", "comment", "--quote", "clear opening", "--body", "Strong hook.", "--json").stdout)
assert c_quote["review"]["scope"] == "inline" and c_quote["review"]["anchor"]["block"] == 2
quote_id = c_quote["review"]["id"]

# review suggest
sug = json.loads(run("review", "suggest", "--quote", "very good", "--replace", "crisp", "--body", "More vivid adjective.", "--author", "Claude", "--json").stdout)
assert sug["review"]["kind"] == "suggestion" and sug["review"]["suggestion"] == "crisp"
sug_id = sug["review"]["id"]

# review batch via stdin
batch_payload = json.dumps([
    {"general": True, "body": "Batch general note.", "author": "Reviewer"},
    {"block": 2, "quote": "steady rhythm", "body": "Nice cadence.", "author": "Reviewer"},
    {"block": 4, "quote": "steady rhythm", "replace": "measured pace", "body": "Avoid repeating rhythm.", "author": "Reviewer"},
])
batch = json.loads(run("review", "batch", "--json", stdin=batch_payload).stdout)
assert batch["count"] == 3 and len(batch["reviews"]) == 3

# review list
listed = json.loads(run("review", "list", "--status", "open", "--json").stdout)
assert listed["counts"]["open"] == 7 and len(listed["reviews"]) == 7
assert sug_id in run("review", "list").stdout

# review focus
foc = json.loads(run("review", "focus", sug_id, "--json").stdout)
assert foc["ok"] is True and foc["review"]["id"] == sug_id

# review resolve + filter open vs all
res = json.loads(run("review", "resolve", quote_id, "--json").stdout)
assert res["status"] == "resolved"
open_list = json.loads(run("review", "list", "--status", "open", "--json").stdout)
all_list = json.loads(run("review", "list", "--status", "all", "--json").stdout)
assert len(open_list["reviews"]) == 6 and len(all_list["reviews"]) == 7

# review delete
dl = json.loads(run("review", "delete", blk_id, "--json").stdout)
assert dl["deleted"] is True
assert len(json.loads(run("review", "list", "--status", "all", "--json").stdout)["reviews"]) == 6

# review close / open
assert json.loads(run("review", "close", "--json").stdout)["open"] is False
assert json.loads(run("read", "--format", "json").stdout)["ui"]["review"] is False
assert json.loads(run("review", "open", "--json").stdout)["open"] is True
assert json.loads(run("read", "--format", "json").stdout)["ui"]["review"] is True

# Error cases: ambiguous quote, disambiguated occurrence, missing quote, unknown window
ambig = run("review", "comment", "--quote", "steady rhythm", "--body", "Ambiguous", "--json", expect_ok=False)
ambig_err = json.loads(ambig.stderr)
assert ambig_err["error"]["code"] == "ambiguous_quote", ambig_err
assert len(ambig_err["error"]["matches"]) == 2, ambig_err

disambig = json.loads(run("review", "comment", "--quote", "steady rhythm", "--occurrence", "2", "--body", "Second match", "--json").stdout)
assert disambig["review"]["anchor"]["block"] == 4

missing = run("review", "comment", "--quote", "nonexistent phrase", "--body", "Nope", "--json", expect_ok=False)
assert json.loads(missing.stderr)["error"]["code"] == "quote_not_found"

unknown_win = run("read", "--window", "w999", "--format", "json", expect_ok=False)
assert json.loads(unknown_win.stderr)["error"]["code"] == "unknown_window"

# Direct raw socket attempt at disallowed edit method must be rejected by ControlServer allowlist!
with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
    s.connect(SOCK)
    s.sendall(b'{"id":"raw1","method":"doc.edit","params":{"text":"hacked"}}\n')
    reply = json.loads(s.recv(4096).decode("utf-8").strip())
    assert reply["ok"] is False and reply["error"]["code"] == "unknown_method", reply

# review clear --resolved then clear all
clr_res = json.loads(run("review", "clear", "--resolved", "--json").stdout)
assert clr_res["removed"] == 1
clr_all = json.loads(run("review", "clear", "--json").stdout)
assert clr_all["remaining"] == 0
assert json.loads(run("review", "list", "--json").stdout)["reviews"] == []

# Document text must be completely untouched by all CLI operations!
md_after = run("read", "--format", "markdown").stdout.strip()
assert md_after == md_before, f"Document changed!\nBefore:\n{md_before}\nAfter:\n{md_after}"

print("PASS all CLI read, review, batch, focus, resolve, delete, clear, and error checks!")
PY
