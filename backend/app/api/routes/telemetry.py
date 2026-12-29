"""Telemetry endpoints. Thin: validation in, service call, response out.

response_model is declared everywhere so the generated OpenAPI spec is the
real contract and FastAPI validates what we serialize."""

from fastapi import APIRouter, Depends, Query, Request, Response

from app.api.deps import get_repo, get_service, get_settings
from app.core.errors import ApiError
from app.telemetry.models import Status, Telemetry, TelemetryCreate, TelemetryPage

router = APIRouter()


@router.get("/telemetry", response_model=TelemetryPage)
async def list_telemetry(
    request: Request,
    response: Response,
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
    response.headers["ETag"] = etag
    return result


@router.post("/telemetry", response_model=Telemetry)
async def create_telemetry(
    request: Request,
    response: Response,
    body: TelemetryCreate,
    service=Depends(get_service),
    repo=Depends(get_repo),
):
    key = request.headers.get("idempotency-key")
    if key:
        stored = await repo.get_idempotency(key)
        if stored:
            response.status_code = stored["status_code"]
            response.headers["X-Idempotent-Replay"] = "true"
            return Telemetry.model_validate_json(stored["response_json"])

    entry, created = await service.create(body)
    response.status_code = 201 if created else 200
    if not created:
        response.headers["X-Idempotent-Replay"] = "true"
    if key:
        await repo.put_idempotency(key, response.status_code, entry.model_dump_json())
    return entry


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
