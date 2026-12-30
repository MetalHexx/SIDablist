import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  dialog,
  ipcMain,
  MessageChannelMain,
  screen,
  type BrowserWindow,
  type IpcMainEvent,
} from 'electron';
import {
  linkFromEmitterPort,
  type ActionId,
  type StorageInbound,
  type StorageOutbound,
} from '@live-sid/core';
import { restoreBounds } from './bounds.js';
import { applyChrome, parseChrome } from './chrome.js';
import { mainError, mainLog } from './log.js';
import { installMenu } from './menu.js';
import { resolveMode, utilityEnv, utilityExecArgv } from './mode.js';
import { startUtility, type Utility } from './processes.js';
import { APP_ENTRY_URL } from './protocol.js';
import {
  guardNavigation,
  refusePermissions,
  registerAppScheme,
  serveAppProtocol,
} from './security.js';
import {
  SMOKE_DEADLINE_MS,
  parsePlaybackSmoke,
  runSmoke,
  type PlaybackSmokeReply,
} from './smoke.js';
import { createStorageClient } from './storage-client.js';
import { barHeightAt, windowColorsFor } from './theme.js';
import { APP_NAME, createMainWindow, trackWindowState } from './window.js';

/**
 * The thin main process. It owns the window, the two utility processes and the hand-off of their
 * channels to the page. It never carries a message between the page and playback or storage:
 * after the hand-off they talk directly.
 */

const LOAD_TIMEOUT_MS = 2000;
const STEP_TIMEOUT_MS = 1000;
/**
 * Longer for storage: told to stop during a removal, one statement of it can hold the database for a
 * second or two, and storage then writes what was waiting on it. A quit ends as soon as it exits.
 */
const STORAGE_STOP_TIMEOUT_MS = 5000;

const mode = resolveMode({
  isPackaged: app.isPackaged,
  env: process.env,
  argv: process.argv,
  hasDebugSwitch: app.commandLine.hasSwitch('remote-debugging-port'),
});
const frame = mode.nativeFrame ? 'native' : 'custom';

app.setName(APP_NAME);
// First, before anything reads the path: the single-instance lock is keyed on it.
if (mode.userData !== null) app.setPath('userData', mode.userData);
registerAppScheme();
if (mode.debugPort !== null) app.commandLine.appendSwitch('remote-debugging-port', mode.debugPort);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void run();
}

/**
 * Set by the bundler (`scripts/bundle.mjs`), and not declared when main runs from `dist/`. In the
 * bundle the process entries and the UI sit beside main instead of behind package names.
 */
declare const LIVE_SID_BUNDLED: boolean | undefined;
const bundled = typeof LIVE_SID_BUNDLED !== 'undefined' && LIVE_SID_BUNDLED;
const bundleDir = dirname(fileURLToPath(import.meta.url));

/** A process entry as a file path: beside main in the bundle, else found by package name. */
function entryOf(specifier: string, bundledFile: string): string {
  return bundled ? join(bundleDir, bundledFile) : fileURLToPath(import.meta.resolve(specifier));
}

/** The built UI's folder, or null (and an error in the log) when there is none to serve. */
function resolveUiRoot(): string | null {
  let dist: string;
  if (bundled) {
    dist = join(bundleDir, 'ui');
  } else {
    let manifest: string;
    try {
      manifest = fileURLToPath(import.meta.resolve('@live-sid/ui/package.json'));
    } catch {
      mainError('the UI is not installed: @live-sid/ui does not resolve');
      return null;
    }
    dist = join(dirname(manifest), 'dist');
  }
  if (!existsSync(join(dist, 'index.html'))) {
    mainError(`the UI is not built: ${join(dist, 'index.html')} is missing`);
    return null;
  }
  return dist;
}

