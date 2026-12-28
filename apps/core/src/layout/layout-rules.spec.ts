import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUT, PANEL_LIMITS } from '../model/defaults.js';
import {
  browserShowing,
  resizePanel,
  setView,
  stepView,
  stripShowing,
  togglePanel,
} from './layout-rules.js';

describe('layout rules', () => {
  it('keeps a Browser flag per view', () => {
    const onArrangement = setView(DEFAULT_LAYOUT, 'arrangement');
    expect(browserShowing(DEFAULT_LAYOUT)).toBe(true);
    expect(browserShowing(onArrangement)).toBe(false);
    const toggled = togglePanel(onArrangement, 'browser');
    expect(browserShowing(toggled)).toBe(true);
    expect(browserShowing(setView(toggled, 'session'))).toBe(true);
    expect(browserShowing(setView(toggled, 'dj'))).toBe(false);
  });

  it('shares one strip between Session and Arrangement, with its own in DJ', () => {
    expect(stripShowing(DEFAULT_LAYOUT)).toBe(false);
    const shown = togglePanel(DEFAULT_LAYOUT, 'strip');
    expect(stripShowing(shown)).toBe(true);
    expect(stripShowing(setView(shown, 'arrangement'))).toBe(true);
    expect(stripShowing(setView(shown, 'dj'))).toBe(false);
    const folded = togglePanel(shown, 'strip');
    expect(stripShowing(folded)).toBe(false);
    expect(stripShowing(setView(folded, 'arrangement'))).toBe(false);
    expect(stripShowing(setView(folded, 'dj'))).toBe(false);
    const djOn = togglePanel(setView(folded, 'dj'), 'strip');
    expect(stripShowing(djOn)).toBe(true);
    expect(stripShowing(setView(djOn, 'session'))).toBe(false);
  });

  it('steps through the views and wraps at both ends', () => {
    expect(stepView(DEFAULT_LAYOUT, 1).view).toBe('arrangement');
    expect(stepView(setView(DEFAULT_LAYOUT, 'dj'), 1).view).toBe('session');
    expect(stepView(DEFAULT_LAYOUT, -1).view).toBe('dj');
  });

  it('clamps a resize to the panel limits and ignores a non-finite size', () => {
    expect(resizePanel(DEFAULT_LAYOUT, 'browser', 9999).sizes.browser).toBe(
      PANEL_LIMITS.browser.max,
    );
    expect(resizePanel(DEFAULT_LAYOUT, 'strip', 1).sizes.strip).toBe(PANEL_LIMITS.strip.min);
    expect(resizePanel(DEFAULT_LAYOUT, 'developer', 300).sizes.developer).toBe(300);
    expect(resizePanel(DEFAULT_LAYOUT, 'browser', Number.NaN)).toBe(DEFAULT_LAYOUT);
  });

  it('returns the same layout when nothing changes', () => {
    expect(setView(DEFAULT_LAYOUT, 'session')).toBe(DEFAULT_LAYOUT);
    expect(resizePanel(DEFAULT_LAYOUT, 'browser', DEFAULT_LAYOUT.sizes.browser)).toBe(
      DEFAULT_LAYOUT,
    );
  });
});

describe('Browse panel', () => {
  it('toggles on its own flag, whatever the view', () => {
    const hidden = togglePanel(DEFAULT_LAYOUT, 'browse');
    expect(hidden.browse).toBe(false);
    expect(hidden.browser).toBe(DEFAULT_LAYOUT.browser);
    expect(togglePanel(setView(hidden, 'dj'), 'browse').browse).toBe(true);
  });

  it('clamps a resize to its limits', () => {
    expect(resizePanel(DEFAULT_LAYOUT, 'browse', 9999).sizes.browse).toBe(PANEL_LIMITS.browse.max);
    expect(resizePanel(DEFAULT_LAYOUT, 'browse', 1).sizes.browse).toBe(PANEL_LIMITS.browse.min);
    expect(resizePanel(DEFAULT_LAYOUT, 'browse', 300).sizes.browse).toBe(300);
    expect(resizePanel(DEFAULT_LAYOUT, 'browse', Number.NaN)).toBe(DEFAULT_LAYOUT);
  });
});
