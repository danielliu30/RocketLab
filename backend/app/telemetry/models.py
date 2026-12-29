"""Pydantic schemas. `TelemetryCreate` is the wire contract; `Telemetry` is
what the API returns (server-assigned id + createdAt)."""

from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

Status = Literal["healthy", "degraded", "critical"]
STATUSES = ("healthy", "degraded", "critical")


class TelemetryCreate(BaseModel):
    satelliteId: str = Field(min_length=1, max_length=64)
    timestamp: datetime
    altitude: float = Field(gt=0)
    velocity: float = Field(gt=0)
    status: Status

    @field_validator("timestamp")
    @classmethod
    def _require_aware(cls, v: datetime) -> datetime:
        # Naive datetimes would serialize in local time, so the same instant
        # could produce two different natural keys and silently bypass dedup.
        # Rejecting them keeps (satellite_id, timestamp) a stable identity.
        if v.tzinfo is None:
            raise ValueError(
                "timestamp must include a timezone (ISO 8601, e.g. 2026-12-27T08:15:00Z)"
            )
        return v.astimezone(UTC)


class Telemetry(TelemetryCreate):
    id: str
    createdAt: datetime


class TelemetryBatchResult(BaseModel):
    items: list[Telemetry]
    created: int
    replayed: int


class TelemetryPage(BaseModel):
    items: list[Telemetry]
    total: int
    page: int
    page_size: int
