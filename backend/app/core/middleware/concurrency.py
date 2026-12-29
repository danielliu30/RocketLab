"""Concurrency cap + body-size guard — the explicit back-pressure signal.

At most `max_in_flight` requests run at once; newcomers wait `overload_wait_s`
for a slot, then get 503 + Retry-After instead of queueing unboundedly.
Oversized bodies are refused before they can occupy a slot.
"""

import asyncio

from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.errors import retryable_response


class ConcurrencyMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, max_in_flight: int, overload_wait_s: float,
                 max_body_bytes: int) -> None:
        super().__init__(app)
        self._sem = asyncio.Semaphore(max_in_flight)
        self._wait_s = overload_wait_s
        self._max_body = max_body_bytes

    async def dispatch(self, request, call_next):
        content_length = request.headers.get("content-length")
        if content_length and int(content_length) > self._max_body:
            return JSONResponse(status_code=413, content={"detail": "payload too large"})
        if content_length is None:
            # Chunked body: no declared size — buffer it (starlette replays the
            # cached body downstream) and apply the cap to the real length.
            if len(await request.body()) > self._max_body:
                return JSONResponse(
                    status_code=413, content={"detail": "payload too large"}
                )

        try:
            await asyncio.wait_for(self._sem.acquire(), self._wait_s)
        except asyncio.TimeoutError:
            return retryable_response(503, "server overloaded, retry shortly", 1)
        try:
            return await call_next(request)
        finally:
            self._sem.release()
