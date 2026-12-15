.PHONY: help install install-ios core dev dev-mobile test lint typecheck infra-up infra-down migrate dev-api dev-api-legacy dev-api-postgres clean

help:
	@echo "  install            Install JS + Python deps"
	@echo "  install-ios        Install dependencies and prepare the iOS project"
	@echo "  core               Copy five trading modules to core-review/ as plain text"
	@echo "  dev                Start everything (mobile + api + agents) in parallel"
	@echo "  dev-mobile         Expo dev server"
	@echo "  dev-api            FastAPI dev server. Auth REQUIRED (DEV_AUTH_BYPASS=0)."
	@echo "  dev-api-legacy     FastAPI dev server with DEV_AUTH_BYPASS=1 (pre-mobile-auth)."
	@echo "  dev-api-postgres   FastAPI dev server with PostgresStore (needs infra-up + migrate)"
	@echo "  dev-agents         Agent smoke test"
	@echo "  infra-up           Start local Postgres + TimescaleDB + Redis"
	@echo "  infra-down         Stop local infra"
	@echo "  migrate            Apply Alembic migrations to the local Postgres"
	@echo "  test               Run all tests (JS + Python)"
	@echo "  lint               Run linters (ruff + eslint)"
	@echo "  typecheck          Run typecheckers (mypy + tsc)"
	@echo "  clean              Wipe node_modules, .venv, .turbo, dist"

install:
	pnpm install --frozen-lockfile
	uv sync --locked --all-packages

install-ios: install
	cd apps/mobile && (test -f ios/Podfile || pnpm exec expo prebuild --platform ios --no-install)
	cd apps/mobile/ios && pod install

core:
	mkdir -p core-review
	cp apps/agents/trading_agents/runtime.py core-review/01-run.txt
	cp apps/agents/trading_agents/graph.py core-review/02-flow.txt
	cp apps/agents/trading_agents/nodes/strategy_fit.py core-review/03-strategy.txt
	cp apps/agents/trading_agents/nodes/quant.py core-review/04-review.txt
	cp apps/agents/trading_agents/nodes/risk_officer.py core-review/05-risk.txt

dev:
	pnpm dev

dev-mobile:
	pnpm --filter @app/mobile dev

dev-api:
	DEV_AUTH_BYPASS=0 uv run --package api uvicorn app.main:app --reload --port 8000

dev-api-legacy:
	DEV_AUTH_BYPASS=1 uv run --package api uvicorn app.main:app --reload --port 8000

dev-api-postgres:
	USE_POSTGRES=1 DEV_AUTH_BYPASS=0 uv run --package api uvicorn app.main:app --reload --port 8000

migrate:
	uv run alembic -c infra/migrations/alembic.ini upgrade head

dev-agents:
	MORROW_MODE=quant USE_POSTGRES=0 uv run --package agents python -m trading_agents

infra-up:
	docker compose -f infra/docker-compose.yml up -d

infra-down:
	docker compose -f infra/docker-compose.yml down

test:
	pnpm test
	uv run --all-packages pytest

lint:
	pnpm lint
	uv run ruff check .

typecheck:
	pnpm typecheck
	uv run mypy apps packages

clean:
	pnpm clean || true
	rm -rf node_modules .turbo .venv
	find . -type d -name __pycache__ -exec rm -rf {} +
