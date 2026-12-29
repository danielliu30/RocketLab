"""Versioned read cache for GET /telemetry.

Every successful mutation bumps `version`; cached pages tagged with an older
version are dead on arrival. Keeps repeat list queries off the DB hot path.
"""

import hashlib
import json


class ReadCache:
    def __init__(self) -> None:
        self._version = 0
        self._pages: dict[str, tuple[int, str]] = {}

    @property
    def version(self) -> int:
        return self._version

    def key_for(self, params: dict) -> str:
        return json.dumps(params, sort_keys=True)

    def get(self, key: str) -> str | None:
        entry = self._pages.get(key)
        if entry is None or entry[0] != self._version:
            return None
        return entry[1]

    def put(self, key: str, payload: str) -> None:
        self._pages[key] = (self._version, payload)

    def invalidate(self) -> None:
        self._version += 1
        self._pages.clear()

    def etag_for(self, key: str) -> str:
        # SHA-1 for a cache validator is fine — this is change detection, not
        # security. Binding the version in means any mutation busts old ETags.
        digest = hashlib.sha1(f"{self._version}:{key}".encode()).hexdigest()[:16]
        return f'"{digest}"'
