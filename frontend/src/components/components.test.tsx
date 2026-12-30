import { act, fireEvent, render, screen } from '@testing-library/react-native';

import type { Metrics, Telemetry } from '../api/types';
import { FilterBar } from './FilterBar';
import { MetricsPanel } from './MetricsPanel';
import { Spinner } from './Spinner';
import { StatusBadge } from './StatusBadge';
import { TelemetryChart } from './TelemetryChart';
import { TelemetryForm } from './TelemetryForm';
import { TelemetryTable } from './TelemetryTable';

const entry: Telemetry = {
  id: 't1',
  satelliteId: 'SAT-001',
  timestamp: '2026-12-28T12:00:00Z',
  altitude: 550.2,
  velocity: 7.6,
  status: 'degraded',
  createdAt: '2026-12-28T12:00:00Z',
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

describe('MetricsPanel', () => {
  const metrics: Metrics = {
    uptime_s: 42.5,
    requests_total: 7,
    telemetry_total: 10,
    requests_by_route: { '/telemetry': 7 },
    requests_by_status: { '2xx': 6, '4xx': 1 },
    outbox: { pending: 1, processed: 12, dead_lettered: 0 },
  };

  it('renders counters and gauges', () => {
    render(<MetricsPanel metrics={metrics} />);
    expect(screen.getByTestId('metrics-panel')).toBeTruthy();
    expect(screen.getByText('42s')).toBeTruthy();
    expect(screen.getByTestId('metric-requests')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy(); // delivered
  });

  it('renders nothing before the first snapshot', () => {
    render(<MetricsPanel metrics={null} />);
    expect(screen.queryByTestId('metrics-panel')).toBeNull();
  });
});

describe('TelemetryTable', () => {
  const noop = () => {};

  it('renders rows and column headers', () => {
    render(
      <TelemetryTable
        items={[entry]}
        sortKey="timestamp"
        sortDir="desc"
        onSort={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText('SAT-001')).toBeTruthy();
    expect(screen.getByText('SATELLITE ID')).toBeTruthy();
    expect(screen.getByTestId('delete-t1')).toBeTruthy();
    expect(screen.getByText('DEGRADED')).toBeTruthy();
  });

  it('shows an empty state with no rows', () => {
    render(
      <TelemetryTable
        items={[]}
        sortKey="timestamp"
        sortDir="desc"
        onSort={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText(/no telemetry entries/i)).toBeTruthy();
  });

  it('fires onSort and onDelete callbacks', () => {
    const onSort = jest.fn();
    const onDelete = jest.fn();
    const { getByTestId } = render(
      <TelemetryTable
        items={[entry]}
        sortKey="timestamp"
        sortDir="desc"
        onSort={onSort}
        onDelete={onDelete}
      />,
    );
    fireEvent.press(getByTestId('sort-altitude'));
    fireEvent.press(getByTestId('sort-satelliteId'));
    fireEvent.press(getByTestId('sort-status'));
    fireEvent.press(getByTestId('delete-t1'));
    expect(onSort).toHaveBeenCalledWith('altitude');
    expect(onSort).toHaveBeenCalledWith('satelliteId');
    expect(onSort).toHaveBeenCalledWith('status');
    expect(onDelete).toHaveBeenCalledWith('t1');
  });
});

describe('FilterBar', () => {
  it('debounces rapid typing into a single onChange', () => {
    jest.useFakeTimers();
    try {
      const onChange = jest.fn();
      render(<FilterBar satelliteId="" status={null} onChange={onChange} />);
      const field = screen.getByTestId('filter-satellite');
      for (const text of ['S', 'SA', 'SAT']) fireEvent.changeText(field, text);
      expect(onChange).not.toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(300));
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith({ satelliteId: 'SAT', status: null });
    } finally {
      jest.useRealTimers();
    }
  });

  it('flushes drafted text immediately when a status chip is pressed', () => {
    jest.useFakeTimers();
    try {
      const onChange = jest.fn();
      render(<FilterBar satelliteId="" status={null} onChange={onChange} />);
      fireEvent.changeText(screen.getByTestId('filter-satellite'), 'SAT-9');
      fireEvent.press(screen.getByTestId('filter-status-critical'));
      expect(onChange).toHaveBeenCalledWith({ satelliteId: 'SAT-9', status: 'critical' });
      act(() => jest.advanceTimersByTime(1000));
      expect(onChange).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('TelemetryForm', () => {
  it('guards submit: empty form surfaces errors and never calls onSubmit', () => {
    const onSubmit = jest.fn();
    render(<TelemetryForm submitting={false} onSubmit={onSubmit} />);
    fireEvent.press(screen.getByTestId('open-form'));
    fireEvent.press(screen.getByTestId('submit-entry'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Satellite ID is required')).toBeTruthy();
    expect(screen.getByText('Timestamp is required')).toBeTruthy();
    expect(screen.getByText('Pick a health status')).toBeTruthy();
  });

  it('submits a complete entry and resets the form', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    render(<TelemetryForm submitting={false} onSubmit={onSubmit} />);
    fireEvent.press(screen.getByTestId('open-form'));
    fireEvent.changeText(screen.getByTestId('field-satelliteId'), 'SAT-NEW');
    fireEvent.changeText(screen.getByTestId('field-timestamp'), '2026-12-28T12:00:00Z');
    fireEvent.changeText(screen.getByTestId('field-altitude'), '550');
    fireEvent.changeText(screen.getByTestId('field-velocity'), '7.6');
    fireEvent.press(screen.getByTestId('form-status-healthy'));
    fireEvent.press(screen.getByTestId('submit-entry'));
    await screen.findByTestId('open-form'); // form collapsed after success
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        satelliteId: 'SAT-NEW',
        altitude: 550,
        velocity: 7.6,
        status: 'healthy',
      }),
    );
  });

  it('keeps the form open with its values when the submit fails', async () => {
    const onSubmit = jest.fn().mockResolvedValue('conflict: duplicate entry');
    render(<TelemetryForm submitting={false} onSubmit={onSubmit} />);
    fireEvent.press(screen.getByTestId('open-form'));
    fireEvent.changeText(screen.getByTestId('field-satelliteId'), 'SAT-DUP');
    fireEvent.changeText(screen.getByTestId('field-timestamp'), '2026-12-28T12:00:00Z');
    fireEvent.changeText(screen.getByTestId('field-altitude'), '550');
    fireEvent.changeText(screen.getByTestId('field-velocity'), '7.6');
    fireEvent.press(screen.getByTestId('form-status-healthy'));
    fireEvent.press(screen.getByTestId('submit-entry'));
    await screen.findByText('conflict: duplicate entry');
    expect(screen.getByTestId('field-satelliteId').props.value).toBe('SAT-DUP');
    expect(screen.queryByTestId('open-form')).toBeNull();
  });

  it('strips non-numeric input from altitude/velocity fields', () => {
    render(<TelemetryForm submitting={false} onSubmit={jest.fn()} />);
    fireEvent.press(screen.getByTestId('open-form'));
    const alt = screen.getByTestId('field-altitude');
    fireEvent.changeText(alt, '5a-5x.0');
    expect(alt.props.value).toBe('55.0');
  });

  it('converts picked entry units to canonical km/km/s on submit', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    render(<TelemetryForm submitting={false} onSubmit={onSubmit} />);
    fireEvent.press(screen.getByTestId('open-form'));
    fireEvent.changeText(screen.getByTestId('field-satelliteId'), 'SAT-U');
    fireEvent.changeText(screen.getByTestId('field-timestamp'), '2026-12-28T12:00:00Z');
    fireEvent.changeText(screen.getByTestId('field-altitude'), '100');
    fireEvent.changeText(screen.getByTestId('field-velocity'), '100');
    fireEvent.press(screen.getByTestId('form-status-healthy'));
    fireEvent.press(screen.getByTestId('alt-unit-mi'));
    fireEvent.press(screen.getByTestId('vel-unit-mph'));
    fireEvent.press(screen.getByTestId('submit-entry'));
    await screen.findByTestId('open-form');
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        altitude: 160.9344,
        velocity: 0.044704,
      }),
    );
  });

  it('NOW button fills the timestamp with a valid ISO instant', () => {
    render(<TelemetryForm submitting={false} onSubmit={jest.fn()} />);
    fireEvent.press(screen.getByTestId('open-form'));
    fireEvent.press(screen.getByTestId('ts-now'));
    const ts = screen.getByTestId('field-timestamp').props.value as string;
    expect(new Date(ts).toISOString()).toBe(ts);
  });

  it('shows the CSV upload button only when onUpload is provided', () => {
    render(<TelemetryForm submitting={false} onSubmit={jest.fn()} onUpload={jest.fn()} />);
    expect(screen.getByTestId('upload-csv')).toBeTruthy();
    render(<TelemetryForm submitting={false} onSubmit={jest.fn()} />);
    expect(screen.queryByTestId('upload-csv')).toBeNull();
  });

  it.each([
    [{ created: 3, replayed: 1 }, '3 CREATED · 1 REPLAYED'],
    [{ error: 'line 2: bad row' }, 'UPLOAD FAILED — line 2: bad row'],
  ])('upload note shows %j', async (outcome, expected) => {
    let picker: any;
    const realDoc = (globalThis as any).document;
    (globalThis as any).document = {
      createElement: () => (picker = { files: [], click: jest.fn() }),
    };
    try {
      render(
        <TelemetryForm
          submitting={false}
          onSubmit={jest.fn()}
          onUpload={jest.fn().mockResolvedValue(outcome)}
        />,
      );
      fireEvent.press(screen.getByTestId('upload-csv'));
      picker.files = [{ text: () => Promise.resolve('satellite_id,timestamp\nS1,x\n') }];
      await act(() => picker.onchange());
      expect(screen.getByTestId('upload-note').props.children).toBe(expected);
    } finally {
      (globalThis as any).document = realDoc;
    }
  });
});

describe('TelemetryChart', () => {
  const items: Telemetry[] = [
    { ...entry, id: 'a', satelliteId: 'SAT-001', altitude: 400, status: 'healthy' },
    { ...entry, id: 'b', satelliteId: 'SAT-001', altitude: 600, status: 'healthy' },
    { ...entry, id: 'c', satelliteId: 'SAT-001', altitude: 1000, status: 'critical' },
    { ...entry, id: 'd', satelliteId: 'SAT-002', altitude: 700, status: 'degraded' },
  ];

  it('renders one bar per satellite+status, averaged over the subset', () => {
    render(<TelemetryChart items={items} />);
    expect(screen.getByTestId('telemetry-chart')).toBeTruthy();
    // SAT-001 healthy avg = 500; SAT-001 critical avg = 1000 is the scale max.
    expect(screen.getByTestId('chart-bar-SAT-001-healthy').props.style[1].height).toBeCloseTo(36);
    expect(screen.getByTestId('chart-bar-SAT-001-critical').props.style[1].height).toBeCloseTo(72);
    // The two healthy rows collapse into one averaged bar per cluster.
    expect(screen.getAllByText('SAT-001')).toHaveLength(1);
    expect(screen.getByText('500')).toBeTruthy();
    expect(screen.getByText('700')).toBeTruthy();
  });

  it('colors bars by status and labels each cluster once', () => {
    render(<TelemetryChart items={items} />);
    const color = (id: string) => screen.getByTestId(id).props.style[1].backgroundColor;
    expect(color('chart-bar-SAT-001-healthy')).toBe('#3ECF8E');
    expect(color('chart-bar-SAT-001-critical')).toBe('#F31260');
    expect(color('chart-bar-SAT-002-degraded')).toBe('#F5A524');
    expect(screen.getByText('SAT-002')).toBeTruthy();
  });

  it('shows min–max for the hovered bar', () => {
    render(<TelemetryChart items={items} />);
    const bar = screen.getByTestId('chart-bar-SAT-001-healthy');
    fireEvent(bar, 'hoverIn');
    expect(screen.getByTestId('chart-tip-SAT-001-healthy')).toBeTruthy();
    expect(screen.getByText('MIN')).toBeTruthy();
    expect(screen.getByText('MAX')).toBeTruthy();
    expect(screen.getByText('400.0 km')).toBeTruthy();
    expect(screen.getByText('600.0 km')).toBeTruthy();
    fireEvent(bar, 'hoverOut');
    expect(screen.queryByTestId('chart-tip-SAT-001-healthy')).toBeNull();
  });

  it('toggles the same tooltip on press for touch devices', () => {
    render(<TelemetryChart items={items} />);
    const bar = screen.getByTestId('chart-bar-SAT-002-degraded');
    fireEvent.press(bar);
    // Single-entry subset: min and max both read 700.0 km.
    expect(screen.getAllByText('700.0 km')).toHaveLength(2);
    fireEvent.press(bar);
    expect(screen.queryByTestId('chart-tip-SAT-002-degraded')).toBeNull();
  });

  it('legends only present statuses', () => {
    render(<TelemetryChart items={[items[0], items[2]]} />);
    expect(screen.getByText('HEALTHY')).toBeTruthy();
    expect(screen.getByText('CRITICAL')).toBeTruthy();
    expect(screen.queryByText('DEGRADED')).toBeNull();
  });

  it('renders nothing with no rows', () => {
    render(<TelemetryChart items={[]} />);
    expect(screen.queryByTestId('telemetry-chart')).toBeNull();
  });
});
