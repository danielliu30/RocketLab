# RocketLab — Satellite Telemetry Dashboard

Take-home: a REST API for satellite telemetry plus a web dashboard to view,
filter, add, and delete entries. Component-by-component breakdown: [docs/DESIGN.md](docs/DESIGN.md).

[![CI](https://github.com/danielliu30/RocketLab/actions/workflows/ci.yml/badge.svg)](https://github.com/danielliu30/RocketLab/actions/workflows/ci.yml)

![Dashboard](docs/dashboard.png)

## Stack

- **Backend** — Python 3.13+, FastAPI, async SQLite (`aiosqlite`, WAL mode so
  reads never wait on writes). Data lives in a file, so it survives restarts.
- **Frontend** — Expo SDK 57 web (React Native Web + TypeScript), Metro bundler.
- **Ops** — Docker + docker-compose, Makefile entry point, Playwright e2e.

```
RocketLab/
├── Makefile          # one entry point: setup, dev, lint, test, smoke, e2e, demo, load
├── docker-compose.yml
├── backend/
│   ├── openapi.json         # frozen API contract (see "API contract")
│   ├── app/
│   │   ├── main.py            # app factory: startup + middleware wiring
│   │   ├── config.py          # every tunable via env
│   │   ├── api/routes/        # telemetry, healthz, metrics endpoints
│   │   ├── core/              # errors, middleware (rate limit, concurrency, timeout, metrics)
│   │   ├── db/                # connection, schema.sql, seed
│   │   └── telemetry/         # models, repository, service, outbox, cache
│   └── tests/                 # pytest per concern: api, validation, dedup,
│                              # concurrency, rate limit, timeout, outbox,
│                              # metrics, errors, contract, cache
├── frontend/
│   └── src/
│       ├── api/               # retrying fetch client + types
│       ├── components/        # table, altitude chart, filters, form, badge, banner, spinner, sort header, metrics panel
│       ├── screens/           # DashboardScreen
│       ├── state/             # useTelemetry + useMetrics hooks
│       ├── theme/             # color + radius constants
│       └── utils/             # sort, validate, format
├── docs/               # DESIGN.md + dashboard screenshot
├── e2e/                # Playwright specs (gate + per-component demo)
├── samples/            # telemetry-batch.csv for the UPLOAD CSV flow
└── scripts/            # smoke.sh (curl CRUD) + load.py (load driver)
```

## Quick start

### Docker (recommended)

```bash
docker compose up -d --build
# API:  http://localhost:8000  (docs at /docs)
# Web:  http://localhost:8088
docker compose down
```

First boot seeds 10 telemetry rows (`SEED=1`; re-seeding skips rows that
already exist) so the dashboard isn't empty — set `SEED=0` to start with a
clean table.

### Local dev

```bash
make setup          # python venv + npm ci
make dev-api        # uvicorn on :8000 (reload)
make dev-web        # expo web on :8081
```

Without `make` (Python 3.13+ and node on PATH — the code targets py313;
`make setup` uses whatever `python3` resolves to, so override with
`PY=python3.13 make setup` if your default is older):

```bash
python3.13 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt -r backend/requirements-dev.txt
backend/.venv/bin/uvicorn app.main:app --reload --port 8000 --app-dir backend

cd frontend && npm ci && npx expo start --web --port 8081
```

## Testing

```bash
make lint           # ruff check + ruff format --check + prettier --check
make test           # lint + backend pytest + frontend tsc + jest
make smoke          # creates/reads/deletes a row over HTTP; BASE_URL=http://host:port to target elsewhere
make e2e            # needs the compose stack up; Playwright drives the real UI
make demo           # per-component walkthroughs; each test records a .webm
make load           # load driver: req/s + p50/p95/p99 + status breakdown
make test-all       # test + smoke
```

### Demo videos

`make demo` records a .webm per component — every API endpoint exercised
through real Swagger UI, every dashboard component walked through live. Videos
are test artifacts: they land in `e2e/demo-results/` (gitignored), not the repo.

`main` is protected: merges require the CI `backend`, `frontend`, and `smoke`
checks green with a linear history (no force-push, no deletes).

## API

| Method | Path               | Notes                                                                                                                                                                                                                      |
| ------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/telemetry`       | `?satelliteId&status&sort&page&page_size` → `{items,total,page,page_size}`; `ETag`/`304`                                                                                                                                   |
| POST   | `/telemetry`       | 201 created; 200 + `X-Idempotent-Replay` when the same satellite+timestamp+values already exists; 409 if the values differ or the same `Idempotency-Key` is still in flight                                                |
| POST   | `/telemetry/batch` | `text/csv` body (header `satelliteId,timestamp,altitude,velocity,status`) → `{items,created,replayed}`; a malformed row 422s naming the line, a row whose key exists with different values 409s; ≤500 rows; all-or-nothing |
| GET    | `/telemetry/{id}`  | 200 / 404                                                                                                                                                                                                                  |
| DELETE | `/telemetry/{id}`  | 204 / 404                                                                                                                                                                                                                  |
| GET    | `/healthz`         | health check; not rate-limited or counted in metrics                                                                                                                                                                       |
| GET    | `/metrics`         | → `{uptime_s, requests_total, requests_by_route, requests_by_status, telemetry_total, outbox{pending,processed,dead_lettered}}`; feeds the dashboard's LIVE METRICS panel (3s poll)                                        |

Interactive API docs live at `/docs` (Swagger), `/redoc`, and the machine spec
at `/openapi.json`.

Body for POST:

```json
{
  "satelliteId": "SAT-004",
  "timestamp": "2026-12-28T12:00:00Z",
  "altitude": 550.0,
  "velocity": 7.6,
  "status": "healthy"
}
```

### Try it

Copy-paste against the running stack (or click through `/docs` — the demo
videos do exactly that):

```bash
API=http://localhost:8000

# List: filters, sort, paging — ?status=healthy|degraded|critical, sort -field for desc
curl "$API/telemetry?satelliteId=SAT-001&status=healthy&sort=-altitude&page=1&page_size=10"

# Create (201). Send an Idempotency-Key to make retries safe.
curl -X POST "$API/telemetry" -H 'content-type: application/json' \
  -H 'idempotency-key: try-1' \
  -d '{"satelliteId":"SAT-TRY","timestamp":"2026-12-29T10:00:00Z","altitude":500,"velocity":7.5,"status":"healthy"}'

# Repeat the same POST -> 200 + X-Idempotent-Replay (same satellite+timestamp)
# Same satellite+timestamp, different values -> 409 (your new data was NOT stored)
# Same Idempotency-Key, different body -> the stored response replays
# Two parallel POSTs sharing one key -> the loser gets 409 "still in flight"

# Batch upload (CSV file; re-running reports them all as replayed)
curl -X POST "$API/telemetry/batch" -H 'content-type: text/csv' \
  --data-binary @samples/telemetry-batch.csv

# Get one / delete one (id comes from any POST or list response)
curl "$API/telemetry/<id>"          # 200; after delete -> 404
curl -X DELETE "$API/telemetry/<id>" # 204; deleting again -> 404

# Metrics snapshot (the LIVE METRICS panel polls this every 3s)
curl "$API/metrics"
```

Worth trying for the error paths:

- **422** — a timestamp without a timezone, `altitude: -1`, a `sort` outside
  `timestamp|altitude|velocity|satelliteId|status`, or a CSV row that fails
  validation (the error names its line).
- **304** — grab the `ETag` response header from a `GET /telemetry`, then resend
  it: `curl -H "if-none-match: <etag>" "$API/telemetry"`.
- **429** — burst it: `seq 200 | xargs -P20 -I{} curl -s -o /dev/null "$API/telemetry"`.
- **503/504** — concurrency cap and per-request timeout; only reachable under
  sustained load (`make load`).

### Try the dashboard

How to reach each UI state on `http://localhost:8088`:

- **Spinner** — it only appears when there's nothing to show: the first load,
  or a fetch while the result set is empty. Slow way to see it: browser
  devtools → Network → throttling. Fast way: filter to `SAT-NOTHING`, wait
  for the empty state, then type one more character — the refetch shows the
  spinner again. Refetches with rows on screen never show it (the table stays).
- **Error banner** — `docker compose stop api`, reload, watch retries then the
  banner; `docker compose start api` recovers it. Dismiss it, then trigger a
  new error to see it come back.
- **Submit error without losing the form** — stop the API, open `+ ADD
TELEMETRY ENTRY`, fill it, submit: the form stays open with your values and
  shows the failure inline.
- **Delete confirm** — the ✕ on a row asks "are you sure?" on web; cancel
  keeps the row.
- **Upload note** — `⇪ UPLOAD CSV` with `samples/telemetry-batch.csv` →
  `3 CREATED · 0 REPLAYED`; a malformed CSV → `UPLOAD FAILED — line …`. The
  note clears itself after ~10s or when you open the form.
- **Form guards** — submit empty → per-field messages; use the unit
  selectors (mi, m/s, mph get converted to km / km/s); the calendar button
  beside the timestamp and `NOW` inside it enter UTC directly.
- **Debounce** — type fast in the satellite box and watch the Network tab:
  one request, not one per keystroke.
- **Page clamp** — with >10 rows, go to the last page and delete its only
  row: the pager snaps back instead of showing an empty page.
- **Metrics pause** — the LIVE METRICS panel polls every 3s; switch to
  another tab and it stops polling while hidden.
- **Chart** — one cluster per satellite, a bar per status; hover a bar for
  its min/max. It follows the table: filter to `critical` or sort by
  altitude and it recharts instantly.

## Load testing

`make load` runs `scripts/load.py`: concurrent GET reads then POST writes,
reporting requests/sec, p50/p95/p99 response times, and the status-code
breakdown. Override with `make load ARGS="--reads 5000 --concurrency 50"`; add
`--max-p99-ms` / `--min-rps` to fail non-zero for CI gating.

Against the compose stack the rate limiter is on, so extra load gets a fast
`429` instead of slowing everyone down (by design — e.g. ~300 reads at
concurrency 20 admits ~85 and rejects ~215 immediately). To measure the raw
ceiling, run a limits-relaxed instance and point the driver at it:

```bash
cd backend && RATE_LIMIT_PER_SEC=100000 RATE_LIMIT_BURST=100000 \
  MAX_IN_FLIGHT=500 ../.venv/bin/uvicorn app.main:app --port 8001
make load ARGS="--base-url http://localhost:8001 --reads 5000 --writes 200 --concurrency 50"
```

Observed baseline (Docker Desktop, local): ~196 req/s reads (p99 ~560ms),
~91 writes/s through the single-writer SQLite path. Each run's writes use a
unique `SAT-LOAD-<ts>` id and persist — reseed with `docker compose down -v`.

## API contract

`backend/openapi.json` is a **frozen copy** of the OpenAPI spec the app
actually serves, committed to the repo. `test_contract.py` regenerates the
spec on every test run and fails if it has drifted from the copy, so no
endpoint, field, or constraint can change silently.

Change policy:

- **Adding things** (new endpoint, new optional param, new response field):
  allowed — regenerate the contract and review the diff.
- **Changing or removing things** (rename/remove/retype a field, new required
  param, changed status-code meaning): treat as a deliberate contract change —
  the `openapi.json` diff is what reviewers should look at.
- Regenerate: `make contract` (or `UPDATE_CONTRACT=1 pytest tests/test_contract.py`),
  then commit the `openapi.json` diff in the same PR as the change.

`/docs` (Swagger), `/openapi.json`, `/redoc` are live on the running API.

## Correctness design

- **No duplicates** — `UNIQUE(satellite_id, timestamp)` makes same satellite +
  same timestamp the same entry. A resubmit with identical values returns the
  existing row (`200` + `X-Idempotent-Replay: true`); one with different values
  gets `409` — silently claiming success while discarding the new data would be
  worse than a loud conflict.
- **Idempotency keys** — a `Idempotency-Key` header lets a retried POST get
  the stored answer instead of running twice; the web client's retry loop
  always sends one, so double-submit is safe. Keys expire after 24h.
- **Event outbox** — every mutation commits its row and an `outbox` event in
  one database transaction, so the event can't be lost between the two writes.
  A background task (the relay) delivers pending events with growing retry
  delays and marks hopeless ones dead-letter after `max_attempts`. Set
  `WEBHOOK_URL` to send events to a real receiver; without it, events are just
  marked delivered. Delivery can repeat — receivers should ignore repeated
  `event.id`s.
- **One writer at a time** — a lock + `BEGIN IMMEDIATE` + `busy_timeout` make
  concurrent POSTs queue instead of racing (25-way parallel POSTs covered by
  tests).
- **Overload protection** — a per-IP request budget answers `429` +
  `Retry-After` when exceeded (writes get half the budget of reads); a cap on
  simultaneous requests → `503` + `Retry-After`; a per-request timeout →
  `504`; a 64KB body limit → `413`. The web client retries 429/5xx/network
  errors with growing randomized delays and honors `Retry-After`.
- **Caching** — list results are cached and the cache is cleared on every
  write; the server also sends an `ETag` and answers `304` to callers that
  send it back (`If-None-Match`).
- **Metrics** — requests are counted by route and status class (rejections
  included); `GET /metrics` reports them plus telemetry/outbox counts, and the
  dashboard's LIVE METRICS panel polls it every 3s. Counters live in memory
  and reset on restart.
- **Persistence** — the SQLite file at `backend/data/telemetry.db` (a Docker
  volume in compose) survives restarts.

## Assumptions

- `status` is one of three values: `healthy` / `degraded` / `critical` (the
  spec gives the first and third as examples).
- `id` is server-assigned (uuid4); `createdAt` is server time.
- `timestamp` must carry a timezone (`Z` or `±hh:mm`); it's stored as UTC.
- `altitude`/`velocity` must be finite and `0 < n < 1e15` — `inf`/`NaN`/huge
  values are rejected with 422 because they can't be sent back as valid JSON.
- `satelliteId` is 1–64 printable characters (control chars/NUL 422).
- `page_size` over the max (100) is clamped to 100 rather than rejected.
- `satelliteId` filters as a substring match (the UI exposes free-text
  search); `status` is exact.
- `sort` accepts `timestamp`/`altitude`/`velocity`/`satelliteId`/`status`,
  `-`-prefixed for descending (default `-timestamp`); anything else is a 422.
  Sorting is server-side so it orders the whole result set, not just the
  loaded page.
- No auth — per the spec. A real deployment would add at least an API key on
  POST/DELETE (see Risks).
- Event delivery can repeat; the default receiver does nothing until
  `WEBHOOK_URL` is configured.

## Known limits / risks

- SQLite only allows one writer at a time — fine here; Postgres is the
  upgrade path (the schema is already constraint-based).
- A `504` response means the request _may_ still have been applied —
  cancellation doesn't guarantee rollback. Retry safely: the same
  satellite+timestamp replays instead of duplicating, or send an
  `Idempotency-Key`.
- `COUNT(*)` + `OFFSET` pagination scans per query — fine at this size; at
  scale, page by "rows after a bookmark" (keyset/cursor) instead.
- The rate limiter, cache, and relay live inside the API process — running
  several API replicas would need Redis and a shared claim on outbox rows.
- No authentication/authorization on the API — the login + roles design for
  adding it without restructuring is in [docs/DESIGN.md](docs/DESIGN.md).
- `EXPO_PUBLIC_API_URL` is baked into the web bundle at build time — changing
  the API origin requires a rebuild (compose build arg).

### Open issues

Verified against the running stack — fixes not yet shipped:

- `timestamp` accepts digit-only strings like `"20261228"` — Pydantic parses
  them as Unix epochs (stored as 1970). The ISO gate checks
  `fromisoformat` but returns the raw string for Pydantic to re-parse.
- Loose types coerce silently: `altitude: true` → `1.0`, `"550"` → `550.0`,
  and a whitespace-only `satelliteId` passes `min_length=1`.
- `page` has no upper bound — large values overflow SQLite's int64 offset
  and return 500 instead of a clean 4xx/empty page.
- The dashboard can show a stale filter: changing filters while an
  add/delete/CSV save is in flight makes the post-save refetch use the
  render-time filters (`useTelemetry.ts` closure).
- `SEED=1` re-inserts missing seed rows on every boot — a deleted seed row
  comes back on API restart (insert-if-missing, not once-ever).
- The ETag/read-cache version resets on restart — a pre-restart ETag can get
  a 304 against changed data (the tag is `sha1(version:key)` and ignores the
  payload).
- A write landing between a list query's DB read and cache fill can re-cache
  the pre-write page until the next mutation (`service.list` tags the put
  with the fill-time version).
- CSV error row numbers count parsed records, not physical lines — blank
  lines shift the reported row (`batch.py`).

## Configuration

All backend knobs are env vars (see `backend/app/config.py`): `DB_PATH`, `SEED`,
`RATE_LIMIT_PER_SEC`, `RATE_LIMIT_BURST`, `MAX_IN_FLIGHT`, `REQUEST_TIMEOUT_S`,
`MAX_BODY_BYTES`, `MAX_PAGE_SIZE`, `WEBHOOK_URL`, `RELAY_*`, `CORS_ORIGINS`,
`TRUSTED_PROXIES` (comma-separated proxy IPs whose `X-Forwarded-For` header is
trusted for rate limiting; `*` = trust any peer — compose sets it since
traffic arrives through Docker's NAT gateway).
Frontend: `EXPO_PUBLIC_API_URL` (default `http://localhost:8000`).
