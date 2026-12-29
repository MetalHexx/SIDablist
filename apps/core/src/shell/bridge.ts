import type { ActionId, Platform } from '../keys/index.js';

/**
 * What the Electron shell exposes to the page as `window.liveSid`. It names no Electron type, so
 * the UI and core stay free of the shell.
 */
export interface ShellBridge {
  readonly platform: Platform;
  /** A packaged app, or one run as packaged: development switches are off. */
  readonly production: boolean;
  /** `native` keeps the OS title bar; `custom` draws the top bar under a window-controls overlay. */
  readonly frame: 'custom' | 'native';
  /** Colors the window behind and beside the page, and sizes the overlay to the top bar. */
  setChrome(chrome: {
    readonly background: string;
    readonly overlay: string;
    readonly symbol: string;
    readonly barHeight: number;
  }): void;
  /** Clamped to 0.8-2.0 by the shell. */
  setZoomFactor(factor: number): void;
  /** Opens the OS folder picker. Resolves the chosen folder's path, or `null` when cancelled. */
  pickFolder(): Promise<string | null>;
  /** The native menu's actions (macOS). Returns the unsubscribe. */
  onAction(listener: (action: ActionId) => void): () => void;
  /** Main asks before quitting and waits for the answer: pass `core.flush`. The latest listener wins. */
  onFlush(listener: () => Promise<void>): void;
}
