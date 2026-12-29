import { nextSort } from './sort';

describe('nextSort', () => {
  it('starts desc on a new column', () => {
    expect(nextSort('timestamp', 'desc', 'altitude')).toEqual({ key: 'altitude', dir: 'desc' });
  });

  it('toggles direction on the same column', () => {
    expect(nextSort('timestamp', 'desc', 'timestamp')).toEqual({ key: 'timestamp', dir: 'asc' });
    expect(nextSort('timestamp', 'asc', 'timestamp')).toEqual({ key: 'timestamp', dir: 'desc' });
  });
});
