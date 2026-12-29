"""App factory: wires settings -> DB -> repo -> service -> relay, middleware
outermost-first: CORS -> rate limit -> concurrency -> timeout -> routes."""

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import health, metrics, telemetry
from app.config import Settings, get_settings
from app.core.errors import (
    ApiError,
    api_error_handler,
    unhandled_error_handler,
    validation_error_handler,
)
from app.core.middleware.concurrency import ConcurrencyMiddleware
from app.core.middleware.metrics import MetricsMiddleware, MetricsRegistry
from app.core.middleware.rate_limit import RateLimitMiddleware
from app.core.middleware.timeout import TimeoutMiddleware
from app.db.connection import close_connection, open_connection
from app.db.seed import seed
from app.telemetry.cache import ReadCache
from app.telemetry.outbox import OutboxRelay
from app.telemetry.repository import TelemetryRepository
from app.telemetry.service import TelemetryService

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        conn = await open_connection(settings.db_path)
        # Reads get their own connection so WAL readers never queue behind a
        # write transaction — a shared ":memory:" database can't be opened
        # twice, so that case keeps the single connection.
        read_conn = (
            conn
            if settings.db_path == ":memory:"
            else await open_connection(settings.db_path)
        )
        repo = TelemetryRepository(conn, read_conn)
        if settings.seed:
            async with repo.write_lock:
                await seed(conn)
                await conn.commit()
        relay = OutboxRelay(repo, settings)
        relay_task = await relay.start()

        app.state.settings = settings
        app.state.repo = repo
        app.state.service = TelemetryService(repo, ReadCache())
        app.state.relay = relay

        yield

        await relay.stop()
        relay_task.cancel()
        try:
            await relay_task
        except asyncio.CancelledError:
            pass
        await close_connection(conn)
        if read_conn is not conn:
            await close_connection(read_conn)

    app = FastAPI(title="RocketLab Telemetry API", lifespan=lifespan)
    app.state.metrics = MetricsRegistry()

    # Added innermost-first: last added is outermost at runtime.
    app.add_middleware(TimeoutMiddleware, timeout_s=settings.request_timeout_s)
    app.add_middleware(
        ConcurrencyMiddleware,
        max_in_flight=settings.max_in_flight,
        overload_wait_s=settings.overload_wait_s,
        max_body_bytes=settings.max_body_bytes,
    )
    app.add_middleware(
        RateLimitMiddleware,
        rate_per_sec=settings.rate_limit_per_sec,
        burst=settings.rate_limit_burst,
        trusted_proxies=settings.trusted_proxies,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(MetricsMiddleware, registry=app.state.metrics)

    app.add_exception_handler(ApiError, api_error_handler)
    app.add_exception_handler(RequestValidationError, validation_error_handler)
    app.add_exception_handler(Exception, unhandled_error_handler)
    app.include_router(health.router)
    app.include_router(metrics.router)
    app.include_router(telemetry.router)
    return app


app = create_app()
