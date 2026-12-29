#!/usr/bin/env python3
"""Repeatable load driver for the telemetry API.

Two phases: concurrent GET reads, then concurrent POST writes (each run uses a
fresh satellite id so writes persist and dedup doesn't mask throughput).
Prints req/s, latency percentiles, and the status-code breakdown; exits
non-zero when a --max-p99-ms / --min-rps threshold is violated, so it can gate.

    python scripts/load.py                                  # vs :8000 (rate-limited: expect 429s)
    python scripts/load.py --base-url http://localhost:8001 # vs a limits-relaxed instance

To measure the raw ceiling, run the API without the limiter:
    cd backend && RATE_LIMIT_PER_SEC=100000 RATE_LIMIT_BURST=100000 \
      MAX_IN_FLIGHT=500 ../.venv/bin/uvicorn app.main:app --port 8001
"""

import argparse
import asyncio
import time
from datetime import datetime, timezone

import httpx


async def phase(client, label, total, concurrency, call):
    lat, sem = [], asyncio.Semaphore(concurrency)

    async def one(i):
        async with sem:
            t0 = time.monotonic()
            status = await call(i)
            lat.append((time.monotonic() - t0) * 1000)
            return status

    t0 = time.monotonic()
    codes = await asyncio.gather(*(one(i) for i in range(total)))
    dt = time.monotonic() - t0
    lat.sort()
    pct = lambda p: lat[min(len(lat) - 1, int(len(lat) * p))]
    by_status = {c: codes.count(c) for c in sorted(set(codes))}
    print(
        f"{label}: {total / dt:.0f} req/s | "
        f"p50 {pct(0.5):.0f}ms p95 {pct(0.95):.0f}ms p99 {pct(0.99):.0f}ms | {by_status}"
    )
    return {"rps": total / dt, "p99": pct(0.99), "by_status": by_status}


async def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base-url", default="http://localhost:8000")
    ap.add_argument("--reads", type=int, default=2000)
    ap.add_argument("--writes", type=int, default=100)
    ap.add_argument("--concurrency", type=int, default=25)
    ap.add_argument("--max-p99-ms", type=float, help="fail if p99 exceeds this")
    ap.add_argument("--min-rps", type=float, help="fail if req/s below this")
    args = ap.parse_args()

    run_tag = int(time.time())
    async with httpx.AsyncClient(base_url=args.base_url, timeout=30) as c:
        await c.get("/healthz")

        async def read(_):
            return (await c.get("/telemetry")).status_code

        async def write(i):
            ts = datetime.fromtimestamp(run_tag + i, timezone.utc).isoformat()
            return (await c.post("/telemetry", json={
                "satelliteId": f"SAT-LOAD-{run_tag}", "timestamp": ts,
                "altitude": 500.0, "velocity": 7.5, "status": "healthy",
            })).status_code

        results = [
            ("GET /telemetry", await phase(c, "GET /telemetry", args.reads, args.concurrency, read)),
            ("POST /telemetry", await phase(c, "POST /telemetry", args.writes, args.concurrency, write)),
        ]

    failures = []
    for label, r in results:
        if args.max_p99_ms and r["p99"] > args.max_p99_ms:
            failures.append(f"{label} p99 {r['p99']:.0f}ms > {args.max_p99_ms}ms")
        if args.min_rps and r["rps"] < args.min_rps:
            failures.append(f"{label} {r['rps']:.0f} req/s < {args.min_rps}")
    if failures:
        for f in failures:
            print(f"THRESHOLD FAIL: {f}")
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
