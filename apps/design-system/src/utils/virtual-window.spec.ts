import { describe, expect, it } from 'vitest';
import { virtualWindow } from './virtual-window.js';

const base = { rowHeight: 24, viewportHeight: 240, overscan: 2, count: 1000 };

describe('virtualWindow', () => {
  it('starts at the first row with overscan only below', () => {
    expect(virtualWindow({ ...base, scrollTop: 0 })).toEqual({
      start: 0,
      end: 12,
      offsetTop: 0,
      totalHeight: 24_000,
    });
  });

  it('widens both edges by the overscan in the middle', () => {
    expect(virtualWindow({ ...base, scrollTop: 2400 })).toEqual({
      start: 98,
      end: 112,
      offsetTop: 98 * 24,
      totalHeight: 24_000,
    });
  });

  it('includes a partly visible row at each edge', () => {
    const window = virtualWindow({ ...base, scrollTop: 2412, overscan: 0 });
    expect([window.start, window.end]).toEqual([100, 111]);
  });

  it('stops at the last row at the end', () => {
    expect(virtualWindow({ ...base, scrollTop: 24_000 - 240 })).toEqual({
      start: 988,
      end: 1000,
      offsetTop: 988 * 24,
      totalHeight: 24_000,
    });
  });

  it('clamps an overscrolled offset into range', () => {
    expect(virtualWindow({ ...base, scrollTop: 1_000_000 })).toEqual(
      virtualWindow({ ...base, scrollTop: 24_000 - 240 }),
    );
    expect(virtualWindow({ ...base, scrollTop: -50 })).toEqual(
      virtualWindow({ ...base, scrollTop: 0 }),
    );
  });

  it('renders every row when the count is shorter than the viewport', () => {
    expect(virtualWindow({ ...base, count: 5, scrollTop: 0 })).toEqual({
      start: 0,
      end: 5,
      offsetTop: 0,
      totalHeight: 120,
    });
    expect(virtualWindow({ ...base, count: 5, scrollTop: 300 }).end).toBe(5);
  });

  it('is empty for no rows', () => {
    expect(virtualWindow({ ...base, count: 0, scrollTop: 0 })).toEqual({
      start: 0,
      end: 0,
      offsetTop: 0,
      totalHeight: 0,
    });
  });
});
