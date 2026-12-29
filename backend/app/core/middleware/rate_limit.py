"""Per-client-IP token bucket -> 429 + Retry-After.

Writes (POST/DELETE) draw from a half-size bucket so a burst of reads can't
starve mutations — and vice versa. /healthz is exempt so probes never trip
the limiter.
"""

import time

from starlette.middleware.base import BaseHTTPMiddleware

from app.core.errors import retryable_response

_WRITE_METHODS = {"POST", "DELETE", "PUT", "PATCH"}


class _Bucket:
    __slots__ = ("tokens", "last")

    def __init__(self, capacity: float) -> None:
        self.tokens = capacity
        self.last = time.monotonic()

    def take(self, capacity: float, rate: float) -> float:
        """Consume one token; returns seconds until available if empty."""
        now = time.monotonic()
        self.tokens = min(capacity, self.tokens + (now - self.last) * rate)
        self.last = now
        if self.tokens >= 1.0:
            self.tokens -= 1.0
            return 0.0
        return (1.0 - self.tokens) / rate


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, rate_per_sec: float, burst: int,
                 trusted_proxies: tuple[str, ...] = ()) -> None:
        super().__init__(app)
        self._rate = rate_per_sec
        self._burst = float(burst)
        self._write_rate = rate_per_sec / 2
        self._write_burst = max(1.0, burst / 2)
        self._trusted = frozenset(trusted_proxies)
        self._readers: dict[str, _Bucket] = {}
        self._writers: dict[str, _Bucket] = {}

    def _client_ip(self, request) -> str:
        peer = request.client.host if request.client else "unknown"
        if "*" in self._trusted or peer in self._trusted:
            xff = request.headers.get("x-forwarded-for")
            if xff:
                return xff.split(",")[0].strip()  # leftmost = original client
        return peer

    async def dispatch(self, request, call_next):
        if request.url.path == "/healthz":
            return await call_next(request)

        ip = self._client_ip(request)
        is_write = request.method in _WRITE_METHODS
        table = self._writers if is_write else self._readers
        burst = self._write_burst if is_write else self._burst
        rate = self._write_rate if is_write else self._rate

        bucket = table.get(ip)
        if bucket is None:
            bucket = table[ip] = _Bucket(burst)
        wait = bucket.take(burst, rate)
        if wait > 0:
            return retryable_response(429, "rate limit exceeded", wait)
        return await call_next(request)
