# RocketLab — Satellite Telemetry Dashboard

Take-home: a REST API for satellite telemetry plus a web dashboard to view,
filter, add, and delete entries. Component-by-component breakdown: [docs/DESIGN.md](docs/DESIGN.md).

[![CI](https://github.com/danielliu30/RocketLab/actions/workflows/ci.yml/badge.svg)](https://github.com/danielliu30/RocketLab/actions/workflows/ci.yml)

![Dashboard](docs/dashboard.png)

## Stack

- **Backend** — Python 3.13+, FastAPI, `aiosqlite` on a persistent SQLite file
  (WAL mode). Fully async.
- **Frontend** — Expo SDK 57 web (React Native Web + TypeScript), Metro bundler.
- **Ops** — Docker + docker-compose, Makefile entry point, Playwright e2e.

```
RocketLab/
├── Makefile          # one entry point: setup, dev, lint, test, smoke, e2e, demo, load
├── docker-compose.yml
├── backend/
│   ├── openapi.json         # frozen API contract (see "API contract")
│   ├── app/
│   │   ├── main.py            # app factory: lifespan + middleware wiring
│   │   ├── config.py          # every tunable via env
│   │   ├── api/routes/        # telemetry, healthz, metrics endpoints
│   │   ├── core/              # errors, middleware (rate limit, concurrency, timeout, metrics)
│   │   ├── db/                # connection, schema.sql, seed
│   │   └── telemetry/         # models, repository, service, outbox, cache
│   └── tests/                 # pytest per concern: api, validation, dedup,
│                              # concurrency, rate limit, timeout, outbox,
│                              # metrics, errors, contract
├── frontend/
│   └── src/
│       ├── api/               # retrying fetch client + types
│       ├── components/        # table, filters, form, badge, banner, spinner, metrics panel
│       ├── screens/           # DashboardScreen
│       ├── state/             # useTelemetry + useMetrics hooks
│       ├── theme/             # mission-control design tokens
│       └── utils/             # sort, validate, format
├── docs/               # dashboard screenshot + demo videos
├── e2e/                # Playwright specs (gate + per-component demo)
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

### Local dev

```bash
make setup          # python venv + npm ci
make dev-api        # uvicorn on :8000 (reload)
make dev-web        # expo web on :8081
```

## Testing

```bash
make lint           # ruff check + ruff format --check + prettier --check
make test           # lint + backend pytest + frontend tsc + jest
make smoke          # curl CRUD round-trip; BASE_URL=http://host:port to target elsewhere
make e2e            # needs the compose stack up; Playwright drives the real UI
make demo           # per-component walkthroughs; each test records a .webm
make load           # load driver: req/s + p50/p95/p99 + status breakdown
make test-all       # test + smoke
```

### Demo videos

Each API endpoint exercised through Swagger UI and every dashboard component
walked through live — recorded per component:

| API level (`docs/videos/api/`) | UI level (`docs/videos/ui/`) |
|---|---|
| [healthz](docs/videos/api/get-healthz-returns-liveness.webm) | [MetricsPanel](docs/videos/ui/metricspanel-shows-live-counters.webm) |
| [metrics](docs/videos/api/get-metrics-returns-counters-and-gauges.webm) | [FilterBar](docs/videos/ui/filterbar-filters-by-satellite-and-status.webm) |
| [list](docs/videos/api/get-telemetry-lists-entries.webm) | [TelemetryTable — sort](docs/videos/ui/telemetrytable-sorts-via-column-headers.webm) |
| [filter](docs/videos/api/get-telemetry-filters-by-satelliteid.webm) | [TelemetryTable — delete](docs/videos/ui/telemetrytable-deletes-a-row.webm) |
| [create](docs/videos/api/post-telemetry-creates-an-entry.webm) | [TelemetryForm — guards + submit](docs/videos/ui/telemetryform-guards-then-submits.webm) |
| [get by id](docs/videos/api/get-telemetry-id-fetches-one-entry.webm) | [Pagination](docs/videos/ui/pagination-steps-through-pages.webm) |
| [delete](docs/videos/api/delete-telemetry-id-removes-the-entry.webm) | [StatusBadge](docs/videos/ui/statusbadge-renders-per-status-colors.webm) |
| | [ErrorBanner](docs/videos/ui/errorbanner-shows-on-unreachable-api-and-dismisses.webm) |
| | [Spinner](docs/videos/ui/spinner-shows-while-loading.webm) |

Regenerate: `make demo` (specs in `e2e/demo/`, output lands in `e2e/demo-results/`).

`main` is protected: merges require the CI `backend`, `frontend`, and `smoke`
checks green with a linear history (no force-push, no deletes).

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/telemetry` | `?satelliteId&status&sort&page&page_size` → `{items,total,page,page_size}`; `ETag`/`304` |
| POST | `/telemetry` | 201 created; 200 + `X-Idempotent-Replay` on natural-key duplicate; 409 while a same-key request is still in flight |
| GET | `/telemetry/{id}` | 200 / 404 |
| DELETE | `/telemetry/{id}` | 204 / 404 |
| GET | `/healthz` | liveness; exempt from rate limiting and metrics |
| GET | `/metrics` | JSON counters + gauges feeding the dashboard's live panel |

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

## Load testing

`make load` runs `scripts/load.py`: concurrent GET reads then POST writes,
reporting req/s, p50/p95/p99, and the status-code breakdown. Override with
`make load ARGS="--reads 5000 --concurrency 50"`; add `--max-p99-ms` /
`--min-rps` to fail non-zero for CI gating.

Against the compose stack the rate limiter is active, so excess load sheds as
`429` (by design — e.g. ~300 reads at c=20 admits ~85 and rejects ~215 fast).
To measure the raw ceiling, run a limits-relaxed instance and point the driver
at it:

```bash
cd backend && RATE_LIMIT_PER_SEC=100000 RATE_LIMIT_BURST=100000 \
  MAX_IN_FLIGHT=500 ../.venv/bin/uvicorn app.main:app --port 8001
make load ARGS="--base-url http://localhost:8001 --reads 5000 --writes 200 --concurrency 50"
```

Observed baseline (Docker Desktop, local): ~196 req/s reads (p99 ~560ms),
~91 writes/s through the serialized SQLite write path. Each run's writes use a
unique `SAT-LOAD-<ts>` id and persist — reseed with `docker compose down -v`.

## API contract

`backend/openapi.json` is the **frozen contract** — the OpenAPI spec the app
actually serves, committed as a golden snapshot. `test_contract.py` regenerates
the spec on every test run and fails if it has drifted from the snapshot, so no
endpoint, field, or constraint can change silently.

Change policy:

- **Additive changes** (new endpoint, new optional param, new response field):
  allowed — regenerate the contract and review the diff.
- **Breaking changes** (rename/remove/retype a field, new required param,
  changed status semantics): treat as a deliberate contract change — the
  `openapi.json` diff is the artifact to review.
- Regenerate: `make contract` (or `UPDATE_CONTRACT=1 pytest tests/test_contract.py`),
  then commit the `openapi.json` diff in the same PR as the change.

`/docs` (Swagger), `/openapi.json`, `/redoc` are live on the running API.

## Correctness design

- **Dedup** — `UNIQUE(satellite_id, timestamp)`: a resubmitted point replays the
  existing row (`200` + `X-Idempotent-Replay: true`) instead of duplicating.
- **Idempotency keys** — `Idempotency-Key` header stores the first response and
  replays it; the web client's retry loop always sends one, so double-submit is
  safe. Keys TTL-prune after 24h.
- **Transactional outbox** — every mutation commits its row and an `outbox`
  event in one `BEGIN IMMEDIATE` transaction. An async relay drains it with
  exponential backoff and dead-letters after `max_attempts`. Set `WEBHOOK_URL`
  to deliver to a real consumer; unset is a no-op sink. At-least-once;
  consumers dedupe on `event.id`.
- **Serialized writes** — `asyncio.Lock` + `BEGIN IMMEDIATE` + `busy_timeout`:
  concurrent POSTs queue cleanly (25-way parallel POSTs covered by tests).
- **Back pressure** — per-IP token bucket → `429` + `Retry-After` (writes get a
  half-size bucket); in-flight semaphore → `503` + `Retry-After`; per-request
  timeout → `504`; 64KB body cap → `413`. The web client retries 429/5xx/network
  errors with exponential backoff + jitter and honors `Retry-After`.
- **Caching** — versioned page cache on `GET /telemetry` invalidated on every
  write, plus `ETag`/`If-None-Match` → `304`.
- **Metrics** — an outermost middleware counts requests by route and status
  class (rejections included); `GET /metrics` joins them with telemetry/outbox
  gauges, and the dashboard's LIVE METRICS panel polls it every 3s. Counters
  are in-process and reset on restart.
- **Persistence** — SQLite file at `backend/data/telemetry.db` (a compose
  volume in Docker); survives restarts.

## Assumptions

- `status` is an enum: `healthy` / `degraded` / `critical` (spec gives the first
  and third as examples).
- `id` is server-assigned (uuid4); `createdAt` is server time.
- `timestamp` must be timezone-aware ISO 8601 (`Z` or `±hh:mm`); normalized to UTC.
- `page_size` is clamped to `max_page_size` (100) rather than rejected.
- `satelliteId` filters as an escaped substring match (the UI exposes free-text
  search); `status` is exact.
- `sort` accepts `timestamp`/`altitude`/`velocity`, `-`-prefixed for descending
  (default `-timestamp`); anything else is a 422. Sorting is server-side so it
  orders the whole result set, not just the loaded page.
- No auth — per the spec. A real deployment would add at least an API key on
  POST/DELETE (see Risks).
- Outbox delivery is at-least-once; the default sink is a no-op until
  `WEBHOOK_URL` is configured.

## Known limits / risks

- SQLite has a single writer — writes serialize; fine here, Postgres is the
  upgrade path (schema is already constraint-based).
- A `504` response means the request *may* have been applied — cancellation
  doesn't guarantee rollback. Retry safely via natural-key dedup or an
  `Idempotency-Key`.
- `COUNT(*)` + `OFFSET` pagination reads scan per query — fine at this size;
  at scale, keyset (cursor) pagination is the upgrade path.
- Rate limiter, cache, and the relay are in-process — a multi-replica deploy
  needs Redis/a claim-lease on outbox rows.
- No authentication/authorization on the API — the JWT + RBAC design for
  adding it without restructuring is in [docs/DESIGN.md](docs/DESIGN.md).
- `EXPO_PUBLIC_API_URL` is baked into the web bundle at build — changing the API
  origin requires a rebuild (compose build arg).

## Configuration

All backend knobs are env vars (see `backend/app/config.py`): `DB_PATH`, `SEED`,
`RATE_LIMIT_PER_SEC`, `RATE_LIMIT_BURST`, `MAX_IN_FLIGHT`, `REQUEST_TIMEOUT_S`,
`MAX_BODY_BYTES`, `MAX_PAGE_SIZE`, `WEBHOOK_URL`, `RELAY_*`, `CORS_ORIGINS`,
`TRUSTED_PROXIES` (comma-sep peer IPs whose `X-Forwarded-For` is honored by the
rate limiter; `*` = trust any peer — compose sets it since traffic arrives via
the NAT gateway).
Frontend: `EXPO_PUBLIC_API_URL` (default `http://localhost:8000`).
