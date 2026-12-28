import type { WindowState } from '@live-sid/core';

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The one place a minimum window size is stated; nothing else assumes a window size. */
export const MIN_WINDOW_SIZE = { width: 960, height: 600 } as const;
export const DEFAULT_WINDOW_SIZE = { width: 1280, height: 800 } as const;

export interface Placement {
  readonly width: number;
  readonly height: number;
  /** Absent when the window should be centered. */
  readonly position: { readonly x: number; readonly y: number } | null;
  readonly maximized: boolean;
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * Where to open the window. Stored bounds are used only if they intersect a current display; a
 * display that was unplugged since would otherwise leave the window out of reach. Without a usable
 * record the default size is centered. A maximized window stays maximized either way.
 */
export function restoreBounds(stored: WindowState | null, displays: readonly Rect[]): Placement {
  if (stored === null) {
    return { ...DEFAULT_WINDOW_SIZE, position: null, maximized: false };
  }
  if (!displays.some((display) => intersects(stored, display))) {
    return { ...DEFAULT_WINDOW_SIZE, position: null, maximized: stored.maximized };
  }
  return {
    width: Math.max(MIN_WINDOW_SIZE.width, Math.round(stored.width)),
    height: Math.max(MIN_WINDOW_SIZE.height, Math.round(stored.height)),
    position: { x: Math.round(stored.x), y: Math.round(stored.y) },
    maximized: stored.maximized,
  };
}

/** How far a read-back may differ from what was asked for before it counts as a real change. */
export const BOUNDS_TOLERANCE = 2;

/**
 * `previous` when `current` is within the tolerance of it, else `current`. Windows at a fractional
 * display scale read back a pixel or two off what was set, so saving every read-back would grow
 * the window a little on each launch.
 */
export function steadyBounds(previous: Rect | null, current: Rect): Rect {
  if (previous === null) return current;
  const close = (a: number, b: number): boolean => Math.abs(a - b) <= BOUNDS_TOLERANCE;
  return close(previous.x, current.x) &&
    close(previous.y, current.y) &&
    close(previous.width, current.width) &&
    close(previous.height, current.height)
    ? previous
    : current;
}
