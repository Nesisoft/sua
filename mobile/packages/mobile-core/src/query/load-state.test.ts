import { loadState } from './load-state';

const q = (over: Partial<{ isPending: boolean; isError: boolean; data: unknown }> = {}) => ({
  isPending: false,
  isError: false,
  data: [] as unknown,
  ...over,
});

describe('loadState', () => {
  it('is loading while any input has never resolved', () => {
    expect(loadState(q({ isPending: true, data: undefined }))).toBe('loading');
    expect(loadState(q(), q({ isPending: true, data: undefined }))).toBe('loading');
  });

  it('is ready once every input has data', () => {
    expect(loadState(q(), q({ data: { a: 1 } }))).toBe('ready');
  });

  it('treats an empty list as real data, not as missing', () => {
    // The whole point: [] is a decided answer ("no children"), undefined is not.
    expect(loadState(q({ data: [] }))).toBe('ready');
  });

  it('is ready when a refetch failed but cached data is still on screen', () => {
    expect(loadState(q({ isError: true, data: [{ id: 'w1' }] }))).toBe('ready');
  });

  it('is error when a query failed with nothing cached', () => {
    expect(loadState(q(), q({ isError: true, data: undefined }))).toBe('error');
  });

  it('reports error over loading — a retried failure will not resolve', () => {
    expect(loadState(q({ isPending: true, data: undefined }), q({ isError: true, data: undefined }))).toBe('error');
  });

  it('is ready with no inputs', () => {
    expect(loadState()).toBe('ready');
  });
});
