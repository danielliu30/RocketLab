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

  await screen.findByTestId('error-banner');
  expect(screen.getByText('second failure')).toBeTruthy();
});
