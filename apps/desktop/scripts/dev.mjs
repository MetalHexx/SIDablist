// The development loop: `pnpm dev`. Compiles main and the two processes in watch mode, serves the
// UI through Vite (HMR), runs Electron on the result and restarts it when main changes. The
// playback and storage processes are re-forked by the app itself (src/dev-reload.ts).
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger, createServer } from 'vite';

const desktopDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
const root = resolve(desktopDir, '..', '..');
const appsDir = join(root, 'apps');
const stateDir = join(root, '.dev-app');
const stateFile = join(stateDir, 'state.json');

const DEBUG_PORT = 9222;
const INSPECT = { playback: 9230, storage: 9231 };
const DEV_SERVER_PORT = 5173;
const RESTART_DEBOUNCE_MS = 300;

const requireFromRoot = createRequire(join(root, 'package.json'));
const tscBin = requireFromRoot.resolve('typescript/bin/tsc');
const electronPath = createRequire(join(desktopDir, 'package.json'))('electron');

/** The prefixes the app's own lines already carry (see src/log.ts and the `[ui]` console echo). */
const APP_PREFIXES = ['[main] ', '[ui] ', '[playback] ', '[storage] '];

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function readState() {
  try {
    return JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch {
    return null;
  }
}

const previous = readState();
if (previous !== null && previous.pid !== process.pid && isAlive(previous.pid)) {
  console.error(`The app is already running under pid ${previous.pid} (.dev-app/state.json).`);
  process.exit(1);
}

mkdirSync(stateDir, { recursive: true });
const logFile = createWriteStream(join(stateDir, 'dev.log'), { flags: 'w' });

function emitRaw(text) {
  console.log(text);
  logFile.write(`${text}\n`);
}

function emit(source, line) {
  emitRaw(`[${source}] ${line}`);
}

/** Cuts a stream into lines and sends each to `onLine`. */
function lines(stream, onLine) {
  let tail = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const parts = (tail + chunk).split(/\r?\n/);
    tail = parts.pop() ?? '';
    for (const line of parts) if (line !== '') onLine(line);
  });
  stream.on('end', () => {
    if (tail !== '') onLine(tail);
  });
}

function killTree(child) {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

const children = [];

/** Starts `tsc --watch` for one project and resolves once its first compile has finished. */
function watchTsc(label, dir, project) {
  const child = spawn(
    process.execPath,
    [tscBin, '-p', project, '--watch', '--preserveWatchOutput'],
    { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  children.push(child);
  return new Promise((resolveFirst) => {
    const onLine = (line) => {
      emit(`tsc:${label}`, line);
      if (line.includes('Watching for file changes')) resolveFirst();
    };
    lines(child.stdout, onLine);
    lines(child.stderr, onLine);
  });
}

const state = {
  pid: process.pid,
  debugPort: DEBUG_PORT,
  inspect: INSPECT,
  devServer: `http://localhost:${DEV_SERVER_PORT}/`,
  startedAt: new Date().toISOString(),
};
writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);

let electron = null;
let restarting = false;
let closing = false;
let viteServer = null;

async function shutDown(code) {
  if (closing) return;
  closing = true;
  for (const child of children) killTree(child);
  if (electron !== null) killTree(electron);
  try {
    await viteServer?.close();
  } catch {
    // Closing is the goal.
  }
  const current = readState();
  if (current !== null && current.pid === process.pid) rmSync(stateFile, { force: true });
  logFile.end(() => process.exit(code));
}

process.on('SIGINT', () => void shutDown(0));
process.on('SIGTERM', () => void shutDown(0));

function startElectron() {
  const env = {
    ...process.env,
    LIVE_SID_DEV_SERVER_URL: state.devServer,
    LIVE_SID_DEBUG_PORT: String(DEBUG_PORT),
  };
  delete env['ELECTRON_RUN_AS_NODE'];
  const child = spawn(electronPath, [desktopDir], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  electron = child;
  const onLine = (line) => {
    if (APP_PREFIXES.some((prefix) => line.startsWith(prefix))) emitRaw(line);
    else emit('electron', line);
  };
  lines(child.stdout, onLine);
  lines(child.stderr, onLine);
  child.on('exit', (code) => {
    if (electron === child) electron = null;
    if (restarting || closing) return;
    emit('dev', `the app exited (code ${code}): ending the dev loop`);
    void shutDown(0);
  });
}

async function restartElectron() {
  if (restarting || closing) return;
  restarting = true;
  emit('dev', 'main changed: restarting the app');
  const old = electron;
  if (old !== null) {
    const exited = new Promise((resolveExit) => old.once('exit', resolveExit));
    killTree(old);
    await exited;
  }
  restarting = false;
  if (!closing) startElectron();
}

/**
 * The code main runs: its own build and core's. The compiler writes files again for edits that
 * change neither, such as to a theme's JSON, and a restart then would only cut the sound. Null
 * when a file cannot be read, which never equals the build that is running.
 */
function builtCode() {
  const hash = createHash('sha256');
  try {
    for (const dir of [join(desktopDir, 'dist'), join(appsDir, 'core', 'dist')]) {
      for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()) {
        if (file.endsWith('.js') || file.endsWith('.cjs')) {
          hash.update(file).update(readFileSync(join(dir, file)));
        }
      }
    }
  } catch {
    return null;
  }
  return hash.digest('hex');
}

// Vite's own output, under the `vite` source, without clearing the screen.
const base = createLogger('info', { allowClearScreen: false });
const logger = {
  ...base,
  info: (message) => emit('vite', message),
  warn: (message) => emit('vite', message),
  warnOnce: (message) => emit('vite', message),
  error: (message) => emit('vite', message),
};

const firstCompiles = [
  watchTsc('core', join(appsDir, 'core'), 'tsconfig.lib.json'),
  watchTsc('playback', join(appsDir, 'playback'), 'tsconfig.lib.json'),
  watchTsc('storage', join(appsDir, 'storage'), 'tsconfig.lib.json'),
  watchTsc('desktop', desktopDir, 'tsconfig.json'),
  watchTsc('preload', desktopDir, 'tsconfig.preload.json'),
];

viteServer = await createServer({
  root: join(appsDir, 'ui'),
  customLogger: logger,
  server: { port: DEV_SERVER_PORT, strictPort: true },
});
await viteServer.listen();

await Promise.all(firstCompiles);
if (!closing) {
  let running = builtCode();
  startElectron();
  let timer = null;
  const distDir = join(desktopDir, 'dist');
  if (existsSync(distDir)) {
    watch(distDir, { recursive: true }, (_event, file) => {
      if (typeof file === 'string' && file.endsWith('.tsbuildinfo')) return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        const built = builtCode();
        if (built !== null && built === running) return;
        running = built;
        void restartElectron();
      }, RESTART_DEBOUNCE_MS);
    });
  }
}
