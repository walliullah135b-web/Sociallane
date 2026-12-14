#!/bin/bash
# Tests the built SocialLane.app on a real Mac (GitHub's Apple silicon runners, or your own).
#   tests/desktop/mac-test.sh <path to SocialLane.app> [<update feed dir>]
# Installs it into /Applications, then checks: clean install and first launch, localhost-only
# ports, Keychain secrets, data-folder permissions, account + upload + processing, quit,
# relaunch with data kept, background publishing (LaunchAgent), crash recovery, start at
# login, backup and restore. Updates and rollback are tested by mac-update-test.sh.
# Everything here is simulated locally: no social platform is contacted.
set -euo pipefail

SRC_APP="$1"
APP=/Applications/SocialLane.app
BIN="$APP/Contents/MacOS/SocialLane"
SERVICE="$APP/Contents/Resources/app/dist/service.mjs"
DATA="$HOME/Library/Application Support/SocialLane"
URL=http://127.0.0.1:47823
LABEL=com.sociallane.service
OUT="${RESULTS_DIR:-$PWD/test-results/mac}"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"
mkdir -p "$OUT"
HERE="$(cd "$(dirname "$0")" && pwd)"

pass() { echo "PASS: $*"; echo "- ✅ $*" >> "$SUMMARY"; }
fail() {
  echo "FAIL: $*"; echo "- ❌ **$***" >> "$SUMMARY"
  echo "::error::$*"
  echo "----- service.log"; tail -60 "$DATA/logs/service.log" 2>/dev/null || true
  echo "----- app.log"; tail -40 "$DATA/logs/app.log" 2>/dev/null || true
  echo "----- background.log"; tail -40 "$DATA/logs/background.log" 2>/dev/null || true
  cp -R "$DATA/logs" "$OUT/logs" 2>/dev/null || true
  exit 1
}
healthy() { curl -sf --max-time 3 "$URL/api/health" >/dev/null; }
wait_healthy() { for _ in $(seq 1 "${1:-180}"); do healthy && return 0; sleep 1; done; return 1; }
wait_down() { for _ in $(seq 1 "${1:-60}"); do service_pid >/dev/null || return 0; sleep 1; done; return 1; }
service_pid() { pgrep -f "Resources/app/dist/service.mjs$" | head -1; }
pg_running() { pgrep -f "embedded-postgres/darwin-arm64/native/bin/postgres" >/dev/null; }
launch() { open -a "$APP" --args "$@"; }
# The window app's main process (the background service runs the same executable in Node mode).
app_pid() { ps -axo pid=,args= | grep "Contents/MacOS/SocialLane" | grep -v -e "\.mjs" -e grep | awk '{print $1}' | head -1; }
quit_app() { osascript -e 'quit app "SocialLane"' >/dev/null 2>&1 || true; for _ in $(seq 1 90); do [ -z "$(app_pid)" ] && return 0; sleep 1; done; return 1; }
shot() { screencapture -x "$OUT/$1.png" 2>/dev/null || true; }

echo "## SocialLane Mac app tests ($(sw_vers -productName) $(sw_vers -productVersion), $(uname -m))" >> "$SUMMARY"

# --- clean install ---------------------------------------------------------------------------
quit_app || true
launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
security delete-generic-password -s SocialLane -a local-secrets >/dev/null 2>&1 || true
rm -rf "$APP" "$DATA"
ditto "$SRC_APP" "$APP"
codesign --verify --deep --strict "$APP" || fail "app signature is invalid"
pass "installed into /Applications (signature valid)"

# --- first launch ----------------------------------------------------------------------------
launch
wait_healthy 240 || fail "the app did not start its service within 4 minutes"
pass "first launch: database created, web server and worker running"
sleep 3; shot 01-first-launch
[ "$(curl -s -o /dev/null -w '%{redirect_url}' "$URL/")" = "$URL/register" ] || curl -sI "$URL/" | grep -qi "location: /register" || fail "first launch did not lead to account setup"
pass "first launch opens account setup"

# --- local-only ------------------------------------------------------------------------------
for port in 47823 47824; do
  listen=$(lsof -nP -iTCP:$port -sTCP:LISTEN | awk 'NR>1 {print $9}' | sort -u)
  [ -n "$listen" ] || fail "nothing listens on port $port"
  echo "$listen" | grep -qv "^127.0.0.1:$port$" && fail "port $port listens beyond 127.0.0.1: $listen"
done
LAN=$(ipconfig getifaddr en0 2>/dev/null || true)
if [ -n "$LAN" ]; then curl -s --max-time 3 "http://$LAN:47823/" >/dev/null && fail "reachable from the network at $LAN"; fi
pass "web server and database listen on 127.0.0.1 only${LAN:+ (refused on $LAN)}"

# --- secrets and permissions -----------------------------------------------------------------
security find-generic-password -s SocialLane -a local-secrets >/dev/null || fail "secrets are not in the Keychain"
[ ! -e "$DATA/secrets.json" ] || fail "secrets were written to a file instead of the Keychain"
pass "encryption keys stored in the macOS Keychain (no secrets file)"
[ "$(stat -f %Lp "$DATA")" = "700" ] || fail "data folder permissions are $(stat -f %Lp "$DATA")"
bad=$(find "$DATA" -perm -004 -not -type l 2>/dev/null | head -3)
[ -z "$bad" ] || fail "world-readable files in the data folder: $bad"
pass "data folder readable by this macOS user only"
[ -x "$APP/Contents/Resources/app/bin/ffprobe" ] && pass "ffmpeg/ffprobe bundled" || echo "note: ffprobe not bundled"

