import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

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

// Human pacing — the video is the deliverable, so actions breathe like a demo.
const beat = (page: Page, ms = 700) => page.waitForTimeout(ms);

async function type(page: Page, locator: Locator, text: string, delay = 70) {
  await locator.click();
  await locator.pressSequentially(text, { delay });
  await beat(page, 400);
}

async function click(page: Page, locator: Locator, pause = 600) {
  await locator.click();
  await beat(page, pause);
}

// Same snapshot-restore as the gate suite — the demo must leave the DB pristine.
let snapshot: Row[] = [];

test.beforeEach(async ({ page, request }) => {
  snapshot = await allRows(request);
  await page.goto('/');
  await expect(page.getByText('ROCKETLAB')).toBeVisible();
  await beat(page, 1000);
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
  await beat(page, 3500); // let a poll tick visibly update
});

test('UI — FilterBar filters by satellite and status', async ({ page }) => {
  await type(page, page.getByTestId('filter-satellite'), 'SAT-001');
  await expect(page.getByText('SAT-001').first()).toBeVisible();
  await beat(page, 1200);
  await page.getByTestId('filter-satellite').clear();
  await click(page, page.getByTestId('filter-status-critical'));
  await expect(page.getByText('SAT-002').first()).toBeVisible();
  await beat(page, 1200);
  await page.getByTestId('filter-status-critical').click();
  await beat(page, 800);
});

test('UI — TelemetryTable sorts via column headers', async ({ page }) => {
  const firstBefore = await page
    .locator('[data-testid^="delete-"]')
    .first()
    .getAttribute('data-testid');
  await click(page, page.getByTestId('sort-altitude'), 1000);
  await expect(page.getByTestId('sort-altitude')).toContainText('▼');
  await click(page, page.getByTestId('sort-altitude'), 1000);
  await expect(page.getByTestId('sort-altitude')).toContainText('▲');
  const firstAfter = await page
    .locator('[data-testid^="delete-"]')
    .first()
    .getAttribute('data-testid');
  expect(firstAfter).not.toEqual(firstBefore);
  await beat(page, 1000);
});

test('UI — TelemetryForm guards then submits', async ({ page }) => {
  await click(page, page.getByTestId('open-form'), 900);
  // Guard first: empty submit surfaces field errors and sends nothing.
  await click(page, page.getByTestId('submit-entry'), 900);
  await expect(page.getByText('Satellite ID is required')).toBeVisible();
  await expect(page.getByText('Pick a health status')).toBeVisible();
  await beat(page, 1200);
  await type(page, page.getByTestId('field-satelliteId'), 'SAT-DEMO-UI');
  await type(page, page.getByTestId('field-timestamp'), '2026-12-29T11:00:00Z');
  await type(page, page.getByTestId('field-altitude'), '600');
  await type(page, page.getByTestId('field-velocity'), '7.7');
  await click(page, page.getByTestId('form-status-degraded'));
  await click(page, page.getByTestId('submit-entry'), 1000);
  await expect(page.getByText('SAT-DEMO-UI').first()).toBeVisible();
  await beat(page, 1500);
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
  await beat(page, 1000);
  const row = page.getByTestId(`delete-${id}`);
  await expect(row).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await beat(page, 800);
  page.on('dialog', async (d) => {
    await beat(page, 900);
    await d.accept();
  });
  await row.click();
  await expect(row).toHaveCount(0);
  await beat(page, 1200);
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
  await beat(page, 1200);
  await page.locator('text=/PAGE 1 OF/').scrollIntoViewIfNeeded();
  await click(page, page.getByTestId('page-next'), 1200);
  await expect(page.getByText('PAGE 2 OF')).toBeVisible();
  await click(page, page.getByTestId('page-prev'), 1200);
  await expect(page.getByText('PAGE 1 OF')).toBeVisible();
});

test('UI — ErrorBanner shows on unreachable API and dismisses', async ({ page }) => {
  await page.route('**/telemetry**', (route) => route.abort());
  await page.reload();
  const banner = page.getByTestId('error-banner');
  await expect(banner).toBeVisible();
  await beat(page, 2000); // let the failure read
  await banner.getByLabel('Dismiss error').click();
  await expect(banner).toHaveCount(0);
  await beat(page, 800);
});

test('UI — StatusBadge renders per-status colors', async ({ page }) => {
  await expect(page.getByTestId('badge-healthy').first()).toBeVisible();
  await beat(page, 800);
  await click(page, page.getByTestId('filter-status-critical'), 1000);
  await expect(page.getByTestId('badge-critical').first()).toBeVisible();
  await beat(page, 1200);
  await page.getByTestId('filter-status-critical').click();
  await beat(page, 600);
});

test('UI — Spinner shows while loading', async ({ page }) => {
  await page.route('**/telemetry**', async (route) => {
    await new Promise((r) => setTimeout(r, 2500));
    await route.continue();
  });
  await page.reload();
  await expect(page.getByTestId('spinner')).toBeVisible();
  await beat(page, 1500); // hold on the spinner before content lands
  await expect(page.getByText('SATELLITE ID')).toBeVisible();
  await beat(page, 1000);

  // Second trigger: a refetch while the result set is empty. Rows are kept
  // during refetches, so the first filter keeps showing the stale rows — only
  // after the empty page lands does the next fetch have nothing to show.
  await type(page, page.getByTestId('filter-satellite'), 'SAT-DOES-NOT-EXIST');
  await expect(page.getByText('No telemetry entries match the current filters.')).toBeVisible();
  await beat(page, 800);
  await type(page, page.getByTestId('filter-satellite'), 'X');
  await expect(page.getByTestId('spinner')).toBeVisible();
  await beat(page, 1500);
  await expect(page.getByText('No telemetry entries match the current filters.')).toBeVisible();
  await beat(page, 800);
});
