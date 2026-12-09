#!/bin/sh
# Starts a local web server for the game and opens it. Close this window to stop.
cd "$(dirname "$0")" || exit 1
port=8000
while lsof -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1; do port=$((port + 1)); done
echo "Outpost Breach: http://127.0.0.1:$port/   (press Ctrl+C to stop)"
(sleep 1; open "http://127.0.0.1:$port/") &
exec python3 -m http.server $port --bind 127.0.0.1
