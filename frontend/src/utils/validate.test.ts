import { isValid, validateEntry, type FormInput } from './validate';

const good: FormInput = {
  satelliteId: 'SAT-001',
  timestamp: '2026-12-28T12:00:00Z',
  altitude: '550.5',
  velocity: '7.6',
  status: 'healthy',
};

describe('validateEntry', () => {
  it('accepts a complete valid form', () => {
    expect(isValid(validateEntry(good))).toBe(true);
  });

  it('requires satelliteId', () => {
    expect(validateEntry({ ...good, satelliteId: '  ' }).satelliteId).toBeTruthy();
  });

  it('caps satelliteId at 64 chars (mirrors the API)', () => {
    expect(validateEntry({ ...good, satelliteId: 'S'.repeat(65) }).satelliteId).toBeTruthy();
  });

  it('rejects a timestamp without timezone', () => {
    expect(validateEntry({ ...good, timestamp: '2026-12-28T12:00:00' }).timestamp).toBeTruthy();
  });

  it('rejects an unparseable timestamp', () => {
    expect(validateEntry({ ...good, timestamp: 'soon-ish' }).timestamp).toBeTruthy();
  });

  it.each(['0', '-3', 'abc', '', 'Infinity', '1e999'])('rejects altitude %s', (altitude) => {
    expect(validateEntry({ ...good, altitude }).altitude).toBeTruthy();
  });

  it.each(['0', '-1', 'fast', ''])('rejects velocity %s', (velocity) => {
    expect(validateEntry({ ...good, velocity }).velocity).toBeTruthy();
  });

  it('rejects an unknown status', () => {
    expect(validateEntry({ ...good, status: 'exploded' }).status).toBeTruthy();
  });
});