# --- account, upload, processing -------------------------------------------------------------
CLIP="$OUT/clip.mp4"
"$APP/Contents/Resources/app/bin/ffmpeg" -y -loglevel error -f lavfi -i testsrc2=size=720x1280:rate=30 -f lavfi -i sine=frequency=440 -t 6 \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "$CLIP" 2>/dev/null \
  || "$APP/Contents/Resources/app/bin/ffmpeg" -y -loglevel error -f lavfi -i testsrc2=size=720x1280:rate=30 -t 6 -pix_fmt yuv420p "$CLIP"
node "$HERE/api-flow.mjs" setup "$CLIP" | tee -a "$OUT/api.log" | sed 's/^PASS /- ✅ /' >> "$SUMMARY" || fail "account/upload flow failed (see api.log)"
[ -n "$(find "$DATA/videos" -type f -size +100k | head -1)" ] || fail "uploaded video not found in the data folder"
pass "uploaded video stored in ~/Library/Application Support/SocialLane/videos"

# --- quit stops everything -------------------------------------------------------------------
quit_app || fail "the app did not quit"
wait_down 60 || fail "the service kept running after quitting (background publishing is off)"
pg_running && fail "the database kept running after quitting"
[ ! -e "$DATA/run/service.lock" ] || fail "service lock left behind"
pass "quitting stops the web server, worker and database cleanly"
grep -q "Stopped" "$DATA/logs/service.log" || fail "no clean shutdown in the log"

# --- relaunch keeps data ---------------------------------------------------------------------
launch
wait_healthy 120 || fail "relaunch failed"
node "$HERE/api-flow.mjs" verify 1 | tee -a "$OUT/api.log" || fail "data was not kept across relaunch"
pass "relaunch: account and library kept"
sleep 2; shot 02-relaunch
quit_app; wait_down 60 || fail "quit after relaunch failed"

# --- background publishing -------------------------------------------------------------------
launch --background=on
wait_healthy 120 || fail "start with background publishing failed"
launchctl print "gui/$UID/$LABEL" >/dev/null 2>&1 || fail "LaunchAgent not loaded"
plutil -lint "$HOME/Library/LaunchAgents/$LABEL.plist" >/dev/null || fail "LaunchAgent plist invalid"
pass "background publishing on: LaunchAgent installed and running"
quit_app || fail "quit with background publishing failed"
sleep 5
healthy || fail "service stopped when the window closed, although background publishing is on"
pass "window closed: service keeps running in the background"

PID=$(service_pid); [ -n "$PID" ] || fail "no background service process"
kill -9 "$PID"
sleep 2
for _ in $(seq 1 90); do NEW=$(service_pid || true); [ -n "$NEW" ] && [ "$NEW" != "$PID" ] && healthy && break; sleep 1; done
healthy && [ "$(service_pid)" != "$PID" ] || fail "launchd did not restart the service after a crash"
pass "crash recovery: macOS restarted the background service by itself"

launchctl bootout "gui/$UID/$LABEL" || true
wait_down 100 || fail "bootout did not stop the service"
pg_running && fail "database still running after the background service stopped"
launchctl bootstrap "gui/$UID" "$HOME/Library/LaunchAgents/$LABEL.plist" || fail "LaunchAgent could not be loaded"
wait_healthy 120 || fail "the service did not start when its LaunchAgent was loaded (as at login)"
node "$HERE/api-flow.mjs" verify 1 >/dev/null || fail "data missing after background restart"
pass "start at login (simulated by reloading the LaunchAgent, as macOS does at login): service up, data kept"

launch --background=off
for _ in $(seq 1 60); do launchctl print "gui/$UID/$LABEL" >/dev/null 2>&1 || break; sleep 1; done
launchctl print "gui/$UID/$LABEL" >/dev/null 2>&1 && fail "LaunchAgent still loaded after turning background publishing off"
[ ! -e "$HOME/Library/LaunchAgents/$LABEL.plist" ] || fail "LaunchAgent plist not removed"
wait_healthy 120 || fail "app did not run its own service after turning background off"
quit_app; wait_down 60 || fail "service kept running after background off + quit"
pass "background publishing off: login item removed, quitting stops everything again"

# --- backup and restore ----------------------------------------------------------------------
svc() { ELECTRON_RUN_AS_NODE=1 SOCIALLANE_APP_ROOT="$APP/Contents/Resources/app" "$BIN" "$SERVICE" "$@"; }
B=$(svc backup) || fail "backup command failed"
FILE=$(echo "$B" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).file))')
[ -f "$FILE" ] || fail "backup file missing"
tar -tzf "$FILE" | grep -q "db/PG_VERSION" || fail "backup does not contain the database"
tar -tzf "$FILE" | grep -qE "videos/|secrets" && fail "backup contains videos or secrets"
pass "backup: $(basename "$FILE") ($(du -h "$FILE" | cut -f1)), database and settings only"
launch; wait_healthy 120 || fail "relaunch after backup failed"
node "$HERE/api-flow.mjs" upload "$CLIP" >/dev/null || fail "second upload failed"
node "$HERE/api-flow.mjs" verify 2 >/dev/null || fail "expected 2 videos before restore"
quit_app; wait_down 60 || fail "quit before restore failed"
svc restore "$FILE" >/dev/null || fail "restore failed"
launch; wait_healthy 120 || fail "relaunch after restore failed"
node "$HERE/api-flow.mjs" verify 1 >/dev/null || fail "restore did not bring the library back to the backup"
pass "restore: data back to the backup (1 video); the replaced state was kept as a pre-restore backup"
ls "$DATA/backups" | grep -q pre-restore || fail "no pre-restore backup"
sleep 2; shot 03-after-restore
quit_app; wait_down 60 || true

echo "All Mac app tests passed."
