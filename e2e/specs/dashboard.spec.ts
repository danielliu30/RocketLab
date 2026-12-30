import { expect, test, type APIRequestContext } from '@playwright/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:8000';

interface Row {
  id: string;
  satelliteId: string;
  timestamp: string;
  altitude: number;
  velocity: number;
  status: string;
}

const key = (r: Row) => `${r.satelliteId}|${r.timestamp}`;

async function allRows(request: APIRequestContext): Promise<Row[]> {
  const res = await request.get(`${API}/telemetry?page_size=100`);
  return (await res.json()).items;
}

// The suite drives the live stack: snapshot the table before each test and
// restore it after — delete rows a test added, re-post rows a test deleted
// (natural-key dedup makes both directions idempotent).
let snapshot: Row[] = [];

test.beforeEach(async ({ page, request }) => {
  snapshot = await allRows(request);
  await page.goto('/');
  await expect(page.getByText('ROCKETLAB')).toBeVisible();
});

// Restore calls must not silently fail: the write rate limiter answers 429
// under burst, and a dropped restore leaks a row that the next run's snapshot
// then preserves as "pre-existing". Retry 429/5xx honoring Retry-After.
async function sendWithRetry(
  res: () => Promise<{ status(): number; headers(): Record<string, string> }>,
) {
  for (let i = 0; i < 6; i++) {
    const r = await res();
    if (r.status() !== 429 && r.status() < 500) return r;
    const secs = Number(r.headers()['retry-after'] ?? '1');
    await new Promise((resolve) => setTimeout(resolve, Math.max(1, secs) * 1000));
  }
  throw new Error('restore call still failing after retries');
}

test.afterEach(async ({ request }) => {
  const now = await allRows(request);
  const before = new Set(snapshot.map(key));
  for (const row of now) {
    if (!before.has(key(row))) {
      await sendWithRetry(() => request.delete(`${API}/telemetry/${row.id}`));
    }
  }
  const remaining = new Set(now.filter((r) => before.has(key(r))).map(key));
  for (const row of snapshot) {
    if (!remaining.has(key(row))) {
      await sendWithRetry(() =>
        request.post(`${API}/telemetry`, {
          data: {
            satelliteId: row.satelliteId,
            timestamp: row.timestamp,
            altitude: row.altitude,
            velocity: row.velocity,
            status: row.status,
          },
        }),
      );
    }
  }
});

test('renders seeded telemetry rows', async ({ page }) => {
  await expect(page.getByText('SATELLITE ID')).toBeVisible();
  await expect(page.getByText('SAT-001').first()).toBeVisible();
  await expect(page.getByText(/RECORDS/)).toBeVisible();
});

test('filters by health status', async ({ page }) => {
  await page.getByTestId('filter-status-critical').click();
  await expect(page.getByText('SAT-002').first()).toBeVisible();
  await expect(page.getByText('SAT-003')).toHaveCount(0);
});

test('adds a telemetry entry via the form', async ({ page }) => {
  await page.getByTestId('open-form').click();
  await page.getByTestId('field-satelliteId').fill('SAT-E2E');
  await page.getByTestId('field-timestamp').fill('2026-12-28T20:00:00Z');
  await page.getByTestId('field-altitude').fill('480.5');
  await page.getByTestId('field-velocity').fill('7.4');
  await page.getByTestId('form-status-healthy').click();
  await page.getByTestId('submit-entry').click();
  await expect(page.getByText('SAT-E2E').first()).toBeVisible();
});

test('deletes a telemetry entry', async ({ page }) => {
  // Filter to SAT-001 first: the table sorts newest-first, so deleting the
  // unfiltered first row could hit a leftover test row — which afterEach
  // would then restore forever (it was in the snapshot).
  await page.getByTestId('filter-satellite').fill('SAT-001');
  const row = page.getByText('SAT-001').first();
  await expect(row).toBeVisible();
  const deleteButtons = page.locator('[data-testid^="delete-"]');
  const first = await deleteButtons.first().getAttribute('data-testid');
  const id = first!.replace('delete-', '');
  page.on('dialog', (d) => d.accept());
  await deleteButtons.first().click();
  await expect(page.getByTestId(`delete-${id}`)).toHaveCount(0);
});

test('sorts by altitude', async ({ page }) => {
  await page.getByTestId('sort-altitude').click();
  await expect(page.getByTestId('sort-altitude')).toContainText('▼');
  await page.getByTestId('sort-altitude').click();
  await expect(page.getByTestId('sort-altitude')).toContainText('▲');
});

test('shows error banner when the API is unreachable', async ({ page }) => {
  await page.route('**/telemetry**', (route) => route.abort());
  await page.reload();
  await expect(page.getByTestId('error-banner')).toBeVisible();
});

