import { fireEvent, render, screen } from '@testing-library/react-native';

import type { Telemetry } from '../api/types';
import { Spinner } from './Spinner';
import { StatusBadge } from './StatusBadge';
import { TelemetryTable } from './TelemetryTable';

const entry: Telemetry = {
  id: 't1', satelliteId: 'SAT-001', timestamp: '2026-12-28T12:00:00Z',
  altitude: 550.2, velocity: 7.6, status: 'degraded', createdAt: '2026-12-28T12:00:00Z',
};

describe('StatusBadge', () => {
  it.each(['healthy', 'degraded', 'critical'] as const)('renders %s', (status) => {
    render(<StatusBadge status={status} />);
    expect(screen.getByText(status.toUpperCase())).toBeTruthy();
  });
});

describe('Spinner', () => {
  it('renders the default loading label', () => {
    render(<Spinner />);
    expect(screen.getByTestId('spinner')).toBeTruthy();
    expect(screen.getByText('Loading telemetry…')).toBeTruthy();
  });
});

describe('TelemetryTable', () => {
  const noop = () => {};

  it('renders rows and column headers', () => {
    render(
      <TelemetryTable items={[entry]} sortKey="timestamp" sortDir="desc"
        onSort={noop} onDelete={noop} />,
    );
    expect(screen.getByText('SAT-001')).toBeTruthy();
    expect(screen.getByText('SATELLITE ID')).toBeTruthy();
    expect(screen.getByTestId('delete-t1')).toBeTruthy();
    expect(screen.getByText('DEGRADED')).toBeTruthy();
  });

  it('shows an empty state with no rows', () => {
    render(
      <TelemetryTable items={[]} sortKey="timestamp" sortDir="desc"
        onSort={noop} onDelete={noop} />,
    );
    expect(screen.getByText(/no telemetry entries/i)).toBeTruthy();
  });

  it('fires onSort and onDelete callbacks', () => {
    const onSort = jest.fn();
    const onDelete = jest.fn();
    const { getByTestId } = render(
      <TelemetryTable items={[entry]} sortKey="timestamp" sortDir="desc"
        onSort={onSort} onDelete={onDelete} />,
    );
    fireEvent.press(getByTestId('sort-altitude'));
    fireEvent.press(getByTestId('delete-t1'));
    expect(onSort).toHaveBeenCalledWith('altitude');
    expect(onDelete).toHaveBeenCalledWith('t1');
  });
});
