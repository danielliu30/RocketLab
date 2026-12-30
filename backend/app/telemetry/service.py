"""Business rules on top of the repository: dedup decisions, idempotent
replay, cache invalidation. Routes stay thin; this is the seam tests target."""

import uuid
from datetime import UTC, datetime

from app.telemetry.cache import ReadCache
from app.telemetry.models import Telemetry, TelemetryCreate, TelemetryPage
from app.telemetry.outbox import build_event
from app.telemetry.repository import TelemetryRepository


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _to_model(row) -> Telemetry:
    return Telemetry(
        id=row["id"],
        satelliteId=row["satellite_id"],
        timestamp=row["timestamp"],
        altitude=row["altitude"],
        velocity=row["velocity"],
        status=row["status"],
        createdAt=row["created_at"],
    )


class TelemetryService:
    def __init__(self, repo: TelemetryRepository, cache: ReadCache) -> None:
        self._repo = repo
        self._cache = cache

    async def create(self, payload: TelemetryCreate) -> tuple[Telemetry, bool]:
        """Returns (entry, created). Identical natural-key dups replay the
        existing row; same key with different values raises
        DuplicateConflictError."""
        row = {
            "id": uuid.uuid4().hex,
            "satellite_id": payload.satelliteId,
            "timestamp": payload.timestamp.isoformat(),
            "altitude": payload.altitude,
            "velocity": payload.velocity,
            "status": payload.status,
            "created_at": _now(),
        }
        event = build_event("telemetry.created", row)
        created, effective = await self._repo.insert(row, event)
        if not created:
            return _to_model(effective), False
        self._cache.invalidate()
        return _to_model({**row}), True

    async def create_many(
        self, payloads: list[TelemetryCreate]
    ) -> list[tuple[Telemetry, bool]]:
        """Atomic batch: all rows + outbox events in one transaction.
        Per-payload (entry, created) in input order; identical dups replay, a
        same-key different-values row raises DuplicateConflictError and rolls
        the whole file back."""
        rows = []
        events = []
        for payload in payloads:
            row = {
                "id": uuid.uuid4().hex,
                "satellite_id": payload.satelliteId,
                "timestamp": payload.timestamp.isoformat(),
                "altitude": payload.altitude,
                "velocity": payload.velocity,
                "status": payload.status,
                "created_at": _now(),
            }
            rows.append(row)
            events.append(build_event("telemetry.created", row))
        results = await self._repo.insert_many(rows, events)
        out = [(_to_model(effective), created) for created, effective in results]
        if any(created for created, _ in results):
            self._cache.invalidate()
        return out

    async def get(self, telemetry_id: str) -> Telemetry | None:
        row = await self._repo.get(telemetry_id)
        return _to_model(row) if row else None

    async def delete(self, telemetry_id: str) -> bool:
        event = build_event("telemetry.deleted", {"id": telemetry_id})
        deleted = await self._repo.delete(telemetry_id, event)
        if deleted:
            self._cache.invalidate()
        return deleted

    async def list(
        self,
        satellite_id: str | None,
        status: str | None,
        page: int,
        page_size: int,
        sort: str,
    ) -> TelemetryPage:
        key = self._cache.key_for(
            {
                "satellite_id": satellite_id,
                "status": status,
                "page": page,
                "page_size": page_size,
                "sort": sort,
            }
        )
        cached = self._cache.get(key)
        if cached is not None:
            return TelemetryPage.model_validate_json(cached)

        rows, total = await self._repo.list_page(
            satellite_id, status, page, page_size, sort
        )
        result = TelemetryPage(
            items=[_to_model(r) for r in rows],
            total=total,
            page=page,
            page_size=page_size,
        )
        self._cache.put(key, result.model_dump_json())
        return result

    def etag_for(self, query: dict) -> str:
        return self._cache.etag_for(self._cache.key_for(query))
