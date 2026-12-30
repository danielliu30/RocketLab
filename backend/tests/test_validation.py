"""422s on malformed input; page_size clamp."""

import pytest

from tests.conftest import ENTRY


@pytest.mark.parametrize(
    "patch",
    [
        {"timestamp": "not-a-date"},
        {"timestamp": "2026-12-28T12:00:00"},  # naive, no timezone
        {"timestamp": 1766900000},  # Unix epoch int — not ISO 8601
        {"timestamp": "1766900001"},  # epoch as numeric string
        {"timestamp": "20261228"},  # compact date: parses naive → no timezone
        {"altitude": 0},
        {"altitude": -5},
        {"velocity": 0},
        {"velocity": -1},
        {"status": "flying"},
        {"satelliteId": ""},
    ],
)
async def test_invalid_body_422(client, patch):
    resp = await client.post("/telemetry", json={**ENTRY, **patch})
    assert resp.status_code == 422, resp.text
    # Nothing persisted.
    assert (await client.get("/telemetry")).json()["total"] == 0


async def test_missing_field_422(client):
    body = {k: v for k, v in ENTRY.items() if k != "velocity"}
    assert (await client.post("/telemetry", json=body)).status_code == 422


async def test_422_detail_is_a_string(client):
    """Clients surface `detail` directly — it must not be the raw error array."""
    resp = await client.post("/telemetry", json={**ENTRY, "altitude": -1})
    assert resp.status_code == 422
    detail = resp.json()["detail"]
    assert isinstance(detail, str)
    assert "altitude" in detail


async def test_page_size_clamped(client):
    resp = await client.get("/telemetry", params={"page_size": 100000})
    assert resp.status_code == 200
    assert resp.json()["page_size"] <= 100


async def test_page_must_be_positive(client):
    resp = await client.get("/telemetry", params={"page": 0})
    assert resp.status_code == 422


async def test_invalid_status_filter_422(client):
    resp = await client.get("/telemetry", params={"status": "bogus"})
    assert resp.status_code == 422


@pytest.mark.parametrize(
    "patch",
    [
        {"altitude": "1e999"},  # inf — must not pass gt=0
        {"velocity": "1e999"},
        {"altitude": "nan"},
        {"altitude": "inf"},
        {"altitude": 1e15},  # over bound
        {"satelliteId": "SAT\x00EVIL"},
        {"satelliteId": "SAT\nEVIL"},
        {"satelliteId": "SAT\x7fEVIL"},
    ],
)
async def test_strict_input_validation(client, patch):
    resp = await client.post("/telemetry", json={**ENTRY, **patch})
    assert resp.status_code == 422, resp.text
    assert (await client.get("/telemetry")).json()["total"] == 0
