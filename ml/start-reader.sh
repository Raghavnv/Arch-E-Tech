#!/bin/sh
# Starts the plan reader and the ngrok tunnel to it, for showing the app on Vercel.
#
#   sh ml/start-reader.sh
#
# Leave this window open while you demo; Ctrl+C stops both. One-time setup:
#   1. echo 'YOUR-TOKEN' > ml/.reader_token      (the same value as PLAN_READER_TOKEN in Render)
#   2. ngrok config add-authtoken ...            (from dashboard.ngrok.com)
# The token file is kept out of git.
cd "$(dirname "$0")" || exit 1

DOMAIN="${NGROK_DOMAIN:-squishier-constrain-unfrosted.ngrok-free.dev}"
PORT=8100
TOKEN_FILE=.reader_token

if [ ! -s "$TOKEN_FILE" ]; then
  echo "No token yet. Run this once (use the same value as PLAN_READER_TOKEN in Render):"
  echo "    echo 'YOUR-TOKEN' > ml/$TOKEN_FILE"
  exit 1
fi
command -v ngrok >/dev/null || { echo "ngrok isn't installed: brew install ngrok"; exit 1; }
[ -x .venv/bin/uvicorn ] || { echo "The plan reader's environment is missing (ml/.venv)."; exit 1; }

# a reader or tunnel left over from an earlier run would take the port
if curl -s -m 2 "localhost:$PORT/health" >/dev/null 2>&1; then
  echo "A plan reader is already running on port $PORT. Stop it first (Ctrl+C in its window), then run this again."
  exit 1
fi
if pgrep -f "ngrok http" >/dev/null 2>&1; then
  echo "ngrok is already running. Stop it first (Ctrl+C in its window), then run this again."
  exit 1
fi

PLAN_READER_TOKEN="$(tr -d '[:space:]' < "$TOKEN_FILE")" .venv/bin/uvicorn serve:app --port "$PORT" &
READER=$!
trap 'kill $READER 2>/dev/null; kill $NGROK 2>/dev/null; echo; echo "Stopped."; exit 0' INT TERM

echo "Starting the plan reader..."
n=0
until curl -s -m 2 "localhost:$PORT/health" >/dev/null 2>&1; do
  n=$((n + 1))
  kill -0 $READER 2>/dev/null || { echo "The plan reader stopped. Scroll up for the error."; exit 1; }
  [ $n -gt 60 ] && { echo "The plan reader didn't start in a minute."; kill $READER; exit 1; }
  sleep 1
done
echo "Plan reader is up."
echo "Opening the tunnel: https://$DOMAIN  (set this as PLAN_READER_URL in Render, once)"
ngrok http "$PORT" --url="https://$DOMAIN" &
NGROK=$!
wait $READER $NGROK
kill $READER $NGROK 2>/dev/null
