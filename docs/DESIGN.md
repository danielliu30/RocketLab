# Design — RocketLab Telemetry Dashboard

How the system is composed. The governing rules: one job per module, writes
are serialized and atomic, and anything non-essential stays off the request
hot path (relay, cache, metrics).

## Request lifecycle

```
client → [Metrics] → [CORS] → [RateLimit] → [Concurrency] → [Timeout] → route
           (outermost)          429+Retry-After  503+Retry-After  504
                                                        |
        write:  route → service → repo(BEGIN IMMEDIATE: row + outbox event, one txn)
                                             ↘ cache.invalidate()
                relay task (async, off-path): poll outbox → webhook or noop
                                             → processed / backoff / dead-letter
        read:   route → service → versioned cache → repo (ETag → 304)
```

Middleware order matters: Metrics is outermost so it counts rejections
short-circuited by inner layers; Timeout is innermost so it bounds the handler
only (not the queue wait).

## Backend (`backend/app/`)

| Module | Responsibility |
|---|---|
| `config.py` | Frozen `Settings` dataclass; every knob is an env var |
| `main.py` | App factory: opens DB, seeds, wires collaborators, starts relay in lifespan |
| `api/routes/telemetry.py` | Thin HTTP layer: query parsing, `response_model`, headers/status codes, idempotency-key claim → replay |
| `api/routes/health.py` | `/healthz` — dependency-free liveness |
| `api/routes/metrics.py` | `/metrics` — counter snapshot + repo gauges |
| `api/deps.py` | Pulls wired collaborators off `app.state` |
| `telemetry/models.py` | Pydantic wire contracts: aware-timestamp enforcement, `gt=0` fields, status Literal |
| `telemetry/repository.py` | SQL only. All writes under `asyncio.Lock` + `BEGIN IMMEDIATE` so row+event commit atomically; `INSERT OR IGNORE` on the `(satellite_id, timestamp)` natural key gives dedup |
| `telemetry/service.py` | Business rules: dedup replay decisions, cache invalidation |
| `telemetry/outbox.py` | `OutboxRelay` task: polls pending events, delivers with exp backoff + jitter, dead-letters past `max_attempts`, prunes processed rows on an interval |
| `telemetry/cache.py` | `ReadCache`: versioned page results; version bumps on mutation; derives `ETag` |
| `core/errors.py` | `ApiError` → `{"detail": …}`; `retryable_response()` builds 429/503/504 + `Retry-After` |
| `core/middleware/rate_limit.py` | Per-client-IP token buckets (XFF behind `TRUSTED_PROXIES`, idle buckets evicted) — reads and writes have separate budgets (writes half-sized) |
| `core/middleware/concurrency.py` | In-flight semaphore (waits briefly → 503) + 64KB body cap (→ 413) |
| `core/middleware/timeout.py` | `wait_for` around the handler → 504 |
| `core/middleware/metrics.py` | `MetricsRegistry` counters by route/status; skips `/healthz` |
| `db/connection.py` | `aiosqlite` setup: WAL, `busy_timeout`, `row_factory` |
| `db/schema.sql` | Tables + CHECK constraints + indexes; `UNIQUE(satellite_id, timestamp)` is the dedup anchor; partial index on pending outbox |
| `db/seed.py` | `INSERT OR IGNORE` seed rows — idempotent |

Boundaries: routes never touch SQL, repository never touches HTTP, service
never touches either transport directly — that's the seam the 45 unit/API
tests target.

## Frontend (`frontend/src/`)

| Module | Responsibility |
|---|---|
| `api/types.ts` | Wire types: `Telemetry`, `TelemetryPage`, `Metrics`, query shape |
| `api/client.ts` | Fetch wrapper: timeout via AbortController, retries 429/5xx/network with exp backoff + jitter, honors `Retry-After`, sends `Idempotency-Key` on POST |
| `state/useTelemetry.ts` | Reducer-owned dashboard state; request-sequence counter discards out-of-order responses; triggers refetch on filter/page change |
| `state/useMetrics.ts` | Polls `/metrics` every 3s; keeps last snapshot on failure |
| `screens/DashboardScreen.tsx` | Layout composition only: header, banner, metrics panel, filter bar, table, pager, form |
| `components/FilterBar.tsx` | Satellite-ID text filter + status chip group |
| `components/TelemetryTable.tsx` + `SortHeader.tsx` | Sortable row grid; delete per row |
| `components/TelemetryForm.tsx` | Add-entry form; client-side validation before submit |
| `components/MetricsPanel.tsx` | Stat tiles for counters/gauges; renders nothing until first snapshot |
| `components/StatusBadge.tsx` | healthy/degraded/critical pill |
| `components/ErrorBanner.tsx`, `Spinner.tsx` | Error surface + loading state |
| `theme/theme.ts` | Mission-control tokens: surfaces, hairlines, status colors, mono font |
| `utils/` | `sort` (column-direction toggle state), `validate` (form rules mirroring API), `format` (units, timestamps) |

State flow is one-directional: components dispatch intent
(`setFilters`/`addEntry`/`removeEntry`) → `useTelemetry` mutates via the API
client → `refresh()` reloads the page slice → reducer updates → components
re-render. Sorting is a `?sort=` query param — the API orders the whole result
set, so a header click triggers a refetch rather than reordering the page.

## Shared contracts

- **Natural key** `(satelliteId, timestamp)` — dedup on API, idempotent e2e/load seeding
- **`Idempotency-Key`** — client-generated per POST; server replays stored response
- **`X-Idempotent-Replay`** — signals a replayed (not newly created) response
- **`Retry-After`** — honored by the client on 429/503/504
- **`ETag` / `If-None-Match`** — 304s keep polling cheap
- **Frozen `openapi.json`** — contract test fails on drift; `make contract` regenerates deliberately
- **`outbox` event envelope** — `{event_id, type, telemetry}`; at-least-once, consumers dedupe on `event_id`
