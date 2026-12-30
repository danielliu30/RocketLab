"""CRUD happy paths, filters, pagination, healthz."""

from tests.conftest import ENTRY


async def test_healthz(client):
    resp = await client.get("/healthz")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


async def test_create_then_get(seeded_client):
    client, entry = seeded_client
    assert entry["id"]
    resp = await client.get(f"/telemetry/{entry['id']}")
    assert resp.status_code == 200
    assert resp.json()["satelliteId"] == ENTRY["satelliteId"]


async def test_get_missing_404(client):
    assert (await client.get("/telemetry/nope")).status_code == 404


async def test_list_and_filters(client):
    for i, (sat, st) in enumerate(
        [("SAT-A", "healthy"), ("SAT-A", "critical"), ("SAT-B", "healthy")]
    ):
        await client.post(
            "/telemetry",
            json={
                **ENTRY,
                "satelliteId": sat,
                "status": st,
                "timestamp": f"2026-12-28T12:0{i}:00Z",
            },
        )

    resp = await client.get("/telemetry")
    assert resp.json()["total"] == 3

    resp = await client.get("/telemetry", params={"satelliteId": "SAT-A"})
    assert resp.json()["total"] == 2

    resp = await client.get("/telemetry", params={"status": "critical"})
    assert resp.json()["total"] == 1
    assert resp.json()["items"][0]["status"] == "critical"

    resp = await client.get(
        "/telemetry", params={"satelliteId": "SAT-A", "status": "healthy"}
    )
    assert resp.json()["total"] == 1

    # The filter is a substring search: a partial id matches both satellites.
    resp = await client.get("/telemetry", params={"satelliteId": "SAT-"})
    assert resp.json()["total"] == 3
    resp = await client.get("/telemetry", params={"satelliteId": "SAT-B"})
    assert resp.json()["total"] == 1
    # LIKE wildcards in user input are escaped, not treated as patterns.
    resp = await client.get("/telemetry", params={"satelliteId": "%"})
    assert resp.json()["total"] == 0


async def test_sort_param_orders_server_side(client):
    for i, alt in enumerate([300.0, 100.0, 200.0]):
        await client.post(
            "/telemetry",
            json={
                **ENTRY,
                "altitude": alt,
                "timestamp": f"2026-12-28T12:0{i}:00Z",
            },
        )

    asc = (await client.get("/telemetry", params={"sort": "altitude"})).json()
    assert [r["altitude"] for r in asc["items"]] == [100.0, 200.0, 300.0]
    desc = (await client.get("/telemetry", params={"sort": "-velocity"})).json()
    assert [r["velocity"] for r in desc["items"]] == [7.5, 7.5, 7.5]
    # Unknown sort values are rejected, not silently ignored or injected.
    bad = await client.get("/telemetry", params={"sort": "id; DROP TABLE"})
    assert bad.status_code == 422


async def test_sort_by_satellite_and_status(client):
    for i, (sat, st) in enumerate(
        [("SAT-B", "healthy"), ("SAT-A", "critical"), ("SAT-C", "degraded")]
    ):
        await client.post(
            "/telemetry",
            json={
                **ENTRY,
                "satelliteId": sat,
                "status": st,
                "timestamp": f"2026-12-28T12:0{i}:00Z",
            },
        )

    asc = (await client.get("/telemetry", params={"sort": "satelliteId"})).json()
    assert [r["satelliteId"] for r in asc["items"]] == ["SAT-A", "SAT-B", "SAT-C"]
    desc = (await client.get("/telemetry", params={"sort": "-satelliteId"})).json()
    assert [r["satelliteId"] for r in desc["items"]] == ["SAT-C", "SAT-B", "SAT-A"]

    # Plain column order: 'critical' < 'degraded' < 'healthy' alphabetically,
    # which happens to surface the worst statuses first.
    by_status = (await client.get("/telemetry", params={"sort": "status"})).json()
    assert [r["status"] for r in by_status["items"]] == [
        "critical",
        "degraded",
        "healthy",
    ]

    # New keys compose with the existing filters.
    filt = (
        await client.get(
            "/telemetry", params={"sort": "satelliteId", "status": "healthy"}
        )
    ).json()
    assert [r["satelliteId"] for r in filt["items"]] == ["SAT-B"]