async function run(): Promise<void> {
  let win: BrowserWindow | null = null;
  let rendererLoaded = false;
  let quitting = false;

  const liveWindow = (): BrowserWindow | null => (win !== null && !win.isDestroyed() ? win : null);

  await app.whenReady();
  refusePermissions();
  guardNavigation(mode.devServerUrl);

  const uiRoot = mode.devServerUrl === null ? resolveUiRoot() : null;
  serveAppProtocol(uiRoot);
  const hasUi = mode.devServerUrl !== null || uiRoot !== null;

  installMenu((action: ActionId) => {
    liveWindow()?.webContents.send('live-sid:action', action);
  });

  const userData = app.getPath('userData');
  mkdirSync(userData, { recursive: true });
  const storageEntry = entryOf('@live-sid/storage/process', 'storage.js');
  const playbackEntry = entryOf('@live-sid/playback/process', 'playback.js');
  // Only under the development loop (`pnpm dev`): a rebuilt process is forked again.
  const reloadDir = (entry: string): string | undefined =>
    mode.devServerUrl === null ? undefined : dirname(entry);
  const storage = startUtility({
    name: 'storage',
    entry: storageEntry,
    reloadDir: reloadDir(storageEntry),
    env: utilityEnv(mode, process.env, { LIVE_SID_DB: join(userData, 'live-sid.db') }),
    execArgv: utilityExecArgv(mode, 'storage'),
  });
  const playback = startUtility({
    name: 'playback',
    entry: playbackEntry,
    reloadDir: reloadDir(playbackEntry),
    env: utilityEnv(mode, process.env),
    execArgv: utilityExecArgv(mode, 'playback'),
  });

  /** Gives the page a channel to one utility process. Main keeps neither end. */
  function handOver(utility: Utility): void {
    const target = liveWindow();
    if (target === null || !rendererLoaded) return;
    const port = utility.openChannel('ui');
    if (port !== null)
      target.webContents.postMessage('live-sid:port', { name: utility.name }, [port]);
  }

  /** Opens main's own link to storage: at startup, and again after every storage fork. */
  function connectStorage() {
    const port = storage.openChannel('ui');
    return port === null ? null : linkFromEmitterPort<StorageOutbound, StorageInbound>(port);
  }
  /**
   * Links the two processes with one new channel, each end served as the other process: at start,
   * and after either is forked again. The process that survives closes its previous link to the peer.
   * Main keeps neither end.
   */
  function linkProcesses(): void {
    const { port1, port2 } = new MessageChannelMain();
    if (!storage.attach('playback', port1)) {
      port1.close();
      port2.close();
    } else if (!playback.attach('storage', port2)) {
      port2.close();
    }
  }

  const storageClient = createStorageClient({ open: connectStorage, log: mainError });
  storageClient.connect();
  const storageLoad = storageClient.load(LOAD_TIMEOUT_MS);
  linkProcesses();
  storage.onFork(() => {
    storageClient.connect();
    handOver(storage);
    linkProcesses();
  });
  playback.onFork(() => {
    handOver(playback);
    linkProcesses();
  });

  let windowLoaded: Promise<boolean> | null = null;
  let resolveWindowLoaded: ((loaded: boolean) => void) | null = null;
  if (mode.smokeFile !== null) {
    if (hasUi) {
      windowLoaded = new Promise((resolve) => {
        resolveWindowLoaded = resolve;
      });
    }
    const playbackReply = new Promise<PlaybackSmokeReply | null>((resolve) => {
      const stop = playback.onMessage((message) => {
        const reply = parsePlaybackSmoke(message);
        if (reply === null) return;
        stop();
        resolve(reply);
      });
    });
    playback.post({ kind: 'smoke' });
    void runSmoke({
      file: mode.smokeFile,
      storage: storageLoad.then((result) => result.loaded),
      playback: playbackReply,
      window: windowLoaded,
      deadlineMs: SMOKE_DEADLINE_MS,
      exit: (code) => {
        void Promise.all([
          playback.stop(STEP_TIMEOUT_MS),
          storage.stop(STORAGE_STOP_TIMEOUT_MS),
        ]).finally(() => app.exit(code));
      },
    });
  }

  const { snapshot } = await storageLoad;
  const { settings } = snapshot;
  const colors = windowColorsFor(settings.theme);
  const barHeight = barHeightAt(settings.zoom);
  const placement = restoreBounds(
    snapshot.window,
    screen.getAllDisplays().map((display) => display.bounds),
  );

  const window = createMainWindow({
    placement,
    colors,
    barHeight,
    frame,
    production: mode.production,
    preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
  });
  win = window;
  const contents = window.webContents;

  // The app's zoom is its own setting: neither pinch nor Ctrl with the wheel changes it. The limits
  // need a frame to apply to, so they are set once each page's document exists.
  contents.on('dom-ready', () => {
    contents.setVisualZoomLevelLimits(1, 1).catch((error: unknown) => mainError(String(error)));
  });
  contents.on('zoom-changed', (event) => event.preventDefault());

  // Once another document has replaced this one, not when a load starts: a refused navigation
  // starts a load that never finishes, and the page it leaves in place must stay reachable.
  contents.on('did-navigate', () => {
    rendererLoaded = false;
  });
  contents.on('did-finish-load', () => {
    rendererLoaded = true;
    handOver(playback);
    handOver(storage);
    resolveWindowLoaded?.(true);
  });
  contents.on('render-process-gone', (_event, details) => {
    mainError(`the renderer is gone (${details.reason})`);
  });

  if (mode.devTools) {
    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') {
        contents.toggleDevTools();
        event.preventDefault();
      }
    });
    contents.on('console-message', (event) => console.log(`[ui] ${event.message}`));
  }

  window.once('ready-to-show', () => window.show());
  const tracker = trackWindowState(window, snapshot.window, () => {
    void storageClient.save({ window: tracker.read() }, STEP_TIMEOUT_MS);
  });

  /** Quits in an order that loses nothing saved just before. See `AGENTS.md`. */
  async function shutdown(): Promise<void> {
    tracker.cancel();
    const open = liveWindow();
    const state = open === null ? null : tracker.read();
    if (open !== null) await flushRenderer(open);
    if (state !== null) await storageClient.save({ window: state }, STEP_TIMEOUT_MS);
    await Promise.all([playback.stop(STEP_TIMEOUT_MS), storage.stop(STORAGE_STOP_TIMEOUT_MS)]);
  }

  /** Asks the page to flush its pending saves and waits for its answer. */
  function flushRenderer(target: BrowserWindow): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        ipcMain.removeListener('live-sid:flushed', onFlushed);
        resolve();
      };
      const onFlushed = (event: IpcMainEvent): void => {
        if (event.sender === target.webContents) done();
      };
      const timer = setTimeout(done, STEP_TIMEOUT_MS);
      ipcMain.on('live-sid:flushed', onFlushed);
      try {
        target.webContents.send('live-sid:flush');
      } catch (error) {
        mainError(`could not ask the page to flush: ${String(error)}`);
        done();
      }
    });
  }

  // Closing the window and quitting the app are two ways in on Windows and Linux (Electron destroys
  // the window before `before-quit`), so both start the same sequence, once.
  function beginQuit(event: { preventDefault(): void }): void {
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    shutdown()
      .catch((error: unknown) => mainError(`shutdown failed: ${String(error)}`))
      .finally(() => app.exit(0));
  }
  window.on('close', beginQuit);
  app.on('before-quit', beginQuit);

  app.on('second-instance', () => {
    const open = liveWindow();
    if (open === null) return;
    if (open.isMinimized()) open.restore();
    open.focus();
  });

  ipcMain.on('live-sid:chrome', (event, raw: unknown) => {
    const open = liveWindow();
    if (open === null || event.sender !== open.webContents) return;
    const chrome = parseChrome(raw);
    if (chrome === null) {
      mainError('ignored a chrome message that failed validation');
      return;
    }
    applyChrome(open, chrome, process.platform, frame);
  });

  ipcMain.handle('live-sid:pick-folder', async (event): Promise<string | null> => {
    const open = liveWindow();
    if (open === null || event.sender !== open.webContents) return null;
    const { canceled, filePaths } = await dialog.showOpenDialog(open, {
      properties: ['openDirectory'],
    });
    return canceled ? null : (filePaths[0] ?? null);
  });

  if (mode.devServerUrl !== null) {
    mainLog(`loading the development server at ${mode.devServerUrl}`);
    void window.loadURL(mode.devServerUrl).catch((error: unknown) => mainError(String(error)));
  } else if (uiRoot !== null) {
    void window.loadURL(APP_ENTRY_URL).catch((error: unknown) => mainError(String(error)));
  } else {
    window.show();
  }
}
