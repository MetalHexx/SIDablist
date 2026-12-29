import { contextBridge, ipcRenderer, webFrame } from 'electron';
import type { ActionId, Platform, ShellBridge } from '@live-sid/core';

// A sandboxed preload can require `electron` and nothing of ours, and cannot be an ES module: this
// file compiles to CommonJS, and its only `@live-sid/core` import is a type.

const MIN_ZOOM = 0.8;
const MAX_ZOOM = 2.0;
const PORT_NAMES: readonly string[] = ['playback', 'storage'];

function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

const platform: Platform =
  process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';

let flushListener: (() => Promise<void>) | null = null;
const actionListeners = new Set<(action: ActionId) => void>();

ipcRenderer.on('live-sid:flush', () => {
  const answer = (): void => ipcRenderer.send('live-sid:flushed');
  if (flushListener === null) {
    answer();
    return;
  }
  flushListener().then(answer, answer);
});

ipcRenderer.on('live-sid:action', (_event, action: ActionId) => {
  for (const listener of [...actionListeners]) listener(action);
});

// A port cannot cross the context bridge. A window message carrying it is Electron's route.
ipcRenderer.on('live-sid:port', (event, info: { readonly name?: string }) => {
  if (info.name === undefined || !PORT_NAMES.includes(info.name)) return;
  window.postMessage({ liveSidPort: info.name }, '*', [...event.ports]);
});

const bridge: ShellBridge = {
  platform,
  production: argument('live-sid-production') === 'true',
  frame: argument('live-sid-frame') === 'native' ? 'native' : 'custom',
  setChrome(chrome) {
    ipcRenderer.send('live-sid:chrome', {
      background: chrome.background,
      overlay: chrome.overlay,
      symbol: chrome.symbol,
      barHeight: chrome.barHeight,
    });
  },
  setZoomFactor(factor) {
    if (!Number.isFinite(factor)) return;
    webFrame.setZoomFactor(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, factor)));
  },
  pickFolder: () => ipcRenderer.invoke('live-sid:pick-folder') as Promise<string | null>,
  onAction(listener) {
    actionListeners.add(listener);
    return () => {
      actionListeners.delete(listener);
    };
  },
  onFlush(listener) {
    flushListener = listener;
  },
};

contextBridge.exposeInMainWorld('liveSid', bridge);
