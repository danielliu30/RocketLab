import { api, ApiError, newIdempotencyKey, retryDelayMs, shouldRetry } from './client';

const okPage = { items: [], total: 0, page: 1, page_size: 20 };

function mockFetch(
  ...responses: Array<{ status: number; body?: unknown; headers?: Record<string, string> } | Error>
) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = jest.fn(async (url: any, init?: any) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (next === undefined) throw new Error('unexpected fetch');
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body ?? {}), {
      status: next.status,
      headers: { 'content-type': 'application/json', ...next.headers },
    });
  }) as jest.Mock;
  return calls;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('shouldRetry', () => {
  it('retries network/429/5xx but not 4xx', () => {
    expect(shouldRetry(0)).toBe(true);
    expect(shouldRetry(429)).toBe(true);
    expect(shouldRetry(503)).toBe(true);
    expect(shouldRetry(422)).toBe(false);
    expect(shouldRetry(404)).toBe(false);
  });
});

describe('retryDelayMs', () => {
  it('honors a Retry-After seconds header', () => {
    expect(retryDelayMs(0, '2')).toBe(2000);
  });

  it('backs off exponentially within the cap', () => {
    for (let attempt = 0; attempt < 6; attempt++) {
      const d = retryDelayMs(attempt, null);
      expect(d).toBeGreaterThan(0);
      expect(d).toBeLessThanOrEqual(2000);
    }
  });
});

describe('api', () => {
  it('lists telemetry with query params', async () => {
    const calls = mockFetch({ status: 200, body: okPage });
    const page = await api.listTelemetry({ satelliteId: 'SAT-1', status: 'healthy', page: 2 });
    expect(page.total).toBe(0);
    expect(calls[0].url).toContain('satelliteId=SAT-1');
    expect(calls[0].url).toContain('status=healthy');
    expect(calls[0].url).toContain('page=2');
  });

  it('retries a 429 using Retry-After then succeeds', async () => {
    jest.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: any) => {
      fn();
      return 0;
    }) as any);
    const calls = mockFetch(
      { status: 429, headers: { 'retry-after': '1' } },
      { status: 200, body: okPage },
    );
    const page = await api.listTelemetry();
    expect(page).toEqual(okPage);
    expect(calls).toHaveLength(2);
  });

  it('does not retry a 422 validation error', async () => {
    mockFetch({ status: 422, body: { detail: 'bad timestamp' } });
    await expect(api.listTelemetry()).rejects.toMatchObject({ status: 422 });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('maps unreachable to ApiError status 0 after retries', async () => {
    jest.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: any) => {
      fn();
      return 0;
    }) as any);
    mockFetch(new Error('boom'), new Error('boom'), new Error('boom'), new Error('boom'));
    await expect(api.listTelemetry()).rejects.toMatchObject({ status: 0 });
  });

  it('sends an idempotency key and JSON body on create', async () => {
    const calls = mockFetch({ status: 201, body: { id: 'x' } });
    await api.createTelemetry({
      satelliteId: 'SAT-1',
      timestamp: '2026-12-28T12:00:00Z',
      altitude: 500,
      velocity: 7.5,
      status: 'healthy',
    });
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers['idempotency-key']).toBeTruthy();
    expect(JSON.parse(String(calls[0].init?.body)).satelliteId).toBe('SAT-1');
  });

  it('posts CSV batches as text/csv with an idempotency key', async () => {
    const calls = mockFetch({ status: 200, body: { items: [], created: 2, replayed: 0 } });
    await api.uploadCsv(
      'satelliteId,timestamp,altitude,velocity,status\nSAT-1,t,500,7.5,healthy\n',
    );
    expect(String(calls[0].url)).toContain('/telemetry/batch');
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers['content-type']).toBe('text/csv');
    expect(headers['idempotency-key']).toBeTruthy();
  });

  it('surfaces the server detail message on errors', async () => {
    mockFetch({ status: 404, body: { detail: 'telemetry entry not found' } });
    await expect(api.getTelemetry('nope')).rejects.toThrow('telemetry entry not found');
  });

  it('fetches metrics', async () => {
    const calls = mockFetch({ status: 200, body: { requests_total: 7, telemetry_total: 10 } });
    const m = await api.getMetrics();
    expect(m.requests_total).toBe(7);
    expect(calls[0].url).toContain('/metrics');
  });
});

describe('newIdempotencyKey', () => {
  it('produces unique keys', () => {
    expect(newIdempotencyKey()).not.toBe(newIdempotencyKey());
  });
});
