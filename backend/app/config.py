"""Environment-driven settings. Single source for every tunable knob."""

import os
from dataclasses import dataclass, field


def _int(name: str, default: int) -> int:
    return int(os.environ.get(name, default))


def _float(name: str, default: float) -> float:
    return float(os.environ.get(name, default))


@dataclass(frozen=True)
class Settings:
    db_path: str = field(
        default_factory=lambda: os.environ.get(
            "DB_PATH",
            os.path.join(os.path.dirname(__file__), "..", "data", "telemetry.db"),
        )
    )
    seed: bool = field(default_factory=lambda: os.environ.get("SEED", "1") == "1")

    # Back-pressure knobs.
    rate_limit_per_sec: float = field(
        default_factory=lambda: _float("RATE_LIMIT_PER_SEC", 20.0)
    )
    rate_limit_burst: int = field(default_factory=lambda: _int("RATE_LIMIT_BURST", 40))
    max_in_flight: int = field(default_factory=lambda: _int("MAX_IN_FLIGHT", 50))
    overload_wait_s: float = field(
        default_factory=lambda: _float("OVERLOAD_WAIT_S", 0.25)
    )
    request_timeout_s: float = field(
        default_factory=lambda: _float("REQUEST_TIMEOUT_S", 5.0)
    )
    max_body_bytes: int = field(
        default_factory=lambda: _int("MAX_BODY_BYTES", 64 * 1024)
    )

    # Pagination cap.
    max_page_size: int = field(default_factory=lambda: _int("MAX_PAGE_SIZE", 100))

    # Outbox relay.
    webhook_url: str | None = field(
        default_factory=lambda: os.environ.get("WEBHOOK_URL") or None
    )
    relay_poll_s: float = field(default_factory=lambda: _float("RELAY_POLL_S", 0.5))
    relay_batch_size: int = field(default_factory=lambda: _int("RELAY_BATCH_SIZE", 20))
    relay_max_attempts: int = field(
        default_factory=lambda: _int("RELAY_MAX_ATTEMPTS", 8)
    )
    relay_backoff_base_s: float = field(
        default_factory=lambda: _float("RELAY_BACKOFF_BASE_S", 1.0)
    )
    relay_webhook_timeout_s: float = field(
        default_factory=lambda: _float("RELAY_WEBHOOK_TIMEOUT_S", 5.0)
    )
    processed_ttl_s: float = field(
        default_factory=lambda: _float("PROCESSED_TTL_S", 24 * 3600)
    )
    # Prune is a locked DELETE — running it every poll adds write contention;
    # once a minute is plenty for a 24h TTL.
    relay_prune_interval_s: float = field(
        default_factory=lambda: _float("RELAY_PRUNE_INTERVAL_S", 60.0)
    )
    idempotency_ttl_s: float = field(
        default_factory=lambda: _float("IDEMPOTENCY_TTL_S", 24 * 3600)
    )

    # Proxy trust: only use X-Forwarded-For when the immediate peer is trusted.
    # "*" = trust any peer (fine for local compose; dangerous on public ingress).
    trusted_proxies: tuple[str, ...] = field(
        default_factory=lambda: (
            tuple(os.environ.get("TRUSTED_PROXIES", "").split(","))
            if os.environ.get("TRUSTED_PROXIES")
            else ()
        )
    )

    cors_origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            os.environ.get(
                "CORS_ORIGINS", "http://localhost:8081,http://localhost:8088"
            ).split(",")
        )
    )


def get_settings() -> Settings:
    return Settings()
