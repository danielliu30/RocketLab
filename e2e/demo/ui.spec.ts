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

// Same snapshot-restore as the gate suite — the demo must leave the DB pristine.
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
    if (!before.has(key(row))) await request.delete(`${API}/telemetry/${row.id}`);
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

test('UI — MetricsPanel shows live counters', async ({ page }) => {
  const panel = page.getByTestId('metrics-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByText('UPTIME')).toBeVisible();
  await expect(panel.getByText('REQUESTS')).toBeVisible();
  await expect(panel.getByText('OUTBOX PENDING')).toBeVisible();
  await page.waitForTimeout(1500); // let a poll tick visibly update
});

test('UI — FilterBar filters by satellite and status', async ({ page }) => {
  await page.getByTestId('filter-satellite').fill('SAT-001');
  await expect(page.getByText('SAT-001').first()).toBeVisible();
  await page.getByTestId('filter-satellite').clear();
  await page.getByTestId('filter-status-critical').click();
  await expect(page.getByText('SAT-002').first()).toBeVisible();
  await page.getByTestId('filter-status-critical').click();
});

test('UI — TelemetryTable sorts via column headers', async ({ page }) => {
  const firstBefore = await page
    .locator('[data-testid^="delete-"]')
    .first()
    .getAttribute('data-testid');
  await page.getByTestId('sort-altitude').click();
  await expect(page.getByTestId('sort-altitude')).toContainText('▼');
  await page.getByTestId('sort-altitude').click();
  await expect(page.getByTestId('sort-altitude')).toContainText('▲');
  const firstAfter = await page
    .locator('[data-testid^="delete-"]')
    .first()
    .getAttribute('data-testid');
  expect(firstAfter).not.toEqual(firstBefore);
});

test('UI — TelemetryForm guards then submits', async ({ page }) => {
  await page.getByTestId('open-form').click();
  // Guard first: empty submit surfaces field errors and sends nothing.
  await page.getByTestId('submit-entry').click();
  await expect(page.getByText('Satellite ID is required')).toBeVisible();
  await expect(page.getByText('Pick a health status')).toBeVisible();
  await page.getByTestId('field-satelliteId').fill('SAT-DEMO-UI');
  await page.getByTestId('field-timestamp').fill('2026-12-29T11:00:00Z');
  await page.getByTestId('field-altitude').fill('600');
  await page.getByTestId('field-velocity').fill('7.7');
  await page.getByTestId('form-status-degraded').click();
  await page.getByTestId('submit-entry').click();
  await expect(page.getByText('SAT-DEMO-UI').first()).toBeVisible();
});

test('UI — TelemetryTable deletes a row', async ({ page, request }) => {
  const res = await request.post(`${API}/telemetry`, {
    data: {
      satelliteId: 'SAT-DEMO-DEL',
      timestamp: '2026-12-29T12:00:00Z',
      altitude: 500,
      velocity: 7.5,
      status: 'healthy',
    },
  });
  const { id } = await res.json();
  await page.reload();
  await expect(page.getByTestId(`delete-${id}`)).toBeVisible();
  await page.getByTestId(`delete-${id}`).click();
  await expect(page.getByTestId(`delete-${id}`)).toHaveCount(0);
});

test('UI — Pagination steps through pages', async ({ page, request }) => {
  for (let i = 0; i < 11; i++) {
    await request.post(`${API}/telemetry`, {
      data: {
        satelliteId: 'SAT-DEMO-PAGE',
        timestamp: `2026-12-29T${10 + i}:00:00Z`,
        altitude: 500 + i,
        velocity: 7.5,
        status: 'healthy',
      },
    });
  }
  await page.reload();
  await page.getByTestId('page-next').click();
  await expect(page.getByText('PAGE 2 OF')).toBeVisible();
  await page.getByTestId('page-prev').click();
  await expect(page.getByText('PAGE 1 OF')).toBeVisible();
});

test('UI — ErrorBanner shows on unreachable API and dismisses', async ({ page }) => {
  await page.route('**/telemetry**', (route) => route.abort());
  await page.reload();
  const banner = page.getByTestId('error-banner');
  await expect(banner).toBeVisible();
  await banner.getByLabel('Dismiss error').click();
  await expect(banner).toHaveCount(0);
});

test('UI — StatusBadge renders per-status colors', async ({ page }) => {
  await expect(page.getByTestId('badge-healthy').first()).toBeVisible();
  await page.getByTestId('filter-status-critical').click();
  await expect(page.getByTestId('badge-critical').first()).toBeVisible();
  await page.getByTestId('filter-status-critical').click();
});

test('UI — Spinner shows while loading', async ({ page }) => {
  await page.route('**/telemetry**', async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await page.reload();
  await expect(page.getByTestId('spinner')).toBeVisible();
  await expect(page.getByText('SATELLITE ID')).toBeVisible();
});
