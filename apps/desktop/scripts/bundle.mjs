// Bundles the app for electron-builder: `pnpm --filter @live-sid/desktop bundle`. Builds main, the
// preload, the playback and storage processes, the MIDI release thread, the analysis worker and storage's query
// and removal workers into `bundle/` with esbuild, and copies the built UI beside them. Run `pnpm build` first:
// everything is bundled from the packages' compiled output, resolved by package name.
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const desktopDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
const outDir = join(desktopDir, 'bundle');

/** Kept out of the bundle: Electron provides `electron`, and the native binding is shipped as files. */
const external = ['electron', '@julusian/midi', 'node:*'];

function fail(message) {
  console.error(`bundle: ${message}`);
  process.exit(1);
}

function resolveFile(specifier) {
  try {
    return fileURLToPath(import.meta.resolve(specifier));
  } catch {
    return fail(`${specifier} does not resolve: run pnpm install, then pnpm build`);
  }
}

const mainEntry = join(desktopDir, 'dist', 'main.js');
const preloadEntry = join(desktopDir, 'dist', 'preload.cjs');
const playbackEntry = resolveFile('@live-sid/playback/process');
const storageEntry = resolveFile('@live-sid/storage/process');
const uiDist = join(dirname(resolveFile('@live-sid/ui/package.json')), 'dist');

// The release thread is a file of its own that node-midi's port starts with
// `new URL('./release/release.worker.js', import.meta.url)`. Playback bundles node-midi, so that URL
// is relative to `bundle/playback.js`: the worker is emitted at `bundle/release/release.worker.js`.
const nodeMidiManifest = findPackageJSON('@sidablist/node-midi', pathToFileURL(playbackEntry));
if (nodeMidiManifest === undefined) fail('@sidablist/node-midi does not resolve from playback');
const workerEntry = join(dirname(nodeMidiManifest), 'dist', 'release', 'release.worker.js');

// The analysis worker is a file of its own that playback's `process.ts` starts with
// `new URL('./analysis.worker.js', import.meta.url)`: beside `bundle/playback.js` once bundled, so it is
// emitted as the entry `analysis.worker`, from the compiled file beside playback's own.
const analysisWorkerEntry = join(dirname(playbackEntry), 'analysis.worker.js');

// The query worker is a file of its own that storage's `process.ts` starts with
// `new URL('./query.worker.js', import.meta.url)`: beside `bundle/storage.js` once bundled, so it is
// emitted as the entry `query.worker`, from the compiled file beside storage's own.
const queryWorkerEntry = join(dirname(storageEntry), 'query.worker.js');

// The removal worker is another of storage's, started with `new URL('./removal.worker.js', import.meta.url)`
// and emitted the same way, as the entry `removal.worker`.
const removalWorkerEntry = join(dirname(storageEntry), 'removal.worker.js');

for (const file of [
  mainEntry,
  preloadEntry,
  playbackEntry,
  storageEntry,
  workerEntry,
  analysisWorkerEntry,
  queryWorkerEntry,
  removalWorkerEntry,
]) {
  if (!existsSync(file)) fail(`${file} is missing: run pnpm build first`);
}
if (!existsSync(join(uiDist, 'index.html'))) {
  fail(`the UI is not built (${join(uiDist, 'index.html')} is missing): run pnpm build first`);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  outdir: outDir,
  external,
  // Gates main's resolution of its siblings (src/main.ts): in the bundle they sit beside it.
  define: { LIVE_SID_BUNDLED: 'true' },
  logLevel: 'info',
};

await build({
  ...shared,
  format: 'esm',
  entryPoints: {
    main: mainEntry,
    playback: playbackEntry,
    storage: storageEntry,
    'release/release.worker': workerEntry,
    'analysis.worker': analysisWorkerEntry,
    'query.worker': queryWorkerEntry,
    'removal.worker': removalWorkerEntry,
  },
});

// A sandboxed preload cannot be an ES module.
await build({
  ...shared,
  format: 'cjs',
  entryPoints: { preload: preloadEntry },
  outExtension: { '.js': '.cjs' },
});

cpSync(uiDist, join(outDir, 'ui'), { recursive: true });
