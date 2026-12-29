#!/usr/bin/env bash
# Smoke test: CRUD round-trip + dedup replay against a running API.
# Usage: BASE_URL=http://localhost:8000 bash scripts/smoke.sh
set -u
BASE_URL="${BASE_URL:-http://localhost:8000}"
PASS=0
FAIL=0

check() { # name expected actual
  if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "  PASS $1";
  else FAIL=$((FAIL+1)); echo "  FAIL $1 — expected $2, got $3"; fi
}

code() { curl -s -o /tmp/rl-smoke-body -w '%{http_code}' "$@"; }

echo "smoke: $BASE_URL"

check "healthz" 200 "$(code "$BASE_URL/healthz")"

TS="2026-12-28T$(date -u +%H:%M:%S)Z"
BODY="{\"satelliteId\":\"SMOKE-SAT\",\"timestamp\":\"$TS\",\"altitude\":505.5,\"velocity\":7.7,\"status\":\"healthy\"}"

check "POST /telemetry 201" 201 "$(code -X POST "$BASE_URL/telemetry" -H 'content-type: application/json' -d "$BODY")"
ID=$(python3 -c 'import json,sys;print(json.load(open("/tmp/rl-smoke-body"))["id"])' 2>/dev/null || true)
if [ -z "$ID" ]; then echo "  FAIL could not parse created id"; FAIL=$((FAIL+1)); fi

check "POST dedup replay 200" 200 "$(code -X POST "$BASE_URL/telemetry" -H 'content-type: application/json' -d "$BODY")"

check "GET /telemetry list" 200 "$(code "$BASE_URL/telemetry")"
grep -q "$ID" /tmp/rl-smoke-body && { PASS=$((PASS+1)); echo "  PASS new row listed"; } || { FAIL=$((FAIL+1)); echo "  FAIL new row missing from list"; }

check "GET /telemetry/:id" 200 "$(code "$BASE_URL/telemetry/$ID")"
check "filter satelliteId" 200 "$(code "$BASE_URL/telemetry?satelliteId=SMOKE-SAT")"
grep -q 'SMOKE-SAT' /tmp/rl-smoke-body && { PASS=$((PASS+1)); echo "  PASS filter returns row"; } || { FAIL=$((FAIL+1)); echo "  FAIL filter missed row"; }

check "DELETE /telemetry/:id" 204 "$(code -X DELETE "$BASE_URL/telemetry/$ID")"
check "GET deleted 404" 404 "$(code "$BASE_URL/telemetry/$ID")"
check "DELETE deleted 404" 404 "$(code -X DELETE "$BASE_URL/telemetry/$ID")"

check "POST bad payload 422" 422 "$(code -X POST "$BASE_URL/telemetry" -H 'content-type: application/json' -d '{"satelliteId":"X"}')"

echo "smoke done: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
