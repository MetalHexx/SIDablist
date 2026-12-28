import { describe, expect, it } from 'vitest';
import type { WindowState } from '@live-sid/core';
import {
  DEFAULT_WINDOW_SIZE,
  MIN_WINDOW_SIZE,
  restoreBounds,
  steadyBounds,
  type Rect,
} from './bounds.js';

const primary: Rect = { x: 0, y: 0, width: 1920, height: 1080 };
const second: Rect = { x: 1920, y: 0, width: 1920, height: 1080 };

function stored(overrides: Partial<WindowState> = {}): WindowState {
  return { x: 100, y: 80, width: 1200, height: 750, maximized: false, ...overrides };
}

describe('restoreBounds', () => {
  it('opens the default size, centered, when nothing was stored', () => {
    expect(restoreBounds(null, [primary])).toEqual({
      ...DEFAULT_WINDOW_SIZE,
      position: null,
      maximized: false,
    });
  });

  it('restores bounds that intersect a display', () => {
    expect(restoreBounds(stored(), [primary])).toEqual({
      width: 1200,
      height: 750,
      position: { x: 100, y: 80 },
      maximized: false,
    });
  });

  it('restores bounds on a second display, and bounds that only partly overlap one', () => {
    expect(restoreBounds(stored({ x: 2000 }), [primary, second]).position).toEqual({
      x: 2000,
      y: 80,
    });
    expect(restoreBounds(stored({ x: -600 }), [primary]).position).toEqual({ x: -600, y: 80 });
  });

  it('falls back to the default, centered, when the bounds intersect no display', () => {
    const placement = restoreBounds(stored({ x: 2000 }), [primary]);
    expect(placement).toEqual({ ...DEFAULT_WINDOW_SIZE, position: null, maximized: false });
    expect(restoreBounds(stored({ x: -1300 }), [primary]).position).toBeNull();
  });

  it('keeps a maximized window maximized, also when it has to fall back', () => {
    expect(restoreBounds(stored({ maximized: true }), [primary]).maximized).toBe(true);
    const fallback = restoreBounds(stored({ x: 5000, maximized: true }), [primary]);
    expect(fallback.position).toBeNull();
    expect(fallback.maximized).toBe(true);
  });

  it('never opens smaller than the minimum', () => {
    const placement = restoreBounds(stored({ width: 300, height: 200 }), [primary]);
    expect(placement.width).toBe(MIN_WINDOW_SIZE.width);
    expect(placement.height).toBe(MIN_WINDOW_SIZE.height);
  });
});

describe('steadyBounds', () => {
  const rect: Rect = { x: 100, y: 80, width: 1200, height: 750 };

  it('keeps the previous bounds for a read-back a pixel or two off', () => {
    expect(steadyBounds(rect, { ...rect, width: 1201, height: 752 })).toBe(rect);
  });

  it('takes bounds that really changed', () => {
    const resized = { ...rect, width: 1300 };
    expect(steadyBounds(rect, resized)).toBe(resized);
    expect(steadyBounds(null, resized)).toBe(resized);
  });
});
