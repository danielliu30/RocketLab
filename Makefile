# RocketLab — one entry point for setup, dev, and every test layer.
# Layers: `make test` (unit) -> `make smoke` (curl) -> `make e2e` (Playwright) -> `make test-all`.

PY ?= python3
VENV := backend/.venv
PIP := $(VENV)/bin/pip
PYTEST := $(VENV)/bin/pytest
UVICORN := $(VENV)/bin/uvicorn

.PHONY: setup dev-api dev-web lint fmt test test-backend test-frontend smoke e2e demo demo-link test-all docker-up docker-down clean contract load

setup: $(VENV)/bin/activate
	cd frontend && npm ci

$(VENV)/bin/activate:
	$(PY) -m venv $(VENV)
	$(PIP) install -r backend/requirements.txt -r backend/requirements-dev.txt

dev-api: $(VENV)/bin/activate
	cd backend && ../$(UVICORN) app.main:app --reload --port 8000

dev-web:
	cd frontend && npx expo start --web --port 8081

lint: $(VENV)/bin/activate
	cd backend && ../$(VENV)/bin/ruff check . && ../$(VENV)/bin/ruff format --check .
	cd frontend && npx prettier --check "../frontend/src/**/*.{ts,tsx}" "../e2e/**/*.ts"

fmt: $(VENV)/bin/activate
	cd backend && ../$(VENV)/bin/ruff format .
	cd frontend && npx prettier --write "../frontend/src/**/*.{ts,tsx}" "../e2e/**/*.ts"

test: lint test-backend test-frontend

test-backend: $(VENV)/bin/activate
	cd backend && ../$(PYTEST) -q

test-frontend:
	cd frontend && npm run typecheck && npm test -- --ci

smoke:
	BASE_URL=$${BASE_URL:-http://localhost:8000} bash scripts/smoke.sh

e2e:
	cd e2e && npm ci && npx playwright install chromium && npx playwright test

# Per-component walkthroughs — every test records a .webm to e2e/demo-results/.
demo:
	cd e2e && npm ci && npx playwright install chromium && npx playwright test --config=demo.config.ts

# Public URL for the running stack via ngrok + a same-origin gateway.
demo-link:
	bash scripts/demo-link.sh

test-all: test smoke

# Deliberate API contract change: regenerates backend/openapi.json.
contract: $(VENV)/bin/activate
	cd backend && UPDATE_CONTRACT=1 ../$(PYTEST) -q tests/test_contract.py

# Load driver; override e.g. `make load ARGS="--base-url http://localhost:8001 --reads 5000"`
load: $(VENV)/bin/activate
	$(VENV)/bin/python scripts/load.py $(ARGS)

docker-up:
	docker compose up -d --build

docker-down:
	docker compose down

clean:
	rm -rf $(VENV) backend/data frontend/node_modules e2e/node_modules e2e/test-results
