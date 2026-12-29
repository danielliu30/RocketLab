"""ReadCache: version tagging, invalidation, and the memory cap."""

from app.telemetry.cache import MAX_PAGES, ReadCache


def test_cache_hit_miss_and_invalidation():
    cache = ReadCache()
    assert cache.get("k") is None
    cache.put("k", "payload")
    assert cache.get("k") == "payload"
    cache.invalidate()
    assert cache.get("k") is None  # stale version dead on arrival


def test_cache_is_bounded():
    cache = ReadCache()
    for i in range(MAX_PAGES + 50):
        cache.put(f"query-{i}", "payload")
    assert len(cache._pages) <= MAX_PAGES


def test_put_on_existing_key_does_not_evict():
    cache = ReadCache()
    for i in range(MAX_PAGES):
        cache.put(f"query-{i}", "payload")
    cache.put("query-0", "updated")  # same key — no overflow, no clear
    assert len(cache._pages) == MAX_PAGES
    assert cache.get("query-0") == "updated"
