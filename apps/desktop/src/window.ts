import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron';
import type { WindowState } from '@live-sid/core';
import { MIN_WINDOW_SIZE, steadyBounds, type Placement, type Rect } from './bounds.js';
import { trafficLightPosition } from './chrome.js';
import type { WindowColors } from './theme.js';

export const APP_NAME = 'Live SID';

export interface MainWindowOptions {
  readonly placement: Placement;
  readonly colors: WindowColors;
  /** The top bar's height at the stored zoom. */
  readonly barHeight: number;
  readonly frame: 'custom' | 'native';
  readonly production: boolean;
  readonly preload: string;
}

/**
 * The window: hidden until its first paint, sandboxed, and drawn under a custom top bar unless a
 * native frame was asked for.
 */
export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const { placement, colors, barHeight, frame, production } = options;
  const config: BrowserWindowConstructorOptions = {
    show: false,
    title: APP_NAME,
    width: placement.width,
    height: placement.height,
    minWidth: MIN_WINDOW_SIZE.width,
    minHeight: MIN_WINDOW_SIZE.height,
    backgroundColor: colors.background,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      preload: options.preload,
      additionalArguments: [`--live-sid-production=${production}`, `--live-sid-frame=${frame}`],
    },
  };
  if (placement.position === null) config.center = true;

  if (frame === 'custom') {
    config.titleBarStyle = 'hidden';
    if (process.platform === 'darwin') {
      config.trafficLightPosition = trafficLightPosition(barHeight);
    } else {
      config.titleBarOverlay = {
        color: colors.overlay,
        symbolColor: colors.symbol,
        height: barHeight,
      };
    }
  }

  const win = new BrowserWindow(config);
  // The page's own <title> must not replace the app name.
  win.on('page-title-updated', (event) => event.preventDefault());
  // The constructor's size is the outer size, and a window with a hidden title bar comes out a few
  // pixels larger than asked at a fractional display scale; the content bounds are set exactly.
  if (placement.position !== null) {
    win.setContentBounds({
      ...placement.position,
      width: placement.width,
      height: placement.height,
    });
  }
  if (placement.maximized) win.maximize();
  return win;
}

export interface WindowTracker {
  /** The window as storage keeps it: the restored content bounds, and whether it is maximized now. */
  read(): WindowState;
  cancel(): void;
}

/**
 * Follows the window's normal (not maximized) content bounds and calls `onSettled` 500 ms after the
 * last move, resize, maximize or unmaximize. `stored` is what was restored: read-backs within
 * `BOUNDS_TOLERANCE` of it are not changes.
 */
export function trackWindowState(
  win: BrowserWindow,
  stored: Rect | null,
  onSettled: () => void,
): WindowTracker {
  let normal = steadyBounds(stored, win.getContentBounds());
  let timer: NodeJS.Timeout | null = null;
  const changed = (): void => {
    if (!win.isMaximized() && !win.isMinimized() && !win.isFullScreen()) {
      normal = steadyBounds(normal, win.getContentBounds());
    }
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!win.isDestroyed()) onSettled();
    }, 500);
  };
  win.on('move', changed);
  win.on('resize', changed);
  win.on('maximize', changed);
  win.on('unmaximize', changed);
  return {
    read: () => ({ ...normal, maximized: win.isMaximized() }),
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
