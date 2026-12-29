"""Outbox: atomic enqueue, relay delivery, backoff/dead-letter, restart."""

import httpx
from fastapi import FastAPI, Request
from httpx import ASGITransport

from app.db.connection import close_connection, open_connection
from app.main import create_app
from app.telemetry.outbox import OutboxRelay
from app.telemetry.repository import TelemetryRepository
from tests.conftest import ENTRY, make_settings


async def _pending(repo):
    return await repo.fetch_pending(100)


async def _outbox_count(repo):
    cur = await repo._conn.execute("SELECT COUNT(*) AS n FROM outbox")
    return (await cur.fetchone())["n"]


async def test_write_enqueues_event_atomically(app, client):
    await client.post("/telemetry", json=ENTRY)
    rows = await _pending(app.state.repo)
    assert len(rows) == 1
    assert rows[0]["event_type"] == "telemetry.created"
    assert '"telemetry"' in rows[0]["payload_json"]


async def test_delete_enqueues_event(app, seeded_client):
    client, entry = seeded_client
    await client.delete(f"/telemetry/{entry['id']}")
    rows = await _pending(app.state.repo)
    types = {r["event_type"] for r in rows}
    assert "telemetry.deleted" in types


async def test_relay_delivers_to_webhook(tmp_path):
    received = []
    sink = FastAPI()

    @sink.post("/hook")
    async def hook(request: Request):
        received.append(await request.json())
        return {"ok": True}

    settings = make_settings(
        tmp_path, webhook_url="http://sink/hook", relay_poll_s=0.02
    )
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        # Point the relay's real httpx client at the in-process sink.
        app.state.relay._client = httpx.AsyncClient(transport=ASGITransport(app=sink))
        async with httpx.AsyncClient(
            transport=ASGITransport(app=app), base_url="http://t"
        ) as c:
            await c.post("/telemetry", json=ENTRY)
        await app.state.relay.process_batch()
        assert len(received) == 1
        assert received[0]["type"] == "telemetry.created"
        assert received[0]["event_id"]
        assert await _pending(app.state.repo) == []


async def test_relay_noop_sink_marks_processed(app, client):
    await client.post("/telemetry", json=ENTRY)
    assert await app.state.relay.process_batch() == 1
    assert await _pending(app.state.repo) == []


async def test_relay_dead_letters_after_max_attempts(tmp_path):
    sink = FastAPI()

    @sink.post("/hook")
    async def hook():
        from fastapi.responses import JSONResponse

        return JSONResponse({"nope": 1}, status_code=500)

    settings = make_settings(
        tmp_path,
        webhook_url="http://sink/hook",
        relay_max_attempts=2,
        relay_backoff_base_s=0.001,
        relay_poll_s=0.02,
    )
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        app.state.relay._client = httpx.AsyncClient(transport=ASGITransport(app=sink))
        async with httpx.AsyncClient(
            transport=ASGITransport(app=app), base_url="http://t"
        ) as c:
            await c.post("/telemetry", json=ENTRY)
        repo = app.state.repo
        await app.state.relay.process_batch()  # attempt 1 -> rescheduled
        # Force next attempt due now.
        await repo._conn.execute(
            "UPDATE outbox SET next_attempt_at = '2000-01-01T00:00:00Z'"
        )
        await repo._conn.commit()
        await app.state.relay.process_batch()  # attempt 2 -> dead-letter
        cur = await repo._conn.execute(
            "SELECT attempts, last_error, next_attempt_at FROM outbox"
        )
        row = await cur.fetchone()
        assert row["attempts"] == 2
        assert row["last_error"]
        assert row["next_attempt_at"].startswith("9999")


async def test_relay_prunes_on_interval_not_every_batch(tmp_path):
    """The prune DELETE takes the write lock — running it per 500ms poll would
    add contention for zero benefit against a 24h TTL."""
    settings = make_settings(tmp_path)
    conn = await open_connection(settings.db_path)
    repo = TelemetryRepository(conn)
    relay = OutboxRelay(repo, settings)  # standalone: no background task
    prunes = 0
    real = repo.prune_processed

    async def spy(ttl_s):
        nonlocal prunes
        prunes += 1
        return await real(ttl_s)

    repo.prune_processed = spy
    await relay.process_batch()
    await relay.process_batch()
    await close_connection(conn)
    assert prunes == 1


async def test_relay_prunes_expired_idempotency_keys(tmp_path):
    """The TTL on idempotency keys must actually fire — an unpruned table
    grows forever and stale keys replay past their window."""
    settings = make_settings(tmp_path, idempotency_ttl_s=0.0)
    conn = await open_connection(settings.db_path)
    repo = TelemetryRepository(conn)
    relay = OutboxRelay(repo, settings)
    await repo.claim_idempotency("stale-key")
    await relay.process_batch()
    assert await repo.get_idempotency("stale-key") is None
    await close_connection(conn)


async def test_unprocessed_events_survive_restart(tmp_path):
    settings = make_settings(tmp_path, webhook_url=None)
    app1 = create_app(settings)
    async with (
        app1.router.lifespan_context(app1),
        httpx.AsyncClient(transport=ASGITransport(app=app1), base_url="http://t") as c,
    ):
        await c.post("/telemetry", json=ENTRY)
    # New app instance on the same DB drains the pending event on boot.
    app2 = create_app(settings)
    async with app2.router.lifespan_context(app2):
        assert await app2.state.relay.process_batch() == 1
        assert await _pending(app2.state.repo) == []


async def test_processed_rows_pruned(tmp_path):
    settings = make_settings(tmp_path, processed_ttl_s=0.0, relay_prune_interval_s=0.0)
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=ASGITransport(app=app), base_url="http://t"
        ) as c:
            await c.post("/telemetry", json=ENTRY)
        await app.state.relay.process_batch()  # processes + prunes (ttl 0)
        assert await _outbox_count(app.state.repo) == 0
