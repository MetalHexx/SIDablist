import { describe, expect, it } from 'vitest';
import { barHeightAt, TOP_BAR_HEIGHT_PX, windowColorsFor } from './theme.js';

describe('windowColorsFor', () => {
  it('resolves each theme the design system ships to hex colors', () => {
    for (const id of ['dark', 'light']) {
      const colors = windowColorsFor(id);
      for (const color of Object.values(colors)) expect(color).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('gives the default theme for an id it does not know', () => {
    expect(windowColorsFor('no-such-theme')).toEqual(windowColorsFor('dark'));
  });
});

describe('barHeightAt', () => {
  it('scales the top bar by the zoom percent and rounds', () => {
    expect(barHeightAt(100)).toBe(TOP_BAR_HEIGHT_PX);
    expect(barHeightAt(200)).toBe(TOP_BAR_HEIGHT_PX * 2);
    expect(barHeightAt(125)).toBe(Math.round(TOP_BAR_HEIGHT_PX * 1.25));
  });
});
