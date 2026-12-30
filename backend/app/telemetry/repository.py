"""SQL access only. Every write runs inside BEGIN IMMEDIATE under an
asyncio write lock, so the telemetry row and its outbox event commit in one
transaction and concurrent writers queue instead of hitting SQLITE_BUSY."""

import asyncio
import sqlite3
from datetime import UTC, datetime, timedelta

import aiosqlite


class DuplicateConflictError(Exception):
    """A row exists at the same natural key (satellite_id, timestamp) but with
    different values — that is a conflict, not an idempotent replay."""

    def __init__(self, satellite_id: str, timestamp: str) -> None:
        self.satellite_id = satellite_id
        self.timestamp = timestamp
        super().__init__(
            f"entry for {satellite_id} at {timestamp} already exists with different values"
        )


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _values_differ(candidate: dict, existing) -> bool:
    """satellite_id + timestamp are equal by construction (that's the ON
    CONFLICT key); the payload fields decide replay vs conflict."""
    return (
        candidate["altitude"] != existing["altitude"]
        or candidate["velocity"] != existing["velocity"]
        or candidate["status"] != existing["status"]
    )


def _escape_like(value: str) -> str:
    """Escape LIKE wildcards so user input can't inject % or _ patterns."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# Whitelist: the query param name maps to a fixed column + direction, never
# interpolated raw. `id` is appended as a stable tiebreak for pagination.
SORT_ORDERS = {
    "timestamp": "timestamp ASC",
    "-timestamp": "timestamp DESC",
    "altitude": "altitude ASC",
    "-altitude": "altitude DESC",
    "velocity": "velocity ASC",
    "-velocity": "velocity DESC",
    "satelliteId": "satellite_id ASC",
    "-satelliteId": "satellite_id DESC",
    "status": "status ASC",
    "-status": "status DESC",
}
DEFAULT_SORT = "-timestamp"


class TelemetryRepository:
    def __init__(
        self, conn: aiosqlite.Connection, read_conn: aiosqlite.Connection | None = None
    ) -> None:
        self._conn = conn
        # Reads go to a dedicated connection when one is provided: in WAL a
        # reader holds its own snapshot and never queues behind the writer's
        # transaction — and a SELECT can't peek at uncommitted write state,
        # which it would if it ran on the writer's connection mid-transaction.
        # With a single connection (in-memory DBs) _read falls back to _conn.
        self._read = read_conn if read_conn is not None else conn
        self.write_lock = asyncio.Lock()
        self.read_lock = asyncio.Lock()

    # ---- telemetry reads -------------------------------------------------

    async def get(self, telemetry_id: str) -> sqlite3.Row | None:
        cur = await self._read.execute(
            "SELECT * FROM telemetry WHERE id = ?", (telemetry_id,)
        )
        return await cur.fetchone()

    async def get_by_natural_key(
        self, satellite_id: str, timestamp: str
    ) -> sqlite3.Row | None:
        cur = await self._read.execute(
            "SELECT * FROM telemetry WHERE satellite_id = ? AND timestamp = ?",
            (satellite_id, timestamp),
        )
        return await cur.fetchone()

    async def list_page(
        self,
        satellite_id: str | None,
        status: str | None,
        page: int,
        page_size: int,
        sort: str = DEFAULT_SORT,
    ) -> tuple[list[sqlite3.Row], int]:
        where, params = [], []
        if satellite_id:
            # Substring search (the UI exposes a free-text box), not exact match.
            where.append("satellite_id LIKE ? ESCAPE '\\'")
            params.append(f"%{_escape_like(satellite_id)}%")
        if status:
            where.append("status = ?")
            params.append(status)
        clause = f"WHERE {' AND '.join(where)}" if where else ""

        # A read transaction keeps the COUNT and the page SELECT on one WAL
        # snapshot — a commit can't slip between them and tear total from
        # items. On a dedicated read connection this never queues behind a
        # writer; sharing one connection (in-memory) falls back to the write
        # lock so the BEGIN can't collide with an open write transaction.
        lock = self.read_lock if self._read is not self._conn else self.write_lock
        async with lock:
            await self._read.execute("BEGIN")
            try:
                cur = await self._read.execute(
                    f"SELECT COUNT(*) AS n FROM telemetry {clause}", params
                )
                total = (await cur.fetchone())["n"]

                order = SORT_ORDERS.get(sort, SORT_ORDERS[DEFAULT_SORT])
                cur = await self._read.execute(
                    f"SELECT * FROM telemetry {clause}"
                    f" ORDER BY {order}, id LIMIT ? OFFSET ?",
                    (*params, page_size, (page - 1) * page_size),
                )
                rows = list(await cur.fetchall())
                await self._read.commit()
                return rows, total
            except BaseException:
                await self._read.rollback()
                raise

    async def stats(self) -> dict:
        """Gauge values for /metrics: table totals + outbox depth by state."""
        cur = await self._read.execute("SELECT COUNT(*) AS n FROM telemetry")
        total = (await cur.fetchone())["n"]
        cur = await self._read.execute(
            "SELECT"
            " SUM(CASE WHEN processed_at IS NOT NULL THEN 1 ELSE 0 END) AS done,"
            " SUM(CASE WHEN processed_at IS NULL AND next_attempt_at < '9999'"
            "     THEN 1 ELSE 0 END) AS pending,"
            " SUM(CASE WHEN processed_at IS NULL AND next_attempt_at >= '9999'"
            "     THEN 1 ELSE 0 END) AS dead"
            " FROM outbox"
        )
        row = await cur.fetchone()
        return {
            "telemetry_total": total,
            "outbox": {
                "pending": row["pending"] or 0,
                "processed": row["done"] or 0,
                "dead_lettered": row["dead"] or 0,
            },
        }

    # ---- telemetry writes (row + outbox event in one transaction) --------

    async def insert(self, row: dict, event: dict | None) -> tuple[bool, object]:
        """Insert a telemetry row. Returns (created, effective row) — on a
        natural-key dup the effective row is the existing one, read inside the
        same transaction so a concurrent delete can't slip between."""
        async with self.write_lock:
            await self._conn.execute("BEGIN IMMEDIATE")
            try:
                cur = await self._conn.execute(
                    # ON CONFLICT tolerates ONLY the natural-key dup — CHECK /
                    # NOT NULL violations must raise, not silently "replay".
                    "INSERT INTO telemetry"
                    " (id, satellite_id, timestamp, altitude, velocity, status, created_at)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?)"
                    " ON CONFLICT(satellite_id, timestamp) DO NOTHING",
                    (
                        row["id"],
                        row["satellite_id"],
                        row["timestamp"],
                        row["altitude"],
                        row["velocity"],
                        row["status"],
                        row["created_at"],
                    ),
                )
                created = cur.rowcount == 1
                if created:
                    if event is not None:
                        await self._insert_event(event)
                    effective: object = row
                else:
                    dup = await self._conn.execute(
                        "SELECT * FROM telemetry WHERE satellite_id = ? AND timestamp = ?",
                        (row["satellite_id"], row["timestamp"]),
                    )
                    effective = await dup.fetchone()
                    # Same key + different values is a conflict, not a replay —
                    # raise inside the transaction so nothing is committed.
                    if _values_differ(row, effective):
                        raise DuplicateConflictError(
                            row["satellite_id"], row["timestamp"]
                        )
                await self._conn.commit()
                return created, effective
            except BaseException:
                await self._conn.rollback()
                raise

    async def insert_many(
        self, rows: list[dict], events: list[dict | None]
    ) -> list[tuple[bool, object]]:
        """Insert many telemetry rows in ONE transaction — the batch is
        all-or-nothing. Per-row (created, effective row) like insert()."""
        async with self.write_lock:
            await self._conn.execute("BEGIN IMMEDIATE")
            try:
                results: list[tuple[bool, object]] = []
                for row, event in zip(rows, events, strict=True):
                    cur = await self._conn.execute(
                        # Same conflict-only semantics as insert() above.
                        "INSERT INTO telemetry"
                        " (id, satellite_id, timestamp, altitude, velocity, status, created_at)"
                        " VALUES (?, ?, ?, ?, ?, ?, ?)"
                        " ON CONFLICT(satellite_id, timestamp) DO NOTHING",
                        (
                            row["id"],
                            row["satellite_id"],
                            row["timestamp"],
                            row["altitude"],
                            row["velocity"],
                            row["status"],
                            row["created_at"],
                        ),
                    )
                    created = cur.rowcount == 1
                    if created:
                        if event is not None:
                            await self._insert_event(event)
                        effective: object = row
                    else:
                        dup = await self._conn.execute(
                            "SELECT * FROM telemetry WHERE satellite_id = ? AND timestamp = ?",
                            (row["satellite_id"], row["timestamp"]),
                        )
                        effective = await dup.fetchone()
                        # Conflict inside the transaction — raising here rolls
                        # back every row already staged from the file.
                        if _values_differ(row, effective):
                            raise DuplicateConflictError(
                                row["satellite_id"], row["timestamp"]
                            )
                    results.append((created, effective))
                await self._conn.commit()
                return results
            except BaseException:
                await self._conn.rollback()
                raise

    async def delete(self, telemetry_id: str, event: dict | None) -> bool:
        async with self.write_lock:
            await self._conn.execute("BEGIN IMMEDIATE")
            try:
                cur = await self._conn.execute(
                    "DELETE FROM telemetry WHERE id = ?", (telemetry_id,)
                )
                deleted = cur.rowcount == 1
                if deleted and event is not None:
                    await self._insert_event(event)
                await self._conn.commit()
                return deleted
            except BaseException:
                await self._conn.rollback()
                raise

    async def _insert_event(self, event: dict) -> None:
        await self._conn.execute(
            "INSERT INTO outbox"
            " (id, event_type, payload_json, created_at, next_attempt_at)"
            " VALUES (?, ?, ?, ?, ?)",
            (
                event["id"],
                event["event_type"],
                event["payload_json"],
                event["created_at"],
                event["next_attempt_at"],
            ),
        )

    # ---- idempotency keys ------------------------------------------------

    async def get_idempotency(self, key: str) -> sqlite3.Row | None:
        cur = await self._read.execute(
            "SELECT * FROM idempotency_keys WHERE key = ?", (key,)
        )
        return await cur.fetchone()

    async def claim_idempotency(self, key: str) -> bool:
        """Insert a placeholder claim. True if this request owns the work;
        False means the key is in flight (status_code=0) or already stored."""
        async with self.write_lock:
            cur = await self._conn.execute(
                "INSERT INTO idempotency_keys"
                " (key, response_json, status_code, created_at)"
                " VALUES (?, '', 0, ?) ON CONFLICT(key) DO NOTHING",
                (key, _now()),
            )
            await self._conn.commit()
            return cur.rowcount == 1

    async def put_idempotency(
        self, key: str, status_code: int, response_json: str
    ) -> None:
        """Complete a claimed key with the response future calls replay."""
        async with self.write_lock:
            await self._conn.execute(
                "UPDATE idempotency_keys SET response_json = ?, status_code = ?"
                " WHERE key = ?",
                (response_json, status_code, key),
            )
            await self._conn.commit()

    async def release_idempotency(self, key: str) -> None:
        """Drop a claim whose handler failed, so a retry can claim it fresh."""
        async with self.write_lock:
            await self._conn.execute(
                "DELETE FROM idempotency_keys WHERE key = ?", (key,)
            )
            await self._conn.commit()

    async def prune_idempotency(self, ttl_s: float) -> None:
        cutoff = (datetime.now(UTC) - timedelta(seconds=ttl_s)).isoformat()
        async with self.write_lock:
            await self._conn.execute(
                "DELETE FROM idempotency_keys WHERE created_at < ?", (cutoff,)
            )
            await self._conn.commit()

    # ---- outbox relay ----------------------------------------------------

    async def fetch_pending(self, limit: int) -> list[sqlite3.Row]:
        cur = await self._read.execute(
            "SELECT * FROM outbox"
            " WHERE processed_at IS NULL AND next_attempt_at <= ?"
            " ORDER BY created_at LIMIT ?",
            (_now(), limit),
        )
        return list(await cur.fetchall())

    async def mark_processed(self, event_id: str) -> None:
        async with self.write_lock:
            await self._conn.execute(
                "UPDATE outbox SET processed_at = ? WHERE id = ?",
                (_now(), event_id),
            )
            await self._conn.commit()

    async def reschedule(
        self, event_id: str, attempts: int, next_attempt_at: str, error: str
    ) -> None:
        async with self.write_lock:
            await self._conn.execute(
                "UPDATE outbox SET attempts = ?, next_attempt_at = ?, last_error = ?"
                " WHERE id = ?",
                (attempts, next_attempt_at, error, event_id),
            )
            await self._conn.commit()

    async def dead_letter(self, event_id: str, attempts: int, error: str) -> None:
        """Stop retrying: push next_attempt_at far out and record the error."""
        async with self.write_lock:
            await self._conn.execute(
                "UPDATE outbox SET attempts = ?, last_error = ?,"
                " next_attempt_at = '9999-01-01T00:00:00+00:00' WHERE id = ?",
                (attempts, error, event_id),
            )
            await self._conn.commit()

    async def prune_processed(self, ttl_s: float) -> int:
        cutoff = (datetime.now(UTC) - timedelta(seconds=ttl_s)).isoformat()
        async with self.write_lock:
            cur = await self._conn.execute(
                "DELETE FROM outbox WHERE processed_at IS NOT NULL AND processed_at < ?",
                (cutoff,),
            )
            await self._conn.commit()
            return cur.rowcount
