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
    # Bounded + finite: "1e999" would otherwise parse to inf, pass gt=0, and
    # serialize back as bare `Infinity` — invalid JSON on the way out.
    altitude: float = Field(gt=0, lt=1e15, allow_inf_nan=False)
    velocity: float = Field(gt=0, lt=1e15, allow_inf_nan=False)
    status: Status

    @field_validator("satelliteId")
    @classmethod
    def _no_control_chars(cls, v: str) -> str:
        # NUL/newlines in a free-text id corrupt CSV exports and make the
        # natural key unrepresentable — reject, don't sanitize.
        if any(ord(c) < 0x20 or ord(c) == 0x7F for c in v):
            raise ValueError("satelliteId must not contain control characters")
        return v

    @field_validator("timestamp", mode="before")
    @classmethod
    def _iso_only(cls, v):
        # Pydantic also accepts Unix epochs (ints, floats, and numeric
        # strings). The contract is ISO 8601 — parse with fromisoformat
        # ourselves and return the datetime, so pydantic never sees a bare
        # digit string it could misread as an epoch ("20261228" is a valid
        # compact date to fromisoformat but an epoch to pydantic → 1970).
        if isinstance(v, datetime):
            return v
        if not isinstance(v, str):
            raise ValueError(  # noqa: TRY004 — pydantic turns ValueError into 422; TypeError escapes
                "timestamp must be an ISO 8601 string"
            )
        try:
            return datetime.fromisoformat(v)
        except ValueError:
            raise ValueError("timestamp must be valid ISO 8601") from None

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
