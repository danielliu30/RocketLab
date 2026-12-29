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

test.afterEach(async ({ request }) => {
  const now = await allRows(request);
  const before = new Set(snapshot.map(key));
  for (const row of now) {
    if (!before.has(key(row))) {
      await request.delete(`${API}/telemetry/${row.id}`);
    }
  }
  const remaining = new Set(now.filter((r) => before.has(key(r))).map(key));
  for (const row of snapshot) {
    if (!remaining.has(key(row))) {
      await request.post(`${API}/telemetry`, {
        data: {
          satelliteId: row.satelliteId,
          timestamp: row.timestamp,
          altitude: row.altitude,
          velocity: row.velocity,
          status: row.status,
        },
      });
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
    const res = await request.post('http://localhost:8000/telemetry', {
      data: {
        satelliteId: 'SAT-PAGE',
        timestamp: `2026-12-28T${10 + i}:00:00Z`,
        altitude: 500 + i,
        velocity: 7.5,
        status: 'healthy',
      },
    });
    expect([200, 201]).toContain(res.status());
  }
  await page.reload();
  await page.getByTestId('page-next').click();
  await expect(page.getByText('PAGE 2 OF')).toBeVisible();
  await page.getByTestId('page-prev').click();
  await expect(page.getByText('PAGE 1 OF')).toBeVisible();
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
