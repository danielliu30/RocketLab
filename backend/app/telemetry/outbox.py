"""Transactional outbox relay.

Writes enqueue an event in the same transaction as the row; this asyncio task
drains pending events off the request hot path. Delivery is at-least-once:
crash after deliver-before-marked replays on boot — consumers dedupe on
`event.id`. Without WEBHOOK_URL the sink is a no-op (pattern still exercised).
"""

import asyncio
import json
import logging
import random
import time
import uuid
from datetime import UTC, datetime, timedelta

import httpx

from app.telemetry.repository import TelemetryRepository

log = logging.getLogger("rocketlab.outbox")


def _now() -> datetime:
    return datetime.now(UTC)


def build_event(event_type: str, row: dict) -> dict:
    return {
        "id": uuid.uuid4().hex,
        "event_type": event_type,
        "payload_json": json.dumps(
            {"event_id": None, "type": event_type, "telemetry": row}
        ),
        "created_at": _now().isoformat(),
        "next_attempt_at": _now().isoformat(),
    }


def finalize_event(event: dict) -> dict:
    """Stamp the event id into the payload once it exists — the envelope
    carries `event_id` for consumer dedup, but the id is only known after
    `build_event` mints it, hence this second pass."""
    payload = json.loads(event["payload_json"])
    payload["event_id"] = event["id"]
    event["payload_json"] = json.dumps(payload)
    return event


class OutboxRelay:
    def __init__(self, repo: TelemetryRepository, settings) -> None:
        self._repo = repo
        self._settings = settings
        self._stop = asyncio.Event()
        self._client: httpx.AsyncClient | None = None
        self._last_prune: float | None = None

    async def start(self) -> asyncio.Task:
        self._client = httpx.AsyncClient(timeout=self._settings.relay_webhook_timeout_s)
        return asyncio.create_task(self._run(), name="outbox-relay")

    async def stop(self) -> None:
        self._stop.set()
        if self._client:
            await self._client.aclose()

    async def _run(self) -> None:
        while not self._stop.is_set():
            try:
                await self.process_batch()
            except Exception:
                log.exception("outbox batch failed")
            try:
                await asyncio.wait_for(self._stop.wait(), self._settings.relay_poll_s)
            except TimeoutError:
                pass

    async def process_batch(self) -> int:
        """Drain one batch; returns events attempted. Testable on its own."""
        pending = await self._repo.fetch_pending(self._settings.relay_batch_size)
        for row in pending:
            await self._deliver_or_retry(row)
        if (
            self._last_prune is None
            or time.monotonic() - self._last_prune
            >= self._settings.relay_prune_interval_s
        ):
            await self._repo.prune_processed(self._settings.processed_ttl_s)
            # Idempotency keys expire too — the table would grow forever and
            # stale keys would replay far past their intended window.
            await self._repo.prune_idempotency(self._settings.idempotency_ttl_s)
            self._last_prune = time.monotonic()
        return len(pending)

    async def _deliver_or_retry(self, row) -> None:
        try:
            await self._deliver(row["payload_json"])
            await self._repo.mark_processed(row["id"])
        except Exception as exc:  # noqa: BLE001 — any delivery failure retries
            attempts = row["attempts"] + 1
            if attempts >= self._settings.relay_max_attempts:
                await self._repo.dead_letter(row["id"], attempts, str(exc))
                log.warning("event %s dead-lettered: %s", row["id"], exc)
                return
            delay = self._settings.relay_backoff_base_s * (2**attempts)
            delay += random.uniform(0, delay * 0.25)
            next_at = (_now() + timedelta(seconds=delay)).isoformat()
            await self._repo.reschedule(row["id"], attempts, next_at, str(exc))

    async def _deliver(self, payload_json: str) -> None:
        if not self._settings.webhook_url:
            return  # no-op sink
        resp = await self._client.post(
            self._settings.webhook_url,
            content=payload_json,
            headers={"content-type": "application/json"},
        )
        resp.raise_for_status()
