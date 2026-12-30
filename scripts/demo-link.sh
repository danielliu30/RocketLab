#!/usr/bin/env bash
# Print a public URL for the running stack — the dashboard and the API share
# one ngrok endpoint via a same-origin gateway.
#
#   make demo-link
#
# Requires the compose stack (starts `api` if needed; the stock `web` service
# is untouched). Everything here is throwaway: a separately-tagged web image,
# two `--rm` containers, and an ngrok agent process. Stop with:
#   docker rm -f rocketlab-demo-gw rocketlab-web-demo
#   pkill -f "ngrok http 8090"
set -euo pipefail
cd "$(dirname "$0")/.."

GW_PORT="${GW_PORT:-8090}"
NGROK_LOG=/tmp/rocketlab-ngrok.log

docker compose up -d api >/dev/null

# The public bundle can't call localhost:8000 — a remote browser would hit its
# own machine. This same-origin build calls /api/*, which the gateway routes.
docker build -f frontend/Dockerfile \
  --build-arg EXPO_PUBLIC_API_URL=/api \
  -t rocketlab-web-demo frontend/ >/dev/null

# Join whichever network the compose api container is on.
NET=$(docker inspect \
  -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{break}}{{end}}' \
  "$(docker compose ps -q api)")

docker rm -f rocketlab-web-demo rocketlab-demo-gw >/dev/null 2>&1 || true
docker run -d --rm --name rocketlab-web-demo --network "$NET" \
  rocketlab-web-demo >/dev/null
docker run -d --rm --name rocketlab-demo-gw --network "$NET" \
  -p "127.0.0.1:${GW_PORT}:80" \
  -v "$PWD/scripts/demo-gateway.conf:/etc/nginx/conf.d/default.conf:ro" \
  nginx:1.27-alpine >/dev/null

for _ in $(seq 1 20); do
  curl -sf -o /dev/null "http://127.0.0.1:${GW_PORT}/api/telemetry?page_size=1" && break
  sleep 0.5
done
curl -sf -o /dev/null "http://127.0.0.1:${GW_PORT}/api/telemetry?page_size=1" || {
  echo "gateway never came up on :${GW_PORT}" >&2
  exit 1
}

tunnel_url() {
  curl -sf localhost:4040/api/tunnels 2>/dev/null | python3 -c "
import json, sys
ts = json.load(sys.stdin)['tunnels']
hit = [t['public_url'] for t in ts if ':${GW_PORT}' in t['config']['addr']]
print(hit[0] if hit else '')" 2>/dev/null || true
}

URL=$(tunnel_url)
if [ -z "$URL" ]; then
  nohup ngrok http "$GW_PORT" --log=stdout >"$NGROK_LOG" 2>&1 &
  for _ in $(seq 1 30); do
    sleep 1
    URL=$(tunnel_url)
    [ -n "$URL" ] && break
  done
fi
if [ -z "$URL" ]; then
  echo "ngrok produced no tunnel URL; last log lines:" >&2
  tail -10 "$NGROK_LOG" >&2
  exit 1
fi

cat <<EOF

Live demo: $URL
  Dashboard   $URL/
  Swagger UI  $URL/docs
  Raw API     $URL/telemetry
  Health      $URL/healthz

Live while this machine, the stack, and ngrok are up. First visit shows a
one-click ngrok interstitial (free tier). Stop with:
  docker rm -f rocketlab-demo-gw rocketlab-web-demo && pkill -f "ngrok http $GW_PORT"
EOF
