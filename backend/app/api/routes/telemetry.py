"""Telemetry endpoints. Thin: validation in, service call, response out.

response_model is declared everywhere so the generated OpenAPI spec is the
real contract and FastAPI validates what we serialize."""

from typing import Literal

from fastapi import APIRouter, Body, Depends, Query, Request, Response

from app.api.deps import get_repo, get_service, get_settings
from app.core.errors import ApiError
from app.telemetry.batch import parse_csv
from app.telemetry.models import (
    Status,
    Telemetry,
    TelemetryBatchResult,
    TelemetryCreate,
    TelemetryPage,
)
from app.telemetry.repository import DuplicateConflictError

router = APIRouter()


SortParam = Literal[
    "-timestamp",
    "timestamp",
    "-altitude",
    "altitude",
    "-velocity",
    "velocity",
    "-satelliteId",
    "satelliteId",
    "-status",
    "status",
]


@router.get("/telemetry", response_model=TelemetryPage)
async def list_telemetry(
    request: Request,
    response: Response,
    satelliteId: str | None = None,
    status: Status | None = None,
    sort: SortParam = "-timestamp",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1),
    service=Depends(get_service),
    settings=Depends(get_settings),
):
    page_size = min(page_size, settings.max_page_size)
    query = {
        "satellite_id": satelliteId,
        "status": status,
        "sort": sort,
        "page": page,
        "page_size": page_size,
    }
    etag = service.etag_for(query)
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})
    result = await service.list(**query)
    response.headers["ETag"] = etag
    return result


@router.post(
    "/telemetry",
    response_model=Telemetry,
    responses={
        409: {
            "description": "Idempotency key still in flight, or an entry at the "
            "same satelliteId+timestamp already exists with different values"
        }
    },
)
async def create_telemetry(
    request: Request,
    response: Response,
    body: TelemetryCreate,
    service=Depends(get_service),
    repo=Depends(get_repo),
):
    # Claim the key before doing any work: concurrent requests with the same
    # key can't both check-then-act — the ON CONFLICT insert decides one owner.
    key = request.headers.get("idempotency-key")
    claimed = False
    if key:
        claimed = await repo.claim_idempotency(key)
        if not claimed:
            stored = await repo.get_idempotency(key)
            if stored["status_code"] != 0:
                response.status_code = stored["status_code"]
                response.headers["X-Idempotent-Replay"] = "true"
                return Telemetry.model_validate_json(stored["response_json"])
            raise ApiError(
                409, "a request with this idempotency key is still in flight"
            )

    try:
        try:
            entry, created = await service.create(body)
        except DuplicateConflictError as e:
            # Same key + different values is a conflict — the caller needs to
            # know their new data was NOT stored, unlike a clean replay.
            raise ApiError(409, str(e)) from e
    except BaseException:
        if claimed:
            await repo.release_idempotency(key)
        raise

    response.status_code = 201 if created else 200
    if not created:
        response.headers["X-Idempotent-Replay"] = "true"
    if claimed:
        await repo.put_idempotency(key, response.status_code, entry.model_dump_json())
    return entry


@router.post(
    "/telemetry/batch",
    response_model=TelemetryBatchResult,
    responses={
        409: {
            "description": "A row's satelliteId+timestamp already exists with different values"
        }
    },
)
async def create_telemetry_batch(
    body: str = Body(media_type="text/csv"), service=Depends(get_service)
):
    # CSV-only for now — a single body format keeps one parsing path; other
    # formats can extend via content negotiation later.
    items = parse_csv(body)
    # One transaction for the whole file — dedup, outbox events, and cache
    # invalidation match single POSTs, but a mid-batch failure commits nothing.
    # A same-key-different-values row conflicts (409) and rolls back the file.
    try:
        results = await service.create_many(items)
    except DuplicateConflictError as e:
        raise ApiError(409, str(e)) from e
    created = sum(1 for _, was_created in results if was_created)
    return TelemetryBatchResult(
        items=[entry for entry, _ in results],
        created=created,
        replayed=len(results) - created,
    )


@router.get("/telemetry/{telemetry_id}", response_model=Telemetry)
async def get_telemetry(telemetry_id: str, service=Depends(get_service)):
    entry = await service.get(telemetry_id)
    if entry is None:
        raise ApiError(404, "telemetry entry not found")
    return entry


@router.delete("/telemetry/{telemetry_id}", status_code=204)
async def delete_telemetry(telemetry_id: str, service=Depends(get_service)):
    if not await service.delete(telemetry_id):
        raise ApiError(404, "telemetry entry not found")
    return Response(status_code=204)
