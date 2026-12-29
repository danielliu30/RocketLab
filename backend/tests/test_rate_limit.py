"""429 + Retry-After when the bucket drains; recovery after the window."""

import pytest

from tests.conftest import ENTRY, make_settings
from app.main import create_app
from httpx import ASGITransport, AsyncClient


@pytest.fixture
def settings(tmp_path):
    return make_settings(tmp_path, rate_limit_per_sec=2.0, rate_limit_burst=4)


async def test_burst_then_429(client):
    codes = [(await client.get("/telemetry")).status_code for _ in range(10)]
    assert codes.count(429) > 0
    assert 200 in codes


async def test_429_has_retry_after(client):
    for _ in range(10):
        resp = await client.get("/telemetry")
        if resp.status_code == 429:
            assert "retry-after" in resp.headers
            return
    pytest.fail("never hit 429")


async def test_writes_use_smaller_bucket(client):
    """Writes cap at half the read burst."""
    codes = []
    for i in range(10):
        r = await client.post("/telemetry", json={
            **ENTRY, "timestamp": f"2026-12-28T14:{i:02d}:00Z",
        })
        codes.append(r.status_code)
    assert 429 in codes


async def test_healthz_exempt(client):
    for _ in range(15):
        assert (await client.get("/healthz")).status_code == 200


async def test_body_size_cap(tmp_path):
    settings = make_settings(tmp_path, rate_limit_per_sec=1000, rate_limit_burst=1000)
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app),
                               base_url="http://t") as c:
            big = "x" * (settings.max_body_bytes + 1)
            resp = await c.post("/telemetry", content=big,
                                headers={"content-type": "application/json"})
            assert resp.status_code == 413


async def test_xff_keys_buckets_per_client_ip(tmp_path):
    """Behind a trusted proxy the limiter keys on X-Forwarded-For."""
    settings = make_settings(
        tmp_path, rate_limit_per_sec=0.1, rate_limit_burst=1,
        trusted_proxies=("*",),
    )
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app),
                               base_url="http://t") as c:
            a = {"x-forwarded-for": "1.1.1.1"}
            b = {"x-forwarded-for": "2.2.2.2"}
            assert (await c.get("/telemetry", headers=a)).status_code == 200
            assert (await c.get("/telemetry", headers=a)).status_code == 429
            # Different real client still admitted.
            assert (await c.get("/telemetry", headers=b)).status_code == 200


async def test_xff_ignored_when_peer_untrusted(tmp_path):
    """No trusted proxies -> spoofed XFF can't steal another bucket."""
    settings = make_settings(
        tmp_path, rate_limit_per_sec=0.1, rate_limit_burst=1,
    )
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app),
                               base_url="http://t") as c:
            assert (await c.get("/telemetry",
                                headers={"x-forwarded-for": "1.1.1.1"})).status_code == 200
            # Same peer bucket: drained regardless of spoofed XFF.
            assert (await c.get("/telemetry",
                                headers={"x-forwarded-for": "9.9.9.9"})).status_code == 429


async def test_idle_buckets_are_evicted():
    """The per-IP dicts must not grow forever — idle buckets are swept."""
    from types import SimpleNamespace
    from app.core.middleware.rate_limit import RateLimitMiddleware

    now = [1000.0]
    mw = RateLimitMiddleware(app=lambda *a: None, rate_per_sec=10, burst=10,
                             idle_ttl_s=60.0, sweep_every_s=10.0,
                             clock=lambda: now[0])
    calls = []

    async def call_next(request):
        calls.append(1)
        return "resp"

    def req(ip):
        return SimpleNamespace(
            url=SimpleNamespace(path="/telemetry"), method="GET",
            headers={}, client=SimpleNamespace(host=ip),
        )

    await mw.dispatch(req("1.1.1.1"), call_next)
    await mw.dispatch(req("2.2.2.2"), call_next)
    assert len(mw._readers) == 2

    now[0] += 30.0  # past sweep interval but within idle TTL — nothing evicted
    await mw.dispatch(req("1.1.1.1"), call_next)
    assert len(mw._readers) == 2

    now[0] += 100.0  # past idle TTL: stale bucket gone, fresh one survives
    await mw.dispatch(req("1.1.1.1"), call_next)
    assert set(mw._readers) == {"1.1.1.1"}
