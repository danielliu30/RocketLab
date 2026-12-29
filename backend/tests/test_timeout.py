"""Timeout middleware: a handler slower than request_timeout_s -> 504."""

import asyncio

from httpx import ASGITransport, AsyncClient

from app.main import create_app
from tests.conftest import make_settings


async def test_slow_handler_504(tmp_path):
    app = create_app(make_settings(tmp_path, request_timeout_s=0.05))

    @app.get("/slow")
    async def slow():
        await asyncio.sleep(1)
        return {}

    async with app.router.lifespan_context(app):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as c:
            r = await c.get("/slow")
            assert r.status_code == 504
            assert "retry-after" in r.headers


async def test_fast_handler_unaffected(tmp_path):
    """Normal requests still pass under a tight timeout."""
    app = create_app(make_settings(tmp_path, request_timeout_s=2.0))
    async with app.router.lifespan_context(app):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as c:
            assert (await c.get("/healthz")).status_code == 200
            assert (await c.get("/telemetry")).status_code == 200
