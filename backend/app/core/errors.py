"""Typed API errors -> consistent {"detail": ...} responses."""

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class ApiError(Exception):
    def __init__(self, status_code: int, detail: str) -> None:
        self.status_code = status_code
        self.detail = detail
        super().__init__(detail)


async def api_error_handler(_: Request, exc: ApiError) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


async def unhandled_error_handler(_: Request, exc: Exception) -> JSONResponse:
    """Catch-all so unexpected failures keep the {"detail": str} contract."""
    return JSONResponse(status_code=500, content={"detail": "internal server error"})


async def validation_error_handler(
    _: Request, exc: RequestValidationError
) -> JSONResponse:
    """FastAPI's default 422 returns detail as an array; our contract is a
    single string so clients can surface it directly."""
    first = exc.errors()[0] if exc.errors() else {}
    loc = ".".join(str(p) for p in first.get("loc", ()) if p != "body")
    msg = first.get("msg", "invalid request")
    detail = f"{loc}: {msg}" if loc else msg
    return JSONResponse(status_code=422, content={"detail": detail})


def retryable_response(status: int, detail: str, retry_after_s: float) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content={"detail": detail},
        headers={"Retry-After": str(max(1, int(retry_after_s)))},
    )
