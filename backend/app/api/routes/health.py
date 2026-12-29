"""Dependency-free liveness. Kept trivial so probes never touch the DB."""

from fastapi import APIRouter

router = APIRouter()


@router.get("/healthz")
async def healthz():
    return {"status": "ok"}
