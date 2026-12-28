import { describe, expect, it } from 'vitest';
import { createNodeTime } from './node-time.js';

describe('createNodeTime', () => {
  it('reads performance.now() and never goes back', () => {
    const time = createNodeTime();
    const first = time.now();
    expect(Math.abs(first - performance.now())).toBeLessThan(50);
    expect(time.now()).toBeGreaterThanOrEqual(first);
  });
});
