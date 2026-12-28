export interface Chrome {
  readonly background: string;
  readonly overlay: string;
  readonly symbol: string;
  readonly barHeight: number;
}

export const MIN_BAR_HEIGHT = 24;
export const MAX_BAR_HEIGHT = 96;

const COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** The page sends this over IPC, so nothing in it is trusted: colors are hex, the height a sane number. */
export function parseChrome(raw: unknown): Chrome | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { background, overlay, symbol, barHeight } = raw as Record<string, unknown>;
  for (const color of [background, overlay, symbol]) {
    if (typeof color !== 'string' || !COLOR.test(color)) return null;
  }
  if (
    typeof barHeight !== 'number' ||
    !Number.isFinite(barHeight) ||
    barHeight < MIN_BAR_HEIGHT ||
    barHeight > MAX_BAR_HEIGHT
  ) {
    return null;
  }
  return {
    background: background as string,
    overlay: overlay as string,
    symbol: symbol as string,
    barHeight: Math.round(barHeight),
  };
}

/** Where macOS puts the traffic lights so they sit centered in a bar of this height. */
export function trafficLightPosition(barHeight: number): { x: number; y: number } {
  const LIGHTS_HEIGHT = 14;
  return { x: 12, y: Math.max(0, Math.round((barHeight - LIGHTS_HEIGHT) / 2)) };
}

/** The part of a `BrowserWindow` that `applyChrome` drives. */
export interface ChromeTarget {
  setBackgroundColor(color: string): void;
  setTitleBarOverlay(options: { color: string; symbolColor: string; height: number }): void;
  setWindowButtonPosition(position: { x: number; y: number } | null): void;
}

/**
 * Paints the window to match the page. A native frame has no overlay and `setTitleBarOverlay`
 * throws there, so it gets the background only.
 */
export function applyChrome(
  target: ChromeTarget,
  chrome: Chrome,
  platform: NodeJS.Platform,
  frame: 'custom' | 'native',
): void {
  target.setBackgroundColor(chrome.background);
  if (frame === 'native') return;
  if (platform === 'darwin') {
    target.setWindowButtonPosition(trafficLightPosition(chrome.barHeight));
  } else {
    target.setTitleBarOverlay({
      color: chrome.overlay,
      symbolColor: chrome.symbol,
      height: chrome.barHeight,
    });
  }
}
