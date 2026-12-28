import { ZOOM_LEVELS } from '@live-sid/core';
import { THEMES, windowColors } from '@live-sid/design-system/theming';
import { describe, expect, it } from 'vitest';
import { barHeightAt, TOP_BAR_HEIGHT_PX, windowColorsFor } from '../src/theme.js';

/**
 * Main paints the first frame from its own reading of the theme JSON; the renderer's `setChrome`
 * sends the design system's `windowColors` later. This spec lives outside `src` because the design
 * system's theming entry needs the DOM types that main's build deliberately lacks.
 */
describe('window chrome: main and the renderer', () => {
  it('resolve the same colors for every theme the design system ships', () => {
    for (const theme of THEMES) expect(windowColorsFor(theme.id)).toEqual(windowColors(theme));
  });

  it('resolve the same overlay height at every zoom level', () => {
    for (const zoom of ZOOM_LEVELS) {
      expect(barHeightAt(zoom)).toBe(Math.round((TOP_BAR_HEIGHT_PX * zoom) / 100));
    }
  });
});