async def test_pagination(client):
    for i in range(7):
        await client.post(
            "/telemetry",
            json={
                **ENTRY,
                "timestamp": f"2026-12-28T12:{i:02d}:00Z",
            },
        )
    page1 = (await client.get("/telemetry", params={"page": 1, "page_size": 3})).json()
    page2 = (await client.get("/telemetry", params={"page": 2, "page_size": 3})).json()
    page3 = (await client.get("/telemetry", params={"page": 3, "page_size": 3})).json()
    assert page1["total"] == 7 and len(page1["items"]) == 3
    assert len(page2["items"]) == 3
    assert len(page3["items"]) == 1
    # Pages are disjoint.
    ids = {i["id"] for p in (page1, page2, page3) for i in p["items"]}
    assert len(ids) == 7


async def test_list_page_reads_one_snapshot(app, client):
    """Reads run on a dedicated connection: a held write lock can't stall
    them, and the read transaction keeps COUNT + SELECT on one snapshot."""
    await client.post("/telemetry", json=ENTRY)
    repo = app.state.repo
    async with repo.write_lock:
        rows, total = await repo.list_page(None, None, 1, 20)
    assert total == 1 and len(rows) == 1


async def test_delete(seeded_client):
    client, entry = seeded_client
    assert (await client.delete(f"/telemetry/{entry['id']}")).status_code == 204
    assert (await client.get(f"/telemetry/{entry['id']}")).status_code == 404
    # Retried delete reports gone (safe to retry: nothing else deleted).
    assert (await client.delete(f"/telemetry/{entry['id']}")).status_code == 404


async def test_etag_304(client):
    resp = await client.get("/telemetry")
    etag = resp.headers["etag"]
    assert etag
    resp2 = await client.get("/telemetry", headers={"If-None-Match": etag})
    assert resp2.status_code == 304
    # A write bumps the version -> old etag no longer matches.
    await client.post("/telemetry", json=ENTRY)
    resp3 = await client.get("/telemetry", headers={"If-None-Match": etag})
    assert resp3.status_code == 200


CSV_HEADER = "satelliteId,timestamp,altitude,velocity,status\n"
CSV_TYPE = {"content-type": "text/csv"}


def _csv(*rows: tuple) -> str:
    return CSV_HEADER + "\n".join(",".join(str(c) for c in r) for r in rows) + "\n"


async def test_batch_create(client):
    csv_text = _csv(
        ("SAT-B1", "2026-12-28T10:00:00Z", 500.0, 7.5, "healthy"),
        ("SAT-B2", "2026-12-28T10:05:00Z", 480.0, 7.4, "degraded"),
    )
    resp = await client.post("/telemetry/batch", content=csv_text, headers=CSV_TYPE)
    assert resp.status_code == 200
    body = resp.json()
    assert body["created"] == 2 and body["replayed"] == 0
    ids = {row["id"] for row in body["items"]}
    assert len(ids) == 2
    for row_id in ids:
        assert (await client.get(f"/telemetry/{row_id}")).status_code == 200


async def test_batch_dedup_replays(client):
    # One new row + one natural-key dup of an existing row -> replayed, not dup.
    await client.post("/telemetry", json=ENTRY)
    csv_text = _csv(
        (ENTRY["satelliteId"], ENTRY["timestamp"], 500.0, 7.5, "healthy"),
        ("SAT-B3", "2026-12-28T11:05:00Z", 520.0, 7.6, "critical"),
    )
    resp = await client.post("/telemetry/batch", content=csv_text, headers=CSV_TYPE)
    assert resp.status_code == 200
    body = resp.json()
    assert body["created"] == 1 and body["replayed"] == 1
    total = (await client.get("/telemetry?satelliteId=SAT-T1")).json()["total"]
    assert total == 1  # dup didn't create a second row


