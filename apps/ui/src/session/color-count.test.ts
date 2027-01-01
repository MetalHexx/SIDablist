import { describe, expect, it, vi } from 'vitest';
import { COLOR_COUNT } from '@live-sid/core/set';
import { SWATCH_COUNT } from '@live-sid/design-system';

// The kit's barrel does not load in Node.
vi.mock(
  '@live-sid/design-system',
  () => import('../../../design-system/src/styling/tokens/swatches.js'),
);

describe('the places for a color', () => {
  it('are as many in the set as the kit paints', () => {
    expect(COLOR_COUNT).toBe(SWATCH_COUNT);
  });
});
