import { describe, expect, it } from 'vitest';
import { stall } from './stall.js';

describe('stall', () => {
  it('holds the thread for at least the time asked', () => {
    const before = performance.now();
    stall(20);
    expect(performance.now() - before).toBeGreaterThanOrEqual(20);
  });
});
