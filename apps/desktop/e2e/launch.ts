import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright';
import { findAppPage, isAppPage } from '../tooling/app-page.mjs';

/** The `electron` package, required from Node, is the path to the Electron binary. */
const executablePath: string = createRequire(import.meta.url)('electron');
// `resolve` drops the trailing separator, which would escape the closing quote of a Windows command line.
const appDir = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** What the operator's shell may carry that an end-to-end run must not inherit. */
const SCRUBBED = [
  'LIVE_SID_AS_PACKAGED',
  'LIVE_SID_DEBUG_PORT',
  'LIVE_SID_DEV_SERVER_URL',
  'LIVE_SID_FAKE_MIDI',
  'LIVE_SID_NATIVE_FRAME',
  'LIVE_SID_SEED',
  'LIVE_SID_SHOW',
];

export interface LaunchOptions {
  /** A `StoredSnapshot`-shaped seed for a database that does not exist yet. Development only. */
  readonly seed?: object;
  /** Fake MIDI outputs for playback. Development only. */
  readonly fakeMidi?: {
    readonly outputs: readonly { readonly name: string; readonly inUse?: boolean }[];
  };
  /** Run with production behavior (`LIVE_SID_AS_PACKAGED=1`). */
  readonly asPackaged?: boolean;
  /** Reuse a user-data folder. The caller owns it: only a folder made here is removed. */
  readonly userDataDir?: string;
  /** Extra command-line arguments after the app folder, such as `--native-frame`. */
  readonly args?: readonly string[];
}

export interface PreparedApp {
  readonly executablePath: string;
  readonly args: readonly string[];
  readonly env: Record<string, string>;
  readonly userDataDir: string;
  /** A scratch folder beside the user data, for files a run needs (a smoke result). */
  readonly workDir: string;
  /** Removes the folders this call made (the scratch folder, and the user data unless it was given). */
  dispose(): void;
}

/**
 * Everything a launch needs, without launching: a temp user-data folder (also in packaged mode, so
 * a run never touches the operator's lock or database), no fixed ports, no inspectors, and a window
 * that does not take the operator's keyboard.
 */
export function prepareApp(options: LaunchOptions = {}): PreparedApp {
  const workDir = mkdtempSync(join(tmpdir(), 'live-sid-e2e-'));
  const userDataDir = options.userDataDir ?? join(workDir, 'user-data');
  mkdirSync(userDataDir, { recursive: true });

  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !SCRUBBED.includes(name)) env[name] = value;
  }
  env['LIVE_SID_USER_DATA'] = userDataDir;
  env['LIVE_SID_INSPECT'] = '0';
  env['LIVE_SID_SHOW'] = 'inactive';
  if (options.asPackaged === true) env['LIVE_SID_AS_PACKAGED'] = '1';
  if (options.fakeMidi !== undefined) env['LIVE_SID_FAKE_MIDI'] = JSON.stringify(options.fakeMidi);
  if (options.seed !== undefined) {
    const seedFile = join(workDir, 'seed.json');
    writeFileSync(seedFile, JSON.stringify(options.seed));
    env['LIVE_SID_SEED'] = seedFile;
  }

  return {
    executablePath,
    args: [appDir, ...(options.args ?? [])],
    env,
    userDataDir,
    workDir,
    dispose() {
      rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}

export interface LaunchedApp {
  app: ElectronApplication;
  /** The first window that is not DevTools. */
  page: Page;
  /** Closes the app and launches it again on the same user-data folder. */
  restart(): Promise<void>;
  /** Closes the app and removes the folders this launch made. */
  close(): Promise<void>;
}

async function firstAppPage(app: ElectronApplication): Promise<Page> {
  return findAppPage(app.windows()) ?? app.waitForEvent('window', { predicate: isAppPage });
}

async function closeQuietly(app: ElectronApplication): Promise<void> {
  try {
    await app.close();
  } catch {
    // Already gone: closing is the goal.
  }
}

/** Launches the built app under Playwright. Run `pnpm build` first: it starts `dist/main.js`. */
export async function launchApp(options: LaunchOptions = {}): Promise<LaunchedApp> {
  const prepared = prepareApp(options);
  const start = async (): Promise<{ app: ElectronApplication; page: Page }> => {
    const app = await electron.launch({
      executablePath: prepared.executablePath,
      args: [...prepared.args],
      env: prepared.env,
    });
    try {
      return { app, page: await firstAppPage(app) };
    } catch (error) {
      await closeQuietly(app);
      throw error;
    }
  };

  try {
    const launched: LaunchedApp = {
      ...(await start()),
      async restart() {
        await closeQuietly(launched.app);
        Object.assign(launched, await start());
      },
      async close() {
        await closeQuietly(launched.app);
        prepared.dispose();
      },
    };
    return launched;
  } catch (error) {
    prepared.dispose();
    throw error;
  }
}
