"""GET /metrics — live counters + gauges as JSON for the dashboard panel."""

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from app.api.deps import get_repo

router = APIRouter()


@router.get("/metrics")
async def metrics(request: Request, repo=Depends(get_repo)):
    return JSONResponse(
        content={**request.app.state.metrics.snapshot(), **(await repo.stats())}
    )
