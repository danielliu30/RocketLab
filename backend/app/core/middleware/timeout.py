"""Per-request timeout -> 504. Bounds how long a request can hold a
concurrency slot so a slow handler can't stall the semaphore."""

import asyncio

from starlette.middleware.base import BaseHTTPMiddleware

from app.core.errors import retryable_response


class TimeoutMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, timeout_s: float) -> None:
        super().__init__(app)
        self._timeout_s = timeout_s

    async def dispatch(self, request, call_next):
        try:
            return await asyncio.wait_for(call_next(request), self._timeout_s)
        except asyncio.TimeoutError:
            return retryable_response(504, "request timed out", 2)
