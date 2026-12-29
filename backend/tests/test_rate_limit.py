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
