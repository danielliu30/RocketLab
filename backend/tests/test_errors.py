"""Catch-all error shape + metrics counting of failed requests."""

from types import SimpleNamespace

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.middleware.metrics import MetricsMiddleware, MetricsRegistry


async def test_unhandled_exception_returns_json_500(app):
    @app.get("/boom")
    async def boom():
        raise RuntimeError("kaboom")

    # The server-error middleware sends our JSON 500, then re-raises so the
    # server logs it — tell the transport to surface the response, not the raise.
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        resp = await c.get("/boom")
        assert resp.status_code == 500
        assert resp.json() == {"detail": "internal server error"}
        metrics = (await c.get("/metrics")).json()
        assert metrics["requests_by_status"]["5xx"] == 1


async def test_metrics_records_middleware_level_failure():
    """An exception raised inside inner middleware never reaches the app's
    exception handlers — the outermost metrics layer counts it as a 500."""
    registry = MetricsRegistry()
    mw = MetricsMiddleware(SimpleNamespace(), registry)
    request = SimpleNamespace(url=SimpleNamespace(path="/telemetry"))

    async def call_next(_):
        raise RuntimeError("middleware blew up")

    with pytest.raises(RuntimeError):
        await mw.dispatch(request, call_next)
    assert registry.requests_by_status["5xx"] == 1
    assert registry.requests_by_route["/telemetry"] == 1
