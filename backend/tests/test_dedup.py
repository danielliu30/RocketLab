"""Dedup: natural-key replay and Idempotency-Key replay."""

import asyncio

from httpx import ASGITransport, AsyncClient

from app.main import create_app
from tests.conftest import ENTRY, make_settings


async def test_natural_key_dedup(client):
    r1 = await client.post("/telemetry", json=ENTRY)
    r2 = await client.post("/telemetry", json=ENTRY)
    assert r1.status_code == 201
    assert r2.status_code == 200
    assert r2.headers["x-idempotent-replay"] == "true"
    assert r1.json()["id"] == r2.json()["id"]
    assert (await client.get("/telemetry")).json()["total"] == 1


async def test_dedup_scoped_to_satellite_and_timestamp(client):
    """Same timestamp on a different satellite is a new row."""
    await client.post("/telemetry", json=ENTRY)
    r2 = await client.post("/telemetry", json={**ENTRY, "satelliteId": "SAT-OTHER"})
    assert r2.status_code == 201
    assert (await client.get("/telemetry")).json()["total"] == 2


async def test_idempotency_key_replay(client):
    headers = {"Idempotency-Key": "req-abc-1"}
    r1 = await client.post("/telemetry", json=ENTRY, headers=headers)
    # Different body, same key -> original response replayed, no new row.
    r2 = await client.post(
        "/telemetry", json={**ENTRY, "altitude": 999.0}, headers=headers
    )
    assert r1.status_code == 201
    assert r2.status_code == 201
    assert r2.headers["x-idempotent-replay"] == "true"
    assert r2.json() == r1.json()
    assert (await client.get("/telemetry")).json()["total"] == 1


async def test_seed_row_dedup_across_timestamp_formats(tmp_path):
    """Seed rows store '+00:00'; a 'Z'-suffixed POST must still replay."""
    app = create_app(make_settings(tmp_path, seed=True))
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c,
    ):
        before = (await c.get("/telemetry")).json()["total"]
        r = await c.post(
            "/telemetry",
            json={
                "satelliteId": "SAT-001",
                "timestamp": "2026-12-27T08:15:00Z",
                # seed-001's real values — identical payload replays,
                # different values would conflict.
                "altitude": 550.2,
                "velocity": 7.6,
                "status": "healthy",
            },
        )
        assert r.status_code == 200
        assert r.headers["x-idempotent-replay"] == "true"
        assert r.json()["id"] == "seed-001"
        assert (await c.get("/telemetry")).json()["total"] == before


async def test_same_key_different_values_conflict(client):
    """Same satellite+timestamp with different values is a 409, not a silent
    replay — the caller must know their new data was not stored."""
    r1 = await client.post("/telemetry", json=ENTRY)
    assert r1.status_code == 201
    r2 = await client.post("/telemetry", json={**ENTRY, "altitude": 700.0})
    assert r2.status_code == 409
    assert "SAT-T1" in r2.json()["detail"]
    items = (await client.get("/telemetry")).json()["items"]
    assert len(items) == 1
    assert items[0]["altitude"] == 500.0  # the original row kept its values


async def test_conflict_releases_idempotency_key(client):
    """A 409 must not leave the key claimed in-flight — a corrected retry
    under the same key gets to do the work."""
    await client.post("/telemetry", json=ENTRY)
    headers = {"Idempotency-Key": "conflict-k"}
    r = await client.post(
        "/telemetry", json={**ENTRY, "velocity": 9.9}, headers=headers
    )
    assert r.status_code == 409
    retry = await client.post(
        "/telemetry",
        json={**ENTRY, "timestamp": "2026-12-28T13:00:00Z"},
        headers=headers,
    )
    assert retry.status_code == 201


async def test_concurrent_same_key_requests_cannot_both_apply(client):
    """The claim INSERT serializes under the write lock: one request owns the
    key, the other sees it in flight instead of both applying the write."""
    headers = {"Idempotency-Key": "race-1"}
    bodies = [
        {**ENTRY, "altitude": 500.0},
        {**ENTRY, "altitude": 999.0},
    ]
    r1, r2 = await asyncio.gather(
        *(client.post("/telemetry", json=b, headers=headers) for b in bodies)
    )
    statuses = sorted(r.status_code for r in (r1, r2))
    assert statuses == [201, 409]
    assert (await client.get("/telemetry")).json()["total"] == 1


async def test_failed_claim_is_released_for_retry(app):
    """If the handler fails after claiming, the key must not stay stuck as
    in-flight — the client's retry gets to do the work."""

    async def fail(_body):
        raise RuntimeError("write blew up")

    app.state.service.create = fail
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        headers = {"Idempotency-Key": "retry-me"}
        resp = await c.post("/telemetry", json=ENTRY, headers=headers)
        assert resp.status_code == 500

        del app.state.service.create  # restore the bound method
        retry = await c.post("/telemetry", json=ENTRY, headers=headers)
        assert retry.status_code == 201
        replay = await c.post("/telemetry", json=ENTRY, headers=headers)
        assert replay.headers["x-idempotent-replay"] == "true"


async def test_different_keys_create_rows(client):
    for i in range(2):
        await client.post(
            "/telemetry", json=ENTRY, headers={"Idempotency-Key": f"k-{i}"}
        )
    # Same body twice, distinct keys -> natural-key dedup still applies.
    assert (await client.get("/telemetry")).json()["total"] == 1