async def test_batch_conflicting_row_fails_whole_file(client):
    """Same key + different values inside a file conflicts (409) — and the
    check runs inside the transaction, so even the good rows roll back."""
    await client.post("/telemetry", json=ENTRY)
    csv_text = _csv(
        ("SAT-B9", "2026-12-28T15:00:00Z", 500.0, 7.5, "healthy"),
        (ENTRY["satelliteId"], ENTRY["timestamp"], 999.0, 7.5, "healthy"),
    )
    resp = await client.post("/telemetry/batch", content=csv_text, headers=CSV_TYPE)
    assert resp.status_code == 409
    assert "SAT-T1" in resp.json()["detail"]
    assert (await client.get("/telemetry?satelliteId=SAT-B9")).json()["total"] == 0
    item = (await client.get("/telemetry?satelliteId=SAT-T1")).json()["items"][0]
    assert item["altitude"] == 500.0


async def test_batch_in_file_duplicate_different_values_conflicts(client):
    """Two rows in one file claiming the same key with different values is
    ambiguous — reject the file rather than picking a winner."""
    csv_text = _csv(
        ("SAT-BX", "2026-12-28T16:00:00Z", 500.0, 7.5, "healthy"),
        ("SAT-BX", "2026-12-28T16:00:00Z", 600.0, 7.5, "healthy"),
    )
    resp = await client.post("/telemetry/batch", content=csv_text, headers=CSV_TYPE)
    assert resp.status_code == 409
    assert (await client.get("/telemetry?satelliteId=SAT-BX")).json()["total"] == 0


async def test_batch_bad_row_names_line_number(client):
    csv_text = _csv(
        ("SAT-B1", "2026-12-28T12:00:00Z", 500.0, 7.5, "healthy"),
        ("SAT-B2", "2026-12-28T12:05:00Z", -5, 7.5, "healthy"),
    )
    resp = await client.post("/telemetry/batch", content=csv_text, headers=CSV_TYPE)
    assert resp.status_code == 422
    assert "row 3" in resp.json()["detail"]
    assert (await client.get("/telemetry?satelliteId=SAT-B1")).json()["total"] == 0


async def test_batch_missing_header_rejected(client):
    resp = await client.post(
        "/telemetry/batch", content="a,b,c\n1,2,3\n", headers=CSV_TYPE
    )
    assert resp.status_code == 422
    assert "header" in resp.json()["detail"]


async def test_batch_empty_rejected(client):
    resp = await client.post("/telemetry/batch", content=CSV_HEADER, headers=CSV_TYPE)
    assert resp.status_code == 422


async def test_batch_insert_is_atomic(client, app):
    # A mid-batch insert failure must roll the whole file back — direct repo
    # call with a CHECK-violating middle row (routes validate before this).
    import sqlite3

    import pytest

    repo = app.state.repo
    base = {
        "satellite_id": "SAT-ATOMIC",
        "timestamp": "2026-12-30T00:00:00+00:00",
        "altitude": 500.0,
        "velocity": 7.5,
        "status": "healthy",
        "created_at": "2026-12-30T00:00:00+00:00",
    }
    rows = [
        {**base, "id": "atomic-1"},
        {**base, "id": "atomic-2", "satellite_id": "SAT-BROKEN", "altitude": -1.0},
        {**base, "id": "atomic-3", "satellite_id": "SAT-AFTER"},
    ]
    with pytest.raises(sqlite3.IntegrityError):
        await repo.insert_many(rows, [None, None, None])
    # Nothing committed — not even the valid rows around the bad one.
    assert await repo.get_by_natural_key("SAT-ATOMIC", base["timestamp"]) is None
    assert await repo.get_by_natural_key("SAT-AFTER", base["timestamp"]) is None


