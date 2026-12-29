import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { api, ApiError } from '../api/client';
import { DashboardScreen } from './DashboardScreen';

jest.mock('../api/client', () => {
  const actual = jest.requireActual('../api/client');
  return {
    ...actual,
    api: {
      listTelemetry: jest.fn(),
      createTelemetry: jest.fn(),
      deleteTelemetry: jest.fn(),
      getMetrics: jest.fn(),
    },
  };
});

const mocked = api as jest.Mocked<typeof api>;
const emptyPage = { items: [], total: 0, page: 1, page_size: 10 };

beforeEach(() => {
  mocked.getMetrics.mockRejectedValue(new ApiError(0, 'no metrics'));
});

it('shows a new error after the previous one was dismissed', async () => {
  mocked.listTelemetry
    .mockRejectedValueOnce(new ApiError(0, 'first failure'))
    .mockRejectedValue(new ApiError(0, 'second failure'));

  render(<DashboardScreen />);
  const banner = await screen.findByTestId('error-banner');
  expect(screen.getByText('first failure')).toBeTruthy();

  fireEvent.press(screen.getByLabelText('Dismiss error'));
  await waitFor(() => expect(screen.queryByTestId('error-banner')).toBeNull());

  // Trigger a refresh that fails with a *different* error — it must resurface.
  mocked.listTelemetry.mockRejectedValueOnce(new ApiError(0, 'second failure'));
  fireEvent.changeText(screen.getByTestId('filter-satellite'), 'SAT-X');

  await screen.findByText('second failure');
});

it('keeps rows visible while a refetch is in flight', async () => {
  const row = {
    id: 't1',
    satelliteId: 'SAT-KEPT',
    timestamp: '2026-01-01T00:00:00Z',
    altitude: 500,
    velocity: 7.5,
    status: 'healthy' as const,
    createdAt: '2026-01-01T00:00:00Z',
  };
  mocked.listTelemetry
    .mockResolvedValueOnce({ items: [row], total: 1, page: 1, page_size: 10 })
    .mockReturnValueOnce(new Promise(() => {})); // refetch never lands
  render(<DashboardScreen />);
  await screen.findByTestId('row-t1');
  fireEvent.press(screen.getByTestId('filter-status-critical'));
  // The table keeps its rows — no spinner swap mid-refetch.
  expect(screen.getByTestId('row-t1')).toBeTruthy();
  expect(screen.queryByTestId('spinner')).toBeNull();
});

it('clamps back to the last page when a delete empties the current one', async () => {
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `t${i}`,
      satelliteId: `SAT-${i}`,
      timestamp: '2026-01-01T00:00:00Z',
      altitude: 500,
      velocity: 7.5,
      status: 'healthy' as const,
      createdAt: '2026-01-01T00:00:00Z',
    }));
  mocked.listTelemetry
    .mockResolvedValueOnce({ items: rows(10), total: 11, page: 1, page_size: 10 })
    .mockResolvedValueOnce({ items: rows(1), total: 11, page: 2, page_size: 10 })
    // Post-delete refresh: page 2 is now out of range → clamp → refetch.
    .mockResolvedValueOnce({ items: [], total: 10, page: 2, page_size: 10 })
    .mockResolvedValueOnce({ items: rows(10), total: 10, page: 1, page_size: 10 });
  mocked.deleteTelemetry.mockResolvedValue(undefined);

  render(<DashboardScreen />);
  await screen.findByText(/PAGE 1 OF 2/);
  fireEvent.press(screen.getByTestId('page-next'));
  await screen.findByText(/PAGE 2 OF 2/);
  fireEvent.press(screen.getByTestId('delete-t0'));
  await screen.findByText(/PAGE 1 OF 1 · 10 RECORDS/);
});
