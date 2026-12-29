import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.main import create_app

ENTRY = {
    "satelliteId": "SAT-T1",
    "timestamp": "2026-12-28T12:00:00Z",
    "altitude": 500.0,
    "velocity": 7.5,
    "status": "healthy",
}


def make_settings(tmp_path: str, **overrides) -> Settings:
    base = {
        "db_path": str(tmp_path / "test.db"),
        "seed": False,
        "relay_poll_s": 0.02,
        # Generous defaults: tests exercise limits by overriding explicitly.
        "rate_limit_per_sec": 1000.0,
        "rate_limit_burst": 1000,
    }
    base.update(overrides)
    return Settings(**base)


@pytest.fixture
def settings(tmp_path):
    return make_settings(tmp_path)


@pytest_asyncio.fixture
async def app(settings):
    application = create_app(settings)
    async with application.router.lifespan_context(application):
        yield application


@pytest_asyncio.fixture
async def client(app):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


@pytest_asyncio.fixture
async def seeded_client(client):
    """One entry already persisted."""
    resp = await client.post("/telemetry", json=ENTRY)
    assert resp.status_code == 201
    return client, resp.json()
