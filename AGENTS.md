# RocketLab — Agent Rules

Stack: FastAPI + SQLite backend (`backend/`), React Native Web frontend (`frontend/`),
docker-compose stack (api :8000, web :8088, `SEED=1`). Commands run via `make`.

## Gates — all must pass before merge

1. `make test` — ruff check + format, prettier, backend pytest, frontend `tsc --noEmit` + jest.
2. `make smoke` — 12/12 against a running stack.
3. `make e2e` — required when UI or API behavior changes. The web image bakes the
   frontend at build time, so run `docker compose up -d --build` first or you'll
   test a stale build.
4. `make contract` — regenerate + commit `openapi.json` whenever the API surface
   changes (params, shapes, status codes).
5. CI (`.github/workflows/ci.yml`: backend, frontend, smoke jobs) must be green
   on the PR before merging.

## Review rules

- Self-review the full diff before opening or merging a PR. Flag findings by
  severity with file:line; correctness, safety, performance, and UX regressions
  block merge.
- Only remove code when it doesn't impact correctness, safety, performance, or
  user experience. Wire-contract fields that mirror the real API response are
  not dead code — keep them even if nothing reads them yet.
- Behavior changes ship with tests in the same change (backend pytest,
  frontend jest, and/or e2e spec). No tests, no merge.
- Keep diffs minimal — one logical change per PR; follow the existing code style
  and conventions already in the codebase.

## Merge rules

- Merge only when every applicable gate is green. Never merge with red CI or
  unrun tests.
- Merge PRs in dependency order; rebase/retest dependents if the base changes.
- After merging: delete the feature branch and sync local `main` to `origin/main`.
- Feature work lands via PRs — don't push directly to `main`.

## Gotchas

- Frontend changes are invisible in the compose stack until `docker compose up
  -d --build` — the image bakes `dist/` at build time.
- Pagination depends on the `, id` tiebreak in `ORDER BY` — keep it when adding
  sort keys, and extend `SortKey`/`SORT_ORDERS`/`openapi.json` together.
- E2E specs snapshot rows via the API and restore them after each test — keep
  that cleanup intact when adding specs.
