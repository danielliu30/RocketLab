"""Concurrent writes serialize cleanly: no 5xx, no lost rows, dedup holds."""

import asyncio

from tests.conftest import ENTRY


async def test_parallel_posts_all_persist(client):
    async def post(i):
        return await client.post(
            "/telemetry",
            json={
                **ENTRY,
                "timestamp": f"2026-12-28T13:{i:02d}:00Z",
            },
        )

    responses = await asyncio.gather(*(post(i) for i in range(25)))
    assert all(r.status_code == 201 for r in responses)
    assert (await client.get("/telemetry")).json()["total"] == 25


async def test_parallel_duplicate_posts_dedup(client):
    """25 identical writes racing -> exactly one row."""
    responses = await asyncio.gather(
        *(client.post("/telemetry", json=ENTRY) for _ in range(25))
    )
    codes = {r.status_code for r in responses}
    assert codes <= {200, 201}
    assert sum(r.status_code == 201 for r in responses) == 1
    assert (await client.get("/telemetry")).json()["total"] == 1


async def test_parallel_deletes_idempotent(client):
    await client.post("/telemetry", json=ENTRY)
    entry = (await client.get("/telemetry")).json()["items"][0]
    responses = await asyncio.gather(
        *(client.delete(f"/telemetry/{entry['id']}") for _ in range(10))
    )
    assert sum(r.status_code == 204 for r in responses) == 1
    assert sum(r.status_code == 404 for r in responses) == 9


async def test_chunked_body_over_cap_413(tmp_path):
    """No content-length header must not bypass the body cap."""
    from httpx import ASGITransport, AsyncClient

    from app.main import create_app
    from tests.conftest import make_settings

    settings = make_settings(tmp_path, max_body_bytes=200)
    app = create_app(settings)

    async def chunks():
        yield b"x" * 300  # no content-length -> transfer-encoding: chunked

    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c,
    ):
        resp = await c.post("/telemetry", content=chunks())
        assert resp.status_code == 413

        # Under the cap the buffered body still reaches the handler.
        async def small():
            yield (
                b'{"satelliteId": "S", "timestamp": "2026-12-28T00:00:00Z",'
                b' "altitude": 1, "velocity": 1, "status": "healthy"}'
            )

        resp = await c.post(
            "/telemetry", content=small(), headers={"content-type": "application/json"}
        )
        assert resp.status_code == 201
