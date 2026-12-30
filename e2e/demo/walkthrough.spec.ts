import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:8000';
const DOCS = `${API}/docs`;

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
const beat = (page: Page, ms = 500) => page.waitForTimeout(ms);

async function type(page: Page, locator: Locator, text: string, delay = 45) {
  await locator.click();
  // The form preserves input across close/reopen — clear before typing.
  await locator.fill('');
  await locator.pressSequentially(text, { delay });
  await beat(page, 250);
}

async function click(page: Page, locator: Locator, pause = 450) {
  await locator.click();
  await beat(page, pause);
}

// Swagger UI opblock ids derive from operationId.
const OP = {
  list: '#operations-default-list_telemetry_telemetry_get',
  create: '#operations-default-create_telemetry_telemetry_post',
  getById: '#operations-default-get_telemetry_telemetry__telemetry_id__get',
  deleteById: '#operations-default-delete_telemetry_telemetry__telemetry_id__delete',
};

async function gotoDocs(page: Page) {
  await page.goto(DOCS);
  await expect(page.locator('.opblock').first()).toBeVisible();
  await beat(page, 500);
}

async function openOperation(page: Page, opId: string): Promise<Locator> {
  const block = page.locator(opId);
  await block.locator('.opblock-summary').click();
  await beat(page, 600);
  await block.locator('button.try-out__btn').click();
  await beat(page, 450);
  return block;
}

async function execute(block: Locator, status: string) {
  const page = block.page();
  await block.locator('button.execute').click();
  const resp = block.locator('.live-responses-table .response-col_status:not(.col_header)').last();
  await expect(resp).toContainText(status, { timeout: 10_000 });
  await resp.scrollIntoViewIfNeeded();
  await beat(page, 1200);
}

// JSON bodies get pasted, like a real Swagger demo.
async function fillBody(block: Locator, body: string) {
  const ta = block.locator('textarea.body-param__text');
  await ta.click();
  await ta.fill(body);
  await beat(block.page(), 600);
}

async function sendWithRetry(
  res: () => Promise<{ status(): number; headers(): Record<string, string> }>,
) {
  for (let i = 0; i < 6; i++) {
    const r = await res();
    if (r.status() !== 429 && r.status() < 500) return;
    const secs = Number(r.headers()['retry-after'] ?? '1');
    await new Promise((resolve) => setTimeout(resolve, Math.max(1, secs) * 1000));
  }
  throw new Error('call still failing after retries');
}

// Fresh-start helper: remove leftover rows from prior runs so each scene shows
// real creates, not dedup replays.
async function clearSat(request: APIRequestContext, satelliteId: string) {
  const res = await request.get(`${API}/telemetry?satelliteId=${satelliteId}&page_size=100`);
  for (const row of (await res.json()).items) {
    await sendWithRetry(() => request.delete(`${API}/telemetry/${row.id}`));
  }
}

// Same snapshot-restore as the gate suite — the demo must leave the DB pristine.
let snapshot: Row[] = [];

test.beforeEach(async ({ page, request }) => {
  snapshot = await allRows(request);
  await page.goto('/');
  // ngrok's free interstitial — normally skipped via the
  // ngrok-skip-browser-warning header in demo.config.ts; this is a backstop.
  await page
    .getByRole('button', { name: 'Visit Site' })
    .click({ timeout: 1500 })
    .catch(() => {});
  await expect(page.getByText('ROCKETLAB')).toBeVisible();
  await beat(page, 800);
});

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

// The spec's required flow only: view + filter the table, add, delete — then
// the same CRUD through the real API in Swagger.
test('Main-functionality walkthrough', async ({ page, request }) => {
  test.setTimeout(5 * 60_000);

  await test.step('Dashboard — telemetry table and live metrics', async () => {
    await expect(page.getByTestId('metrics-panel')).toBeVisible();
    await expect(page.locator('[data-testid^="delete-"]').first()).toBeVisible();
    await beat(page, 3500); // let a 3s poll tick visibly update the counters
  });

  await test.step('Filter by satellite ID and status', async () => {
    await type(page, page.getByTestId('filter-satellite'), 'SAT-001');
    await expect(page.getByText('SAT-001').first()).toBeVisible();
    await beat(page, 900);
    // Clear the text filter first — SAT-001 has no critical rows.
    await page.getByTestId('filter-satellite').clear();
    await beat(page, 600);
    await click(page, page.getByTestId('filter-status-critical'), 800);
    await expect(page.getByTestId('badge-critical').first()).toBeVisible();
    await beat(page, 1200);
    await click(page, page.getByTestId('filter-status-all'), 600);
  });

  await test.step('Add a telemetry entry', async () => {
    await clearSat(request, 'SAT-WALK');
    await click(page, page.getByTestId('open-form'), 700);
    await type(page, page.getByTestId('field-satelliteId'), 'SAT-WALK');
    await type(page, page.getByTestId('field-timestamp'), '2026-12-29T16:00:00Z');
    await type(page, page.getByTestId('field-altitude'), '550');
    await type(page, page.getByTestId('field-velocity'), '7.6');
    await click(page, page.getByTestId('form-status-healthy'), 500);
    await click(page, page.getByTestId('submit-entry'), 800);
    await beat(page, 1200);
  });

  await test.step('Delete the entry — filter to it first, then confirm', async () => {
    // Older timestamps sit past page 1 — filter so the row is on screen.
    await type(page, page.getByTestId('filter-satellite'), 'SAT-WALK');
    const found = await request.get(`${API}/telemetry?satelliteId=SAT-WALK`);
    const { id } = (await found.json()).items[0];
    const row = page.getByTestId(`delete-${id}`);
    await expect(row).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    page.once('dialog', async (d) => {
      await beat(page, 700);
      await d.accept();
    });
    await row.click();
    await expect(row).toHaveCount(0);
    await beat(page, 900);
    await page.getByTestId('filter-satellite').clear();
    await beat(page, 700);
  });

  await test.step('Swagger — GET /telemetry', async () => {
    await gotoDocs(page);
    const block = await openOperation(page, OP.list);
    await execute(block, '200');
    await expect(block).toContainText('items');
  });

  await test.step('Swagger — POST /telemetry creates an entry', async () => {
    await gotoDocs(page);
    await clearSat(request, 'SAT-WALK-API');
    const block = await openOperation(page, OP.create);
    await fillBody(
      block,
      JSON.stringify(
        {
          satelliteId: 'SAT-WALK-API',
          timestamp: '2026-12-29T20:00:00Z',
          altitude: 612.5,
          velocity: 7.81,
          status: 'healthy',
        },
        null,
        2,
      ),
    );
    await execute(block, '201');
  });

  await test.step('Swagger — GET and DELETE /telemetry/{id}', async () => {
    const found = await request.get(`${API}/telemetry?satelliteId=SAT-WALK-API`);
    const { id } = (await found.json()).items[0];

    await gotoDocs(page);
    let block = await openOperation(page, OP.getById);
    await block.locator('input[placeholder="telemetry_id"]').fill(id);
    await execute(block, '200');
    await expect(block).toContainText('SAT-WALK-API');

    await gotoDocs(page);
    block = await openOperation(page, OP.deleteById);
    await block.locator('input[placeholder="telemetry_id"]').fill(id);
    await execute(block, '204');
  });

  await test.step('Back on the dashboard', async () => {
    await page.goto('/');
    await expect(page.getByText('ROCKETLAB')).toBeVisible();
    await beat(page, 2000);
  });
});
