#!/bin/bash
# Tests "Check for Updates" end to end on a Mac, against a local test feed instead of GitHub:
#   1. version A installed, with an account and a video
#   2. update to version B: data backed up first, app replaced, migrations run, data kept
#   3. update to a broken version C: the app notices it cannot start and rolls back to B by
#      itself, restoring the pre-update backup
#   tests/desktop/mac-update-test.sh <A.app> <B.zip> <C-broken.zip>
set -euo pipefail

SRC_APP="$1"; ZIP_B="$2"; ZIP_C="$3"
APP=/Applications/SocialLane.app
BIN="$APP/Contents/MacOS/SocialLane"
DATA="$HOME/Library/Application Support/SocialLane"
URL=http://127.0.0.1:47823
FEED=$(mktemp -d)
OUT="${RESULTS_DIR:-$PWD/test-results/mac}"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT"

pass() { echo "PASS: $*"; echo "- ✅ $*" >> "$SUMMARY"; }
fail() {
  echo "FAIL: $*"; echo "- ❌ **$***" >> "$SUMMARY"; echo "::error::$*"
  echo "----- app.log"; tail -60 "$DATA/logs/app.log" 2>/dev/null || true
  echo "----- service.log"; tail -40 "$DATA/logs/service.log" 2>/dev/null || true
  echo "----- update-state"; cat "$DATA/update-state.json" 2>/dev/null || true
  cp -R "$DATA/logs" "$OUT/update-logs" 2>/dev/null || true
  exit 1
}
healthy() { curl -sf --max-time 3 "$URL/api/health" >/dev/null; }
app_pid() { ps -axo pid=,args= | grep "Contents/MacOS/SocialLane" | grep -v -e "\.mjs" -e grep | awk '{print $1}' | head -1; }
quit_app() { osascript -e 'quit app "SocialLane"' >/dev/null 2>&1 || true; for _ in $(seq 1 90); do [ -z "$(app_pid)" ] && return 0; sleep 1; done; return 1; }
version() { /usr/bin/defaults read "$APP/Contents/Info" CFBundleShortVersionString; }
state() { node -e 'try{console.log(require(process.argv[1]).status)}catch{console.log("none")}' "$DATA/update-state.json"; }
publish() { # publish <version> <zip>: make the local feed offer this version
  local v="$1" z="$2" name="SocialLane-$1-mac-arm64.zip"
  cp "$z" "$FEED/$name"; (cd "$FEED" && shasum -a 256 "$name" > "$name.sha256")
  local size; size=$(stat -f %z "$FEED/$name")
  cat > "$FEED/latest.json" <<EOF
{"tag_name":"v$v","body":"Test release $v","draft":false,"prerelease":false,"assets":[
 {"name":"$name","browser_download_url":"http://127.0.0.1:8765/$name","size":$size},
 {"name":"$name.sha256","browser_download_url":"http://127.0.0.1:8765/$name.sha256","size":100}]}
EOF
}
start_updating() { SOCIALLANE_UPDATE_FEED=http://127.0.0.1:8765/latest.json nohup "$BIN" --update-now > "$OUT/update-run.log" 2>&1 & }

(cd "$FEED" && python3 -m http.server 8765 --bind 127.0.0.1 >/dev/null 2>&1) &
FEED_PID=$!
trap 'kill $FEED_PID 2>/dev/null || true' EXIT

# --- A: fresh install with some data ---------------------------------------------------------
quit_app || true
launchctl bootout "gui/$UID/com.sociallane.service" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/com.sociallane.service.plist"
security delete-generic-password -s SocialLane -a local-secrets >/dev/null 2>&1 || true
rm -rf "$APP" "$DATA"
ditto "$SRC_APP" "$APP"
A=$(version)
open -a "$APP"
for _ in $(seq 1 240); do healthy && break; sleep 1; done; healthy || fail "version $A did not start"
CLIP="$OUT/clip-update.mp4"
"$APP/Contents/Resources/app/bin/ffmpeg" -y -loglevel error -f lavfi -i testsrc2=size=720x1280:rate=30 -t 4 -pix_fmt yuv420p "$CLIP"
node "$HERE/api-flow.mjs" setup "$CLIP" > /dev/null || fail "setup on version $A failed"
quit_app || fail "quit failed"
sleep 2

# --- B: a good update ------------------------------------------------------------------------
B=$(unzip -p "$ZIP_B" SocialLane.app/Contents/Info.plist | plutil -extract CFBundleShortVersionString raw -)
publish "$B" "$ZIP_B"
start_updating
for _ in $(seq 1 300); do [ "$(version 2>/dev/null)" = "$B" ] && healthy && [ "$(state)" = "ok" ] && break; sleep 1; done
[ "$(version)" = "$B" ] || fail "app was not updated from $A to $B"
[ "$(state)" = "ok" ] || fail "update to $B was not confirmed (state $(state))"
healthy || fail "version $B is not running"
node "$HERE/api-flow.mjs" verify 1 > /dev/null || fail "data was not kept across the update"
ls "$DATA/backups" | grep -q pre-update || fail "no pre-update backup"
[ -d "$DATA/previous-app/SocialLane.app" ] || fail "previous version not kept for rollback"
codesign --verify --deep --strict "$APP" || fail "updated app signature invalid"
pass "update $A → $B: downloaded, checksum verified, backed up first, data and account kept"
quit_app || fail "quit after update failed"
sleep 2

# --- C: a broken update rolls back by itself -------------------------------------------------
C=$(unzip -p "$ZIP_C" SocialLane.app/Contents/Info.plist | plutil -extract CFBundleShortVersionString raw -)
publish "$C" "$ZIP_C"
start_updating
for _ in $(seq 1 400); do [ "$(state)" = "rolled-back" ] && [ "$(version 2>/dev/null)" = "$B" ] && healthy && break; sleep 1; done
[ "$(state)" = "rolled-back" ] || fail "broken update $C was not rolled back (state $(state), version $(version))"
[ "$(version)" = "$B" ] || fail "after rollback the app is $(version), expected $B"
healthy || fail "version $B did not come back after the rollback"
node "$HERE/api-flow.mjs" verify 1 > /dev/null || fail "data lost in rollback"
pass "broken update $C: detected at start, rolled back to $B automatically with data restored"
sleep 8
[ "$(version)" = "$B" ] || fail "the app retried the failed version $C on its own"
pass "a failed version is not retried automatically"
quit_app || true
echo "Update tests passed."