test('filters by satellite ID search', async ({ page }) => {
  await page.getByTestId('filter-satellite').fill('SAT-003');
  await expect(page.getByText('SAT-003').first()).toBeVisible();
  await expect(page.getByText('SAT-001')).toHaveCount(0);
});

test('paginates to the next page', async ({ page, request }) => {
  // Push the total past one page (UI page size is 10). Unique timestamps
  // keep the seeding idempotent across reruns via natural-key dedup.
  for (let i = 0; i < 11; i++) {
    // sendWithRetry — the write rate limit answers fast bursts with 429.
    const res = await sendWithRetry(() =>
      request.post('http://localhost:8000/telemetry', {
        data: {
          satelliteId: 'SAT-PAGE',
          timestamp: `2026-12-28T${10 + i}:00:00Z`,
          altitude: 500 + i,
          velocity: 7.5,
          status: 'healthy',
        },
      }),
    );
    expect([200, 201]).toContain(res.status());
  }
  await page.reload();
  await page.getByTestId('page-next').click();
  await expect(page.getByText('PAGE 2 OF')).toBeVisible();
  await page.getByTestId('page-prev').click();
  await expect(page.getByText('PAGE 1 OF')).toBeVisible();
});

test('keeps the form open with its values when the server rejects a submit', async ({ page }) => {
  // Force the POST to fail — the form must not silently discard typed input.
  await page.route('**/telemetry', (route) => {
    if (route.request().method() === 'POST') {
      void route.fulfill({ status: 422, json: { detail: 'rejected by server' } });
    } else {
      void route.continue();
    }
  });
  await page.getByTestId('open-form').click();
  await page.getByTestId('field-satelliteId').fill('SAT-FAIL');
  await page.getByTestId('field-timestamp').fill('2026-12-28T20:00:00Z');
  await page.getByTestId('field-altitude').fill('480.5');
  await page.getByTestId('field-velocity').fill('7.4');
  await page.getByTestId('form-status-healthy').click();
  await page.getByTestId('submit-entry').click();
  await expect(page.getByTestId('submit-error')).toHaveText('rejected by server');
  await expect(page.getByTestId('field-satelliteId')).toHaveValue('SAT-FAIL');
  await expect(page.getByTestId('telemetry-form')).toBeVisible();
});

test('conflicting resubmission shows an error and keeps the form open', async ({ page }) => {
  // Same satellite+timestamp, different values -> 409, not a silent replay.
  const sat = `SAT-CONF-${Date.now() % 1e6}`;
  await page.getByTestId('open-form').click();
  await page.getByTestId('field-satelliteId').fill(sat);
  await page.getByTestId('field-timestamp').fill('2026-12-30T10:00:00Z');
  await page.getByTestId('field-altitude').fill('500');
  await page.getByTestId('field-velocity').fill('7.5');
  await page.getByTestId('form-status-healthy').click();
  await page.getByTestId('submit-entry').click();
  await expect(page.getByTestId('telemetry-form')).toBeHidden();

  await page.getByTestId('open-form').click();
  await page.getByTestId('field-satelliteId').fill(sat);
  await page.getByTestId('field-timestamp').fill('2026-12-30T10:00:00Z');
  await page.getByTestId('field-altitude').fill('999');
  await page.getByTestId('field-velocity').fill('7.5');
  await page.getByTestId('form-status-healthy').click();
  await page.getByTestId('submit-entry').click();
  await expect(page.getByTestId('submit-error')).toContainText(
    'already exists with different values',
  );
  await expect(page.getByTestId('telemetry-form')).toBeVisible();
});

test('debounces filter keystrokes into a single list request', async ({ page }) => {
  let filtered = 0;
  page.on('request', (req) => {
    if (req.url().includes('/telemetry?') && req.url().includes('satelliteId=')) {
      filtered += 1;
    }
  });
  const field = page.getByTestId('filter-satellite');
  for (const ch of 'SAT-003') {
    await field.pressSequentially(ch, { delay: 40 });
  }
  await expect(page.getByText('SAT-003').first()).toBeVisible();
  await expect(page.getByText('SAT-001')).toHaveCount(0);
  expect(filtered).toBe(1);
});

test('cancelled delete keeps the row', async ({ page }) => {
  const deleteButtons = page.locator('[data-testid^="delete-"]');
  const first = await deleteButtons.first().getAttribute('data-testid');
  const id = first!.replace('delete-', '');
  page.on('dialog', (d) => d.dismiss());
  await deleteButtons.first().click();
  await expect(page.getByTestId(`delete-${id}`)).toBeVisible();
});

