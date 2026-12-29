CREATE TABLE IF NOT EXISTS telemetry (
    id TEXT PRIMARY KEY,
    satellite_id TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    altitude REAL NOT NULL CHECK (altitude > 0),
    velocity REAL NOT NULL CHECK (velocity > 0),
    status TEXT NOT NULL CHECK (status IN ('healthy', 'degraded', 'critical')),
    created_at TEXT NOT NULL,
    UNIQUE (satellite_id, timestamp)
);

CREATE INDEX IF NOT EXISTS idx_telemetry_satellite ON telemetry(satellite_id);
CREATE INDEX IF NOT EXISTS idx_telemetry_status ON telemetry(status);
CREATE INDEX IF NOT EXISTS idx_telemetry_ts ON telemetry(timestamp);
-- Sort params get indexes so ORDER BY doesn't full-scan: altitude, velocity.
CREATE INDEX IF NOT EXISTS idx_telemetry_altitude ON telemetry(altitude);
CREATE INDEX IF NOT EXISTS idx_telemetry_velocity ON telemetry(velocity);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    key TEXT PRIMARY KEY,
    response_json TEXT NOT NULL,
    status_code INTEGER NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox (
    id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    next_attempt_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    processed_at TEXT,
    last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_outbox_pending
    ON outbox(next_attempt_at)
    WHERE processed_at IS NULL;
