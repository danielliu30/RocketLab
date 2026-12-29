"""Concurrent writes serialize cleanly: no 5xx, no lost rows, dedup holds."""

import asyncio

from tests.conftest import ENTRY


async def test_parallel_posts_all_persist(client):
    async def post(i):
        return await client.post("/telemetry", json={
            **ENTRY, "timestamp": f"2026-12-28T13:{i:02d}:00Z",
        })

    responses = await asyncio.gather(*(post(i) for i in range(25)))
    assert all(r.status_code == 201 for r in responses)
    assert (await client.get("/telemetry")).json()["total"] == 25


async def test_parallel_duplicate_posts_dedup(client):
    """25 identical writes racing -> exactly one row."""
    responses = await asyncio.gather(*(
        client.post("/telemetry", json=ENTRY) for _ in range(25)
    ))
    codes = {r.status_code for r in responses}
    assert codes <= {200, 201}
    assert sum(r.status_code == 201 for r in responses) == 1
    assert (await client.get("/telemetry")).json()["total"] == 1


async def test_parallel_deletes_idempotent(client):
    await client.post("/telemetry", json=ENTRY)
    entry = (await client.get("/telemetry")).json()["items"][0]
    responses = await asyncio.gather(*(
        client.delete(f"/telemetry/{entry['id']}") for _ in range(10)
    ))
    assert sum(r.status_code == 204 for r in responses) == 1
    assert sum(r.status_code == 404 for r in responses) == 9
