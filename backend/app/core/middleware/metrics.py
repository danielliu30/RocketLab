"""In-process request counters feeding GET /metrics.

Runs outermost so rejections short-circuited by the inner middleware
(429/503/504) are counted too. /healthz is skipped — docker healthchecks
would dominate the numbers.
"""

import time

from starlette.middleware.base import BaseHTTPMiddleware


def _label(path: str) -> str:
    # Check the literal subroute before the :id prefix — /telemetry/batch
    # is its own endpoint, not a telemetry id.
    if path == "/telemetry/batch":
        return path
    return "/telemetry/:id" if path.startswith("/telemetry/") else path


class MetricsRegistry:
    def __init__(self) -> None:
        self.started = time.monotonic()
        self.requests_by_route: dict[str, int] = {}
        self.requests_by_status: dict[str, int] = {}

    def record(self, route: str, status: int) -> None:
        self.requests_by_route[route] = self.requests_by_route.get(route, 0) + 1
        cls = f"{status // 100}xx"
        self.requests_by_status[cls] = self.requests_by_status.get(cls, 0) + 1

    def snapshot(self) -> dict:
        return {
            "uptime_s": round(time.monotonic() - self.started, 1),
            "requests_total": sum(self.requests_by_route.values()),
            "requests_by_route": dict(self.requests_by_route),
            "requests_by_status": dict(self.requests_by_status),
        }


class MetricsMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, registry: MetricsRegistry) -> None:
        super().__init__(app)
        self._registry = registry

    async def dispatch(self, request, call_next):
        try:
            response = await call_next(request)
        except Exception:
            # Inner middleware raised: the request never reached the app's
            # exception handlers, so count it here before it propagates.
            if request.url.path != "/healthz":
                self._registry.record(_label(request.url.path), 500)
            raise
        if request.url.path != "/healthz":
            self._registry.record(_label(request.url.path), response.status_code)
        return response