async def test_batch_wrong_content_type_rejected(client):
    resp = await client.post("/telemetry/batch", json={"items": []})
    assert resp.status_code == 422


async def test_batch_rejects_extra_column(client):
    csv_text = (
        "satelliteId,timestamp,altitude,velocity,status,note\n"
        "SAT-B1,2026-12-28T10:00:00Z,500.0,7.5,healthy,x\n"
    )
    resp = await client.post("/telemetry/batch", content=csv_text, headers=CSV_TYPE)
    assert resp.status_code == 422


async def test_batch_row_with_extra_field_rejected(client):
    csv_text = _csv(("SAT-B1", "2026-12-28T10:00:00Z", 500.0, 7.5, "healthy", "junk"))
    resp = await client.post("/telemetry/batch", content=csv_text, headers=CSV_TYPE)
    assert resp.status_code == 422
    assert "row 2" in resp.json()["detail"]


async def test_batch_trims_whitespace_and_skips_blanks(client):
    csv_text = _csv(
        (" SAT-B1 ", " 2026-12-28T13:00:00Z", " 500.0 ", " 7.5 ", " healthy "),
        ("", "", "", "", ""),
        ("SAT-B4", "2026-12-28T13:05:00Z", 480.0, 7.4, "degraded"),
    )
    resp = await client.post("/telemetry/batch", content=csv_text, headers=CSV_TYPE)
    assert resp.status_code == 200
    assert resp.json()["created"] == 2


async def test_batch_over_max_rows_rejected_early(client):
    rows = "".join(
        f"SAT-B{i},2026-12-28T10:{i % 60:02d}:00Z,500,7.5,healthy\n" for i in range(600)
    )
    resp = await client.post(
        "/telemetry/batch", content=CSV_HEADER + rows, headers=CSV_TYPE
    )
    assert resp.status_code == 422
    assert "500" in resp.json()["detail"]


async def test_satellite_id_max_length_boundary(client):
    ok = {**ENTRY, "satelliteId": "S" * 64}
    assert (await client.post("/telemetry", json=ok)).status_code == 201
    too_long = {**ENTRY, "satelliteId": "S" * 65}
    assert (await client.post("/telemetry", json=too_long)).status_code == 422


async def test_satelliteid_filter_is_substring(client):
    for i, sat in enumerate(("SAT-XA", "SAT-XB", "SAT-YC")):
        await client.post(
            "/telemetry",
            json={**ENTRY, "satelliteId": sat, "timestamp": f"2026-12-28T14:{i}0:00Z"},
        )
    resp = await client.get("/telemetry", params={"satelliteId": "SAT-X"})
    assert resp.json()["total"] == 2
    resp2 = await client.get("/telemetry", params={"satelliteId": "NOPE-"})
    assert resp2.json()["total"] == 0


async def test_sort_desc_with_distinct_values(client):
    for i, alt in enumerate([300.0, 100.0, 200.0]):
        await client.post(
            "/telemetry",
            json={
                **ENTRY,
                "satelliteId": f"SAT-S{i}",
                "altitude": alt,
                "timestamp": f"2026-12-28T15:0{i}:00Z",
            },
        )
    desc = (await client.get("/telemetry", params={"sort": "-altitude"})).json()
    assert [r["altitude"] for r in desc["items"]] == [300.0, 200.0, 100.0]


async def test_offset_timestamp_normalized_to_utc(client):
    entry = {**ENTRY, "timestamp": "2026-12-28T17:00:00+05:00"}
    resp = await client.post("/telemetry", json=entry)
    assert resp.status_code == 201
    assert resp.json()["timestamp"] == "2026-12-28T12:00:00Z"


async def test_page_beyond_range_returns_empty(client):
    resp = await client.get("/telemetry", params={"page": 999})
    assert resp.status_code == 200
    assert resp.json()["items"] == []
    assert resp.json()["total"] == 0
