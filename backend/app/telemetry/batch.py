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
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames or not COLUMNS.issubset(set(reader.fieldnames)):
        raise ApiError(422, f"CSV header must include: {', '.join(sorted(COLUMNS))}")
    items: list[TelemetryCreate] = []
    for line_no, raw in enumerate(reader, start=2):  # line 1 is the header
        if not any((v or "").strip() for v in raw.values()):
            continue  # blank line, skip
        try:
            items.append(TelemetryCreate.model_validate(raw))
        except ValidationError as e:
            first = e.errors()[0]
            raise ApiError(
                422, f"row {line_no}: {first['loc'][0]} — {first['msg']}"
            ) from e
        if len(items) > MAX_BATCH_ROWS:
            raise ApiError(422, f"batch exceeds {MAX_BATCH_ROWS} rows")
    if not items:
        raise ApiError(422, "CSV contains no data rows")
    return items
