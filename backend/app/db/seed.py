"""Idempotent seed data: skipped satellites/timestamps collide against the
natural-key unique constraint, so re-running is a no-op."""

import aiosqlite
import sqlite3

SEED_ROWS = [
    ("seed-001", "SAT-001", "2026-12-27T08:15:00+00:00", 550.2, 7.6, "healthy"),
    ("seed-002", "SAT-001", "2026-12-27T08:20:00+00:00", 549.8, 7.6, "healthy"),
    ("seed-003", "SAT-001", "2026-12-27T08:25:00+00:00", 548.1, 7.5, "degraded"),
    ("seed-004", "SAT-002", "2026-12-27T09:05:00+00:00", 612.4, 7.7, "healthy"),
    ("seed-005", "SAT-002", "2026-12-27T09:10:00+00:00", 611.9, 7.7, "healthy"),
    ("seed-006", "SAT-002", "2026-12-27T09:15:00+00:00", 610.3, 7.6, "critical"),
    ("seed-007", "SAT-003", "2026-12-27T10:30:00+00:00", 400.7, 7.9, "healthy"),
    ("seed-008", "SAT-003", "2026-12-27T10:35:00+00:00", 399.2, 7.9, "degraded"),
    ("seed-009", "SAT-003", "2026-12-27T10:40:00+00:00", 398.8, 7.8, "healthy"),
    ("seed-010", "SAT-001", "2026-12-27T11:00:00+00:00", 547.5, 7.5, "healthy"),
]


async def seed(conn: aiosqlite.Connection) -> int:
    """Insert seed rows inside the caller's transaction. Returns rows added."""
    cur = await conn.executemany(
        "INSERT OR IGNORE INTO telemetry"
        " (id, satellite_id, timestamp, altitude, velocity, status, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
        [
            (row_id, sat, ts, alt, vel, status, ts)
            for row_id, sat, ts, alt, vel, status in SEED_ROWS
        ],
    )
    return cur.rowcount
