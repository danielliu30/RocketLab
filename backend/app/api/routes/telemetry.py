"""Telemetry endpoints. Thin: validation in, service call, response out."""

import json

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import JSONResponse

from app.api.deps import get_repo, get_service, get_settings
from app.core.errors import ApiError
from app.telemetry.models import Status, TelemetryCreate

router = APIRouter()


@router.get("/telemetry")
async def list_telemetry(
    request: Request,
    satelliteId: str | None = None,
    status: Status | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1),
    service=Depends(get_service),
    settings=Depends(get_settings),
):
    page_size = min(page_size, settings.max_page_size)
    query = {
        "satellite_id": satelliteId,
        "status": status,
        "page": page,
        "page_size": page_size,
    }
    etag = service.etag_for(query)
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})
    result = await service.list(**query)
    return JSONResponse(
        content=json.loads(result.model_dump_json()),
        headers={"ETag": etag},
    )


@router.post("/telemetry")
async def create_telemetry(
    request: Request,
    body: TelemetryCreate,
    service=Depends(get_service),
    repo=Depends(get_repo),
):
    key = request.headers.get("idempotency-key")
    if key:
        stored = await repo.get_idempotency(key)
        if stored:
            return JSONResponse(
                content=json.loads(stored["response_json"]),
                status_code=stored["status_code"],
                headers={"X-Idempotent-Replay": "true"},
            )

    entry, created = await service.create(body)
    status_code = 201 if created else 200
    payload = json.loads(entry.model_dump_json())
    headers = {"X-Idempotent-Replay": "true"} if not created else {}
    if key:
        await repo.put_idempotency(key, status_code, entry.model_dump_json())
    return JSONResponse(content=payload, status_code=status_code, headers=headers)


@router.get("/telemetry/{telemetry_id}")
async def get_telemetry(telemetry_id: str, service=Depends(get_service)):
    entry = await service.get(telemetry_id)
    if entry is None:
        raise ApiError(404, "telemetry entry not found")
    return JSONResponse(content=json.loads(entry.model_dump_json()))


@router.delete("/telemetry/{telemetry_id}", status_code=204)
async def delete_telemetry(telemetry_id: str, service=Depends(get_service)):
    if not await service.delete(telemetry_id):
        raise ApiError(404, "telemetry entry not found")
    return Response(status_code=204)
