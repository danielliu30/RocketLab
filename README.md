# RocketLab — Satellite Telemetry Dashboard

Take-home: a REST API for satellite telemetry plus a web dashboard to view,
filter, add, and delete entries.

![Dashboard](docs/dashboard.png)

## Stack

- **Backend** — Python 3.13+, FastAPI, `aiosqlite` on a persistent SQLite file
  (WAL mode). Fully async.
- **Frontend** — Expo SDK 57 web (React Native Web + TypeScript), Metro bundler.
- **Ops** — Docker + docker-compose, Makefile entry point, Playwright e2e.

```
RocketLab/
├── Makefile          # one entry point: setup, dev, test, smoke, e2e
├── docker-compose.yml
├── backend/
│   ├── app/
│   │   ├── main.py            # app factory: lifespan + middleware wiring
│   │   ├── config.py          # every tunable via env
│   │   ├── api/routes/        # telemetry + healthz endpoints
│   │   ├── core/              # errors, idempotency, middleware
│   │   ├── db/                # connection, schema.sql, seed
│   │   └── telemetry/         # models, repository, service, outbox, cache
│   └── tests/                 # pytest: api, validation, dedup, concurrency, rate limit, outbox
├── frontend/
│   └── src/
│       ├── api/               # retrying fetch client + types
│       ├── components/        # table, filters, form, badge, banner, spinner
│       ├── screens/           # DashboardScreen
│       ├── state/             # useTelemetry hook
│       ├── theme/             # mission-control design tokens
│       └── utils/             # sort, validate, format
├── e2e/                # Playwright specs
└── scripts/smoke.sh    # curl CRUD round-trip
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
make test           # backend pytest (38 tests) + frontend tsc + jest (34 tests)
make smoke          # curl CRUD round-trip; BASE_URL=http://host:port to target elsewhere
make e2e            # needs the compose stack up; Playwright drives the real UI
make test-all       # test + smoke
```

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/telemetry` | `?satelliteId&status&page&page_size` → `{items,total,page,page_size}`; `ETag`/`304` |
| POST | `/telemetry` | 201 created; 200 + `X-Idempotent-Replay` on natural-key duplicate |
| GET | `/telemetry/{id}` | 200 / 404 |
| DELETE | `/telemetry/{id}` | 204 / 404 |
| GET | `/healthz` | liveness |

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
- **Persistence** — SQLite file at `backend/data/telemetry.db` (a compose
  volume in Docker); survives restarts.

## Assumptions

- `status` is an enum: `healthy` / `degraded` / `critical` (spec gives the first
  and third as examples).
- `id` is server-assigned (uuid4); `createdAt` is server time.
- `timestamp` must be timezone-aware ISO 8601 (`Z` or `±hh:mm`); normalized to UTC.
- `page_size` is clamped to `max_page_size` (100) rather than rejected.
- No auth — per the spec. A real deployment would add at least an API key on
  POST/DELETE (see Risks).
- Outbox delivery is at-least-once; the default sink is a no-op until
  `WEBHOOK_URL` is configured.

## Known limits / risks

- SQLite has a single writer — writes serialize; fine here, Postgres is the
  upgrade path (schema is already constraint-based).
- Rate limiter, cache, and the relay are in-process — a multi-replica deploy
  needs Redis/a claim-lease on outbox rows.
- No authentication/authorization on the API.
- `EXPO_PUBLIC_API_URL` is baked into the web bundle at build — changing the API
  origin requires a rebuild (compose build arg).

## Configuration

All backend knobs are env vars (see `backend/app/config.py`): `DB_PATH`, `SEED`,
`RATE_LIMIT_PER_SEC`, `RATE_LIMIT_BURST`, `MAX_IN_FLIGHT`, `REQUEST_TIMEOUT_S`,
`MAX_BODY_BYTES`, `MAX_PAGE_SIZE`, `WEBHOOK_URL`, `RELAY_*`, `CORS_ORIGINS`.
Frontend: `EXPO_PUBLIC_API_URL` (default `http://localhost:8000`).
