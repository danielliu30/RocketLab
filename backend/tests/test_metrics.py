"""GET /metrics: request counters + outbox/telemetry gauges."""

from tests.conftest import ENTRY


async def test_metrics_counts_requests_by_route_and_status(client):
    await client.get("/telemetry")
    await client.get("/telemetry/missing-id")  # 404 -> 4xx
    body = (await client.get("/metrics")).json()

    assert body["requests_by_route"]["/telemetry"] >= 1
    assert body["requests_by_route"]["/telemetry/:id"] >= 1
    assert body["requests_by_status"]["2xx"] >= 1
    assert body["requests_by_status"]["4xx"] >= 1
    assert body["requests_total"] == sum(body["requests_by_route"].values())
    assert body["uptime_s"] >= 0


async def test_batch_route_labeled_separately(client):
    csv_text = (
        "satelliteId,timestamp,altitude,velocity,status\n"
        "SAT-MET,2026-12-30T00:00:00Z,500,7.5,healthy\n"
    )
    before = (await client.get("/metrics")).json()["requests_by_route"]
    await client.post(
        "/telemetry/batch", content=csv_text, headers={"Content-Type": "text/csv"}
    )
    after = (await client.get("/metrics")).json()["requests_by_route"]
    assert after["/telemetry/batch"] == before.get("/telemetry/batch", 0) + 1
    # Regression: the :id prefix rule used to swallow /telemetry/batch.
    assert after.get("/telemetry/:id", 0) == before.get("/telemetry/:id", 0)


async def test_metrics_gauges_reflect_state(client, app):
    await client.post("/telemetry", json=ENTRY)
    body = (await client.get("/metrics")).json()

    assert body["telemetry_total"] == 1
    # noop sink drains the relay quickly; pending is transiently 0 or already done
    assert body["outbox"]["pending"] + body["outbox"]["processed"] >= 1
    assert body["outbox"]["dead_lettered"] == 0


async def test_metrics_skips_healthz(client):
    before = (await client.get("/metrics")).json()["requests_total"]
    await client.get("/healthz")
    after = (await client.get("/metrics")).json()["requests_total"]
    # Only the /metrics read itself is counted.
    assert after == before + 1
