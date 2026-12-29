"""CSV batch import. Server-side parsing keeps one validation authority —
the same TelemetryCreate model the JSON endpoints use."""

import csv
import io

from pydantic import ValidationError

from app.core.errors import ApiError
from app.telemetry.models import TelemetryCreate

MAX_BATCH_ROWS = 500

COLUMNS = {"satelliteId", "timestamp", "altitude", "velocity", "status"}


def parse_csv(text: str) -> list[TelemetryCreate]:
    """Parse a CSV with a header row into validated TelemetryCreate rows.

    Any malformed row rejects the whole file 422 — client bugs get a loud
    signal naming the row; dedup replays inside the file are normal, not
    errors (handled downstream by the create path).
    """
    # Cheap cap before any parsing work (the 64KB body cap bounds it anyway).
    if text.count("\n") > MAX_BATCH_ROWS + 2:
        raise ApiError(422, f"batch exceeds {MAX_BATCH_ROWS} rows")
    reader = csv.DictReader(io.StringIO(text.lstrip("﻿")))
    # Exact column set — extra columns would be silently dropped otherwise.
    if set(reader.fieldnames or ()) != COLUMNS:
        raise ApiError(422, f"CSV header must be exactly: {', '.join(sorted(COLUMNS))}")
    items: list[TelemetryCreate] = []
    for line_no, raw in enumerate(reader, start=2):  # line 1 is the header
        extra = raw.pop(None, None)
        if extra and any(v.strip() for v in extra):
            raise ApiError(422, f"row {line_no}: more fields than the header")
        raw = {k: (v or "").strip() for k, v in raw.items()}
        if not any(raw.values()):
            continue  # blank line, skip
        try:
            items.append(TelemetryCreate.model_validate(raw))
        except ValidationError as e:
            first = e.errors()[0]
            raise ApiError(
                422, f"row {line_no}: {first['loc'][0]} — {first['msg']}"
            ) from e
    if not items:
        raise ApiError(422, "CSV contains no data rows")
    return items
