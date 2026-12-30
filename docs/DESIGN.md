# Design — RocketLab Telemetry Dashboard

How the system is put together. The governing rules: each module does one
job, writes happen one at a time and never half-apply, and anything that can
wait (event delivery, caching, metrics) stays off the request path.

## Request lifecycle

```
client → [Metrics] → [CORS] → [RateLimit] → [Concurrency] → [Timeout] → route
           (runs first)         429+Retry-After  503+Retry-After  504
                                                        |
        write:  route → service → repo(one transaction: row + outbox event)
                                             ↘ cache.invalidate()
                relay task (background): poll outbox → deliver to webhook
                                         (or just mark done if none set)
                                             → delivered / retry / dead-letter
        read:   route → service → cached page → repo (ETag → 304)
```

Middleware order matters: Metrics runs first so it also counts requests the
other layers reject; Timeout runs last so it only limits the handler's own
time, not the time spent waiting in line.

## Backend (`backend/app/`)

| Module                           | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `config.py`                      | All settings in one frozen `Settings` class; each is an env var                                                                                                                                                                                                                                                                                                                                                                                  |
| `main.py`                        | Builds the app: opens the DB, seeds demo rows, connects the parts, starts the relay                                                                                                                                                                                                                                                                                                                                                              |
| `api/routes/telemetry.py`        | HTTP only: parses query params, sets headers/status codes, claims `Idempotency-Key`s, accepts the CSV batch                                                                                                                                                                                                                                                                                                                                      |
| `telemetry/batch.py`             | Parses `text/csv` into entries; a bad row fails the upload with a 422 naming the line; 500-row cap                                                                                                                                                                                                                                                                                                                                               |
| `api/routes/health.py`           | `/healthz` — health check that needs no dependencies                                                                                                                                                                                                                                                                                                                                                                                             |
| `api/routes/metrics.py`          | `/metrics` — request counters + DB counts                                                                                                                                                                                                                                                                                                                                                                                                        |
| `api/deps.py`                    | Gives routes the ready-made objects stored on `app.state`                                                                                                                                                                                                                                                                                                                                                                                        |
| `telemetry/models.py`            | Request/response validation: timestamps must carry a timezone, numbers finite and `0 < n < 1e15`, `satelliteId` printable only, `status` one of the three values                                                                                                                                                                                                                                                                                 |
| `telemetry/repository.py`        | SQL only. Writes take a lock and run in one transaction so the row and its event commit together; `ON CONFLICT(satellite_id, timestamp) DO NOTHING` treats "same satellite + timestamp + same values" as a duplicate without hiding other constraint failures, while different values at that key raise a conflict inside the transaction (so a batch can't half-apply). Reads use a second connection, so a long write never makes readers wait |
| `telemetry/service.py`           | Business rules: decides "new row vs repeat vs conflict" and clears the cache on writes                                                                                                                                                                                                                                                                                                                                                           |
| `telemetry/outbox.py`            | `OutboxRelay` background task: polls undelivered events, retries with growing delays, marks hopeless ones dead-letter after `max_attempts`, and periodically removes delivered rows + expired idempotency keys                                                                                                                                                                                                                                   |
| `telemetry/cache.py`             | `ReadCache`: keeps list results until a write clears them; also produces the `ETag`                                                                                                                                                                                                                                                                                                                                                              |
| `core/errors.py`                 | Turns errors into `{"detail": …}` JSON; builds the 429/503/504 + `Retry-After` responses                                                                                                                                                                                                                                                                                                                                                         |
| `core/middleware/rate_limit.py`  | Per-IP request budgets that refill over time (uses `X-Forwarded-For` behind `TRUSTED_PROXIES`, drops idle clients); writes get half the budget of reads                                                                                                                                                                                                                                                                                          |
| `core/middleware/concurrency.py` | Caps how many requests run at once (waits briefly, then 503) + rejects bodies over 64KB (413)                                                                                                                                                                                                                                                                                                                                                    |
| `core/middleware/timeout.py`     | A handler that runs too long gets a 504                                                                                                                                                                                                                                                                                                                                                                                                          |
| `core/middleware/metrics.py`     | Counts requests by route and status; ignores `/healthz`                                                                                                                                                                                                                                                                                                                                                                                          |
| `db/connection.py`               | SQLite setup: WAL mode, `busy_timeout`, dict-style rows                                                                                                                                                                                                                                                                                                                                                                                          |
| `db/schema.sql`                  | Tables + CHECK constraints + indexes; `UNIQUE(satellite_id, timestamp)` is what makes a re-submit a duplicate; pending outbox rows have their own index                                                                                                                                                                                                                                                                                          |
| `db/seed.py`                     | Demo rows inserted only if missing — safe to re-run                                                                                                                                                                                                                                                                                                                                                                                              |

Boundaries: routes never write SQL, the repository never sees HTTP, the
service layer knows neither — that separation is what the 87 unit/API tests
pin down.

## Frontend (`frontend/src/`)

| Module                                             | Responsibility                                                                                                                                                               |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api/types.ts`                                     | TypeScript shapes of the API payloads and query params                                                                                                                       |
| `api/client.ts`                                    | Fetch wrapper: request timeout, retries on 429/5xx/network errors with growing randomized delays, honors `Retry-After`, sends `Idempotency-Key` on single POST               |
| `state/useTelemetry.ts`                            | Owns all dashboard state; tags each request so a late answer can't overwrite a newer one; refetches when filter/page/sort changes                                            |
| `state/useMetrics.ts`                              | Polls `/metrics` every 3s (pauses while the tab is hidden); keeps the last good values on failure                                                                            |
| `screens/DashboardScreen.tsx`                      | Arranges the pieces: header, banner, metrics panel, filter bar, chart, table, pager, form                                                                                    |
| `components/FilterBar.tsx`                         | Satellite-ID search box (waits 300ms after typing) + status chips                                                                                                            |
| `components/TelemetryTable.tsx` + `SortHeader.tsx` | Sortable grid; on web a "are you sure?" dialog guards row delete                                                                                                             |
| `components/TelemetryChart.tsx`                    | One cluster per satellite; a bar per status present, height ∝ that subset's average altitude, colored by status, with a legend and a hover min/max tip; follows filters/sort |
| `components/TelemetryForm.tsx`                     | Add-entry form (date+time picker, unit selectors, same checks as the API) + CSV upload                                                                                       |
| `components/MetricsPanel.tsx`                      | Tiles for the counters; shows nothing until the first `/metrics` reply                                                                                                       |
| `components/StatusBadge.tsx`                       | healthy/degraded/critical pill                                                                                                                                               |
| `components/ErrorBanner.tsx`, `Spinner.tsx`        | Error surface + loading state                                                                                                                                                |
| `theme/theme.ts`                                   | The dark mission-control look: colors, borders, mono font                                                                                                                    |
| `utils/`                                           | `sort` (sort-toggle helper), `validate` (form rules mirroring the API), `format` (units, timestamps)                                                                         |

State flows one way: components ask for something
(`setFilters`/`addEntry`/`removeEntry`) → `useTelemetry` calls the API →
`refresh()` reloads the current page → state updates → components re-render.
Sorting is a `?sort=` query param — the API orders the whole result set, so
clicking a header refetches instead of reordering only the loaded rows.

## Shared contracts

- **Natural key** `(satelliteId, timestamp)` — same satellite + timestamp is
  the same entry: identical re-POSTs return the existing row, different values
  get a `409` (also makes test/seed data safe to re-run)
- **`Idempotency-Key`** — the client generates one per POST; the server
  answers retries with the stored response
- **`X-Idempotent-Replay`** — marks "this response is a repeat, not a new
  entry"
- **`Retry-After`** — tells the client how long to wait before retrying a
  429/503/504
- **`ETag` / `If-None-Match`** — the server sends an `ETag` per page; a caller
  that sends it back gets a cheap `304` when nothing changed (the dashboard
  doesn't use this)
- **Frozen `openapi.json`** — a committed copy of the API spec; the contract
  test fails if it drifts; `make contract` regenerates it on purpose
- **`outbox` event envelope** — each event is `{event_id, type, telemetry}`;
  delivery can repeat, so receivers should ignore duplicate `event_id`s

## Auth design — JWT + RBAC (deferred; the assignment didn't ask for login)

How auth would slot in without restructuring — the hooks for it are already
in place.

**Token flow.** `POST /auth/login` issues a short-lived access JWT (~15 min)
plus a refresh token; `POST /auth/refresh` rotates it. Sign with a shared
secret (HS256) for a single deploy; use public-key signatures (RS256) if
tokens ever need checking across services. Claims: `sub` (user id), `role`,
`exp`, `iat`, `jti` (token id, so it can be revoked).

**Placement.** Verification runs as a dependency, not a middleware — a
`require_role("operator")` `Depends` on the write routes keeps read endpoints
public and puts authorization next to the route it guards. If a middleware is
wanted for uniform 401s, it goes _inside_ rate-limit/concurrency: rejected
requests shouldn't spend effort on token checks, and authenticated users
shouldn't skip the overload protection.

**Roles.** `viewer` → `GET /telemetry`, `GET /telemetry/:id`, `GET /metrics`.
`operator` → `viewer` + `POST`/`DELETE /telemetry`. `admin` → `operator` +
user management (`POST /auth/users`). Role checks live in one table —
`{route: required_role}` — not sprinkled across handlers.

**Storage.** `users(id, username UNIQUE, password_hash, role, created_at)` —
argon2id/bcrypt hash, never the password; same write-lock + transaction path
as everything else. Refresh tokens stored hashed, revocable by `jti`. Unknown
or missing credentials are refused (unknown role → 403, missing/expired/bad
token → `401 + WWW-Authenticate`); per-satellite access rules are the further
step if tenancy matters.

**Frontend.** Access token held in memory (not `localStorage` — that is
readable by injected JavaScript); `Authorization: Bearer` added by
`api/client.ts`; `401` → login screen + refresh attempt, `403` →
"insufficient role" banner reusing `ErrorBanner`. Form/table stay unchanged —
auth is a client concern, not a component one.

**Why deferred.** The brief scopes no auth; the README risk list flags it for
real deployments. What's here shows it lands as small additions (one table,
one dependency, one client header) rather than a redesign.
