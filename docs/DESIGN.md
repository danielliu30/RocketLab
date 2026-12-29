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
| `api/routes/telemetry.py` | Thin HTTP layer: query parsing, `response_model`, headers/status codes, idempotency-key claim → replay, `/telemetry/batch` CSV |
| `telemetry/batch.py` | `text/csv` → `TelemetryCreate` rows; any bad row 422s with its line number, 500-row cap |
| `api/routes/health.py` | `/healthz` — dependency-free liveness |
| `api/routes/metrics.py` | `/metrics` — counter snapshot + repo gauges |
| `api/deps.py` | Pulls wired collaborators off `app.state` |
| `telemetry/models.py` | Pydantic wire contracts: aware-timestamp enforcement, finite `0 < n < 1e15` fields, printable-only `satelliteId`, status Literal |
| `telemetry/repository.py` | SQL only. All writes under `asyncio.Lock` + `BEGIN IMMEDIATE` so row+event commit atomically; `ON CONFLICT(satellite_id, timestamp) DO NOTHING` gives natural-key dedup without masking other constraint failures. Reads use a separate connection, so WAL snapshots never queue behind writers |
| `telemetry/service.py` | Business rules: dedup replay decisions, cache invalidation |
| `telemetry/outbox.py` | `OutboxRelay` task: polls pending events, delivers with exp backoff + jitter, dead-letters past `max_attempts`, prunes processed outbox rows + expired idempotency keys on an interval |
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
never touches either transport directly — that's the seam the 86 unit/API
tests target.

## Frontend (`frontend/src/`)

| Module | Responsibility |
|---|---|
| `api/types.ts` | Wire types: `Telemetry`, `TelemetryPage`, `Metrics`, query shape |
| `api/client.ts` | Fetch wrapper: timeout via AbortController, retries 429/5xx/network with exp backoff + jitter, honors `Retry-After`, sends `Idempotency-Key` on single POST |
| `state/useTelemetry.ts` | Reducer-owned dashboard state; request-sequence counter discards out-of-order responses; triggers refetch on filter/page change |
| `state/useMetrics.ts` | Polls `/metrics` every 3s (skips while the tab is hidden); keeps last snapshot on failure |
| `screens/DashboardScreen.tsx` | Layout composition only: header, banner, metrics panel, filter bar, chart, table, pager, form |
| `components/FilterBar.tsx` | Satellite-ID text filter (300ms debounce) + status chip group |
| `components/TelemetryTable.tsx` + `SortHeader.tsx` | Sortable row grid; per-row delete gated by a confirm on web |
| `components/TelemetryChart.tsx` | Altitude bar per visible row, colored by status + legend; follows filters/sort |
| `components/TelemetryForm.tsx` | Add-entry form (datetime picker, unit selectors, client-side validation) + CSV batch upload |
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
- **`ETag` / `If-None-Match`** — server emits an `ETag` per page query and answers `304` to callers that resend it (the dashboard doesn't)
- **Frozen `openapi.json`** — contract test fails on drift; `make contract` regenerates deliberately
- **`outbox` event envelope** — `{event_id, type, telemetry}`; at-least-once, consumers dedupe on `event_id`

## Auth design — JWT + RBAC (deferred, spec is unauthenticated)

How auth would slot in without restructuring — the seams already exist.

**Token flow.** `POST /auth/login` issues a short-lived access JWT (~15 min)
plus a refresh token; `POST /auth/refresh` rotates. HS256 against an env secret
for a single deploy; RS256 if tokens ever need cross-service verification.
Claims: `sub` (user id), `role`, `exp`, `iat`, `jti` (revocation hook).

**Placement.** Verification runs as a dependency, not a middleware — a
`require_role("operator")` `Depends` on the write routes keeps read endpoints
public and puts authorization next to the route it guards. If a middleware is
wanted for uniform 401s, it sits *inside* rate-limit/concurrency: rejected
requests shouldn't burn token-verification work, and authenticated users
shouldn't bypass back-pressure.

**Roles.** `viewer` → `GET /telemetry`, `GET /telemetry/:id`, `GET /metrics`.
`operator` → `viewer` + `POST`/`DELETE /telemetry`. `admin` → `operator` +
user management (`POST /auth/users`). Role checks live in one table —
`{route: required_role}` — not sprinkled across handlers.

**Storage.** `users(id, username UNIQUE, password_hash, role, created_at)` —
argon2id/bcrypt hash, never the password; same write-lock + `BEGIN IMMEDIATE`
path as everything else. Refresh tokens hashed at rest, revocable by `jti`.
Defaults fail closed: unknown role → 403, missing/expired/bad-signature token →
`401 + WWW-Authenticate`; `RLS`-style scoping (per-satellite) is the further
step if tenancy matters.

**Frontend.** Access token held in memory (not `localStorage` — XSS-readable);
`Authorization: Bearer` added by `api/client.ts`; `401` → login screen +
refresh attempt, `403` → "insufficient role" banner reusing `ErrorBanner`.
Form/table stay unchanged — auth is a client concern, not a component one.

**Why deferred.** The brief scopes no auth; the README risk list flags it for
real deployments. What's here shows it lands as additive layers (one table,
one dependency, one client header) rather than a redesign.