test('clamps back to the last page when a delete empties the current one', async ({
  page,
  request,
}) => {
  // Seed until the table's last page holds exactly one row (total % 10 == 1),
  // so deleting that row strands an empty page and the clamp must fire.
  const toAdd = 11 - (snapshot.length % 10);
  // Run-unique timestamps — fixed ones would dedup-replay against leftovers.
  const base = Date.now();
  for (let i = 0; i < toAdd; i++) {
    const res = await sendWithRetry(() =>
      request.post(`${API}/telemetry`, {
        data: {
          satelliteId: 'SAT-CLAMP',
          timestamp: new Date(base + i * 60_000).toISOString(),
          altitude: 500 + i,
          velocity: 7.5,
          status: 'healthy',
        },
      }),
    );
    expect([200, 201]).toContain(res.status());
  }
  const lastPage = Math.ceil((snapshot.length + toAdd) / 10);
  await page.reload();
  for (let i = 1; i < lastPage; i++) {
    await page.getByTestId('page-next').click();
  }
  await expect(page.getByText(`PAGE ${lastPage} OF ${lastPage}`)).toBeVisible();
  await expect(page.locator('[data-testid^="delete-"]')).toHaveCount(1);
  page.on('dialog', (d) => d.accept());
  await page.locator('[data-testid^="delete-"]').first().click();
  await expect(page.getByText(`PAGE ${lastPage - 1} OF ${lastPage - 1}`)).toBeVisible();
});

test('uploads a CSV and reports created and failed results', async ({ page }) => {
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('upload-csv').click();
  await (await chooser).setFiles('../samples/telemetry-batch.csv');
  // Leftover sample rows from a crashed run replay instead of creating.
  const present = snapshot.filter((r) => r.satelliteId.startsWith('SAT-BULK')).length;
  await expect(page.getByTestId('upload-note')).toHaveText(
    `${3 - present} CREATED · ${present} REPLAYED`,
  );
  await expect(page.getByText('SAT-BULK-1').first()).toBeVisible();

  const bad = page.waitForEvent('filechooser');
  await page.getByTestId('upload-csv').click();
  await (
    await bad
  ).setFiles({
    name: 'bad.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('satelliteId,timestamp,altitude,velocity,status\nS1,x,1,2,healthy\n'),
  });
  await expect(page.getByTestId('upload-note')).toContainText('UPLOAD FAILED');
});

test('timestamp calendar + NOW enter UTC instants', async ({ page }) => {
  await page.getByTestId('open-form').click();
  // The native calendar lives on a hidden datetime-local input; the
  // calendar-icon button opens its popup.
  await expect(page.getByTestId('ts-cal')).toBeVisible();
  const picker = page.locator('input[type="datetime-local"]');
  await expect(picker).toBeAttached();
  await expect(picker).toBeHidden();
  // The popup itself is browser chrome (unautomatable); fire the same
  // change event it produces and check the field gets the UTC instant.
  await picker.evaluate((el) => {
    // Bypass React's instance-level value setter — it would update the
    // value tracker and React would drop the event as a no-op.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, '2026-06-15T10:30');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.getByTestId('field-timestamp')).toHaveValue('2026-06-15T10:30:00.000Z');
  await page.getByTestId('ts-now').click();
  await expect(page.getByTestId('field-timestamp')).toHaveValue(/T\d{2}:\d{2}:\d{2}\.\d{3}Z/);
});

test('metrics count batch posts under their own route', async ({ request }) => {
  const csv =
    'satelliteId,timestamp,altitude,velocity,status\nSAT-MET,2026-12-30T00:00:00Z,500,7.5,healthy\n';
  const res = await request.post(`${API}/telemetry/batch`, {
    headers: { 'Content-Type': 'text/csv' },
    data: csv,
  });
  expect(res.status()).toBe(200);
  const metrics = await (await request.get(`${API}/metrics`)).json();
  expect(metrics.requests_by_route['/telemetry/batch']).toBeGreaterThanOrEqual(1);
});

test('charts altitude for the visible rows and follows filters', async ({ page }) => {
  const chart = page.getByTestId('telemetry-chart');
  await expect(chart).toBeVisible();
  const rows = page.locator('[data-testid^="row-"]');
  const bars = page.locator('[data-testid^="chart-bar-"]');
  // One bar per satellite+status pair among the visible rows.
  const pairCount = async () =>
    new Set(
      (await rows.allInnerTexts()).map((t) => {
        const cells = t.split('\n');
        return `${cells[0]}|${cells[4]}`;
      }),
    ).size;
  await expect(bars).toHaveCount(await pairCount());
  // Filter to critical only — the chart must shrink to just those bars.
  await page.getByTestId('filter-status-critical').click();
  await expect(page.getByText('SAT-001')).toHaveCount(0);
  await expect(bars).toHaveCount(await pairCount());
});

test('shows live metrics panel', async ({ page }) => {
  const panel = page.getByTestId('metrics-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByText('REQUESTS')).toBeVisible();
  await expect(panel.getByText('OUTBOX PENDING')).toBeVisible();
  // Counter values update live — requests climbs as the panel polls /metrics.
  const requests = panel.getByTestId('metric-requests');
  await expect(requests).not.toHaveText('0');
});
