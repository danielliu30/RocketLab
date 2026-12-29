"""aiosqlite connections with WAL + busy_timeout.

One writer is all SQLite allows; writes are additionally serialized by the
repository's asyncio.Lock so concurrent tasks queue instead of surfacing
SQLITE_BUSY. The app opens this twice — one writer connection plus one
reader — so WAL readers hold snapshots off the writer's path entirely.
"""

import os
import sqlite3
from pathlib import Path

import aiosqlite

_SCHEMA_PATH = Path(__file__).with_name("schema.sql")


async def open_connection(db_path: str) -> aiosqlite.Connection:
    if db_path != ":memory:":
        os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
    conn = await aiosqlite.connect(db_path)
    conn.row_factory = sqlite3.Row
    await conn.execute("PRAGMA journal_mode=WAL")
    await conn.execute("PRAGMA synchronous=NORMAL")
    await conn.execute("PRAGMA busy_timeout=5000")
    await conn.execute("PRAGMA foreign_keys=ON")
    await conn.executescript(_SCHEMA_PATH.read_text())
    await conn.commit()
    return conn


async def close_connection(conn: aiosqlite.Connection) -> None:
    await conn.close()
