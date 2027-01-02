# desktop (Live SID)

The thin Electron main of Live SID. It owns the window (a VS Code-style top bar over the OS window
controls), the playback and storage utility processes and the message ports that connect them to the
page, plus security, window state, zoom plumbing, the minimal macOS menu and the smoke check. It is
never in the path between the UI and playback or storage: after the hand-off the page and each
process talk directly.

## How it works

- `src/main.ts` — startup, hand-off of the ports on each `did-finish-load`, the quit sequence. The
  only file that wires the others together.
- `src/mode.ts` — every environment-dependent decision in one pure function (`resolveMode`), and the
  environment and `--inspect` flags a utility process starts with.
- `src/processes.ts` — one utility process kept alive (re-forked at most once per 5 s), and the
  channels main hands out to it. A `connect` message carries `peer` (`ui`, `storage` or `playback`:
  who holds the other end) and a port; `openChannel(peer)` makes the pair, `attach(peer, port)` hands
  over an existing port. `main.ts` `linkProcesses()` gives storage and playback each one end of a
  new channel at start and after either re-forks; the survivor closes its previous link to that peer.
  Main keeps neither end and relays nothing.
- `src/dev-reload.ts` — development only, under `pnpm dev`: re-forks playback or storage when its build
  output changes, through `Utility.restart`; the fork listeners hand the page a new channel.
- `src/timeouts.ts` — how long storage gets to stop, shared by the quit sequence and the dev reload.
- `src/storage-client.ts` — main's own link to storage: the first load (2 s, then defaults) and the
  window-bounds saves. Reopened with `connect()` at startup and after every storage fork.
- `src/window.ts`, `src/bounds.ts` — the window, and the pure placement and tolerance rules.
- `src/chrome.ts` — validation of what the page sends over `live-sid:chrome`, and how it is applied.
- `src/security.ts`, `src/protocol.ts` — permissions, navigation guards and the `app://` scheme;
  `protocol.ts` is the pure half (path guard, navigation guard, content security policy).
- `src/menu.ts`, `src/theme.ts`, `src/log.ts`, `src/smoke.ts`.
- `src/preload.cts` — the page's `window.liveSid`, a `ShellBridge` from `@live-sid/core`. It builds
  to `dist/preload.cjs`.
- `scripts/dev.mjs` — `pnpm dev`: `tsc --watch` for main and the processes, Vite for the UI, Electron
  restarted when `dist/` changes; writes `.dev-app/state.json` and `dev.log` (see `.claude/skills/dev-app`).
  Library packages (`libs/*`) are built by `pnpm build`, not watched; neither is `apps/core`'s output for
  the processes' sake: a core edit reaches playback and storage after their next restart.
- `scripts/bundle.mjs` — `pnpm --filter @live-sid/desktop bundle`: esbuild bundles main, the preload,
  playback, storage and the MIDI release, analysis, query and removal workers into `bundle/` (gitignored) and
  copies the UI's `dist/` to `bundle/ui`. It bundles the packages' compiled output, resolved by package name, so
  `pnpm build` comes first.
- `electron-builder.config.mjs` — the unsigned installers from `bundle/`, written to `release/`
  (gitignored) by `pnpm --filter @live-sid/desktop package`; `build/` holds the placeholder icons.
  `.github/workflows/installers.yml` builds each platform's installer on its own OS and smokes it.
- `tooling/` — `app-page.mjs` (finds the app's window among Playwright pages; used by `e2e/` and the
  skill), `log-filter.mjs`, `measure-browser.mjs` (times the Browser's interactions in the running
  app over CDP; see `docs/live-sid-browser-performance.md`) and `measure-session.mjs` (launches the
  built app itself, plays eight decks under a busy screen and holds late frames, launches and drawn
  frames to their bars; see `docs/live-sid-session-performance.md`). `measure-session.mjs` imports
  `e2e/launch.ts` and `e2e/fixtures/beat-sid.ts`, which Node runs by stripping their types: keep
  them to types that erase. It reads `__liveSidDev` (`session`, `timing`, `resetTiming`,
  `addFolder`, `snapshot`), the session grid's roles and `data-grid-*` and `data-control`
  attributes, the Library table's rows, playback's process name and its line saying the priority
  could not be raised, and `app.getAppMetrics()`.
- `e2e/` — Playwright driven by Vitest (`pnpm test:e2e`); `launch.ts` is the one way to start the app.
  `session.e2e.spec.ts` plays a set on fake outputs, through the helpers in `session.ts`, on tunes
  from `fixtures/beat-sid.ts`, which have a beat (`fixtures/sid.ts` is silent and has none).

## Conventions

- **Electron is imported only by the files that need it at run time.** `mode`, `bounds`, `chrome`,
  `protocol`, `theme`, `log`, `smoke` and `storage-client` import it as a type at most, so their
  specs run under plain Node. Keep a decision in one of those and the wiring in the others.
- **Main reads the design system's JSON, not its code.** `./theming` is TypeScript source that needs
  the DOM, so `theme.ts` imports `@live-sid/design-system/themes/*.json` and `tokens/*.json` itself,
  and the top bar's height comes from `tokens/sizes.json` (`topBarHeightPx`), the same data the CSS
  twin is held to.
- Relative imports carry `.js` extensions; specs sit beside the module as `*.spec.ts`.
- Specs and the smoke use real files and real processes. Do not mock Electron's modules to test
  window creation: the end-to-end suite covers it for real.

## Hazards

- **The preload must stay CommonJS, alone and dependency-free.** A sandboxed preload can require
  `electron` and nothing of ours, and cannot be an ES module. Its only `@live-sid/core` import is a
  type. Anything else added there fails at run time in the page, not at build time.
- **Main must never relay UI to playback or UI to storage traffic.** A `postMessage` that forwards
  between a port and a child puts a busy main thread in front of playback's commands. Main creates
  the channel, gives each end away and keeps neither. Its own storage link is for its own saves.
- **Development-only switches stay behind `production`.** The debugging port, the `--inspect`
  addresses, the development server, `LIVE_SID_FAKE_MIDI`, `LIVE_SID_SEED`, F12 and the `[ui]`
  console echo all hang off `Mode`. `LIVE_SID_AS_PACKAGED=1` may only switch them off. The utility
  environment strips the fake MIDI and the seed in production because it is built from the parent's.
- **`LIVE_SID_USER_DATA` is gated on `!app.isPackaged`, not on `production`,** and is applied before
  anything else, the single-instance lock included, because the lock is keyed on `userData`. That is
  what keeps a packaged-mode end-to-end run away from the operator's lock and `live-sid.db`.
- **`LIVE_SID_SHOW=inactive` is gated the same way:** the window is shown without taking the OS
  focus. Every end-to-end launch sets it, so that a run does not take the operator's typing.
- **`--remote-debugging-port` is set only when the command line does not carry it.** Playwright's
  launch passes `--remote-debugging-port=0`; pushing it onto 9222 collides with the operator's
  `pnpm dev` app.
- **The smoke result goes to a file,** never stdout: a packaged Windows app has no console.
- **Both ways in to a quit are intercepted.** On Windows and Linux the close button destroys the
  window before `before-quit` fires, so `close` and `before-quit` both start the one quit sequence
  and are held until it finishes. The order is the point: the page flushes core (waiting for its
  saves to be answered), main saves the window bounds on its own link and awaits the answer, and
  only then do the processes get `shutdown` (storage drops saves that arrive after it). Storage has a
  stop limit of its own, 5 s: during a removal it holds a save until the removal ends, so main's
  waits can run out, and storage writes what it holds once its removal thread has let the database
  go, which one statement can delay a second or two. A kill before that loses those saves. Closing
  the window quits the app on every platform, macOS included.
- **Window bounds are the content bounds, restored with `setContentBounds`.** At a fractional
  display scale on Windows a hidden-title-bar window reads back a pixel or more off what was set, so
  restoring the constructor's size or saving every read-back grows the window on each launch.
  `steadyBounds` treats a read-back within `BOUNDS_TOLERANCE` of the stored bounds as no change.
- **A port reaches the page as a window message** (`{ liveSidPort: name }` with the port in
  `event.ports`), since a port cannot cross `contextBridge`. Any script on the page can post that
  shape: the receiver must take the port from `event.ports` and ignore a message without one.
- **`launchApp` needs a window that loads a page.** Playwright reports a window only once it has
  navigated, so against a build with no UI the call waits and times out. The smoke does not use it.
- **`@live-sid/ui` must resolve as `@live-sid/ui/package.json`** (no `exports` field hiding it) and
  build to `dist/index.html`. Without it main logs an error and leaves the window empty.

### Packaging

- **In the bundle, main finds its siblings beside itself.** `bundle.mjs` defines `LIVE_SID_BUNDLED` as
  `true`, and `main.ts` then takes `playback.js`, `storage.js`, `ui/` and (as ever) `preload.cjs` from
  its own folder instead of by package name. Run from `dist/` the name is undeclared and the package
  names are used, so a development run never takes the bundled path.
- **The release worker's place is fixed by node-midi.** Playback inlines node-midi, so its
  `new URL('./release/release.worker.js', import.meta.url)` points at `bundle/release/release.worker.js`
  and `bundle.mjs` emits the worker there. Nothing but the packaged smoke notices a mistake: every
  port then fails to open. That is why `midiLoaded` is `binding && worker`, where `worker` is playback
  opening and closing a real release thread.
- **The analysis worker's place is fixed by playback.** Its `process.ts` resolves
  `new URL('./analysis.worker.js', import.meta.url)`, so `bundle.mjs` emits it as the entry
  `analysis.worker`, beside `playback.js`. A mistake is noticed only by the packaged smoke: playing a
  tune that is not yet scanned fails. That is why the smoke's `analysis` flag, which `ok` requires, is
  playback's ping to the worker.
- **The query worker's place is fixed by storage.** Its `process.ts` resolves
  `new URL('./query.worker.js', import.meta.url)`, so `bundle.mjs` emits it as the entry `query.worker`,
  beside `storage.js`. A mistake shows as every Browser query failing ("the query worker failed"); the
  Electron e2e that adds a folder and reads its tree is what notices it.
- **So is the removal worker's.** `process.ts` resolves `new URL('./removal.worker.js', import.meta.url)`,
  so `bundle.mjs` emits it as the entry `removal.worker`, beside `storage.js`. Nothing notices a
  mistake: storage logs that removing a folder at once failed and takes minutes to remove it a few
  rows at a time.
- **`@julusian/midi` is the only production dependency; every `@live-sid/*` is a dev dependency.** The
  bundle inlines the workspace packages, and electron-builder ships each production dependency with
  its whole tree, so a workspace package left in `dependencies` puts `@sidablist/*` and what they
  pull in into the installer. The binding stays external because it loads a `.node` file. It is
  declared here because the app ships it, not because the app imports it: `libs/node-midi` is its one
  consumer, and the range here (`~3.9.0`) must equal that package's.
- **electron-builder's own collector copes with pnpm's layout; nothing is staged.** Checked by
  listing `app.asar` and `app.asar.unpacked`: `node_modules` holds `@julusian/midi`, `pkg-prebuilds`
  and `tslib` and nothing else. If a newer electron-builder or pnpm breaks that, stage a flat
  `node_modules` in `bundle.mjs` (`pnpm deploy --prod --legacy`, or a copy) and point `files` at it.
- **The binding is unpacked and each package carries one prebuild.** `asarUnpack` keeps the module on
  disk, and a `files` exclusion keeps `prebuilds/midi-${platform}-${arch}` only. `${platform}` is the
  build host's, so every installer is built on its own OS (CI does). Keep every exclusion in the
  top-level `files`: a platform's own `files` made only of exclusions makes electron-builder add
  `**/*` and the whole package folder ships.
- **Give the architecture without `--`:** `pnpm --filter @live-sid/desktop package --arm64`. pnpm 10
  passes `--` to the script literally, electron-builder then reads `--arm64` as a positional
  argument, and the build quietly uses the configured default.
- **The fuses are part of the product.** `runAsNode`, `NODE_OPTIONS` and `--inspect` are off, and
  asar integrity and loading only from the archive are on, so nothing in the app can fork the
  executable as Node (the processes are utility processes) or load code from outside `app.asar`.
  The extra privileges for `file://` pages are off too: the UI loads from `app://` only. Read them
  back with `npx @electron/fuses read --app <executable>`.
- **`author` in `package.json` is the Windows exe's company name.** Without it the Electron binary's
  own "GitHub, Inc." stays in the executable's version resource, so it is set to "Live SID".
- **The installers are unsigned.** Windows shows SmartScreen. macOS is ad-hoc signed (`identity: '-'`,
  hardened runtime off, which Apple Silicon needs to run it at all) and Gatekeeper still objects to a
  downloaded copy. `deb.depends` replaces electron-builder's default list, so that list is repeated
  with ALSA (`libasound2 | libasound2t64`) added.
- **A packaged smoke uses the real `userData`,** because `LIVE_SID_USER_DATA` is ignored once
  packaged, and takes the single-instance lock: quit a running Live SID before running
  `release/win-unpacked/live-sid.exe --smoke=<file>`.

## When a change here ripples

- **Changed the `./process` entry of `apps/playback` or `apps/storage`, a message it answers
  (`connect` with its `peer` and port, `smoke`, `shutdown`), or an environment name it reads (`LIVE_SID_MODE`,
  `LIVE_SID_DB`, `LIVE_SID_SEED`, `LIVE_SID_FAKE_MIDI`)?** This package forks them and speaks those
  messages, and reads playback's smoke reply as `midiLoaded = binding && worker` and `analysis`; a mismatch leaves
  the app with no storage or no MIDI and no compile error. Update `processes.ts`, `smoke.ts` and
  `mode.ts` in the same change. Detail: [`apps/playback/AGENTS.md`](../playback/AGENTS.md),
  [`apps/storage/AGENTS.md`](../storage/AGENTS.md).
- **Changed `ShellBridge`, `normalizeSnapshot` or a storage message in `apps/core`?** `preload.cts`
  implements `ShellBridge` and `storage-client.ts` speaks the storage messages. The channel names
  (`live-sid:chrome`, `live-sid:flush`, `live-sid:flushed`, `live-sid:action`, `live-sid:port`,
  `live-sid:pick-folder`) are
  strings shared by `preload.cts` and `main.ts`, so renaming one compiles and silently breaks the
  other. `live-sid:pick-folder` is an `invoke`/`handle` pair: main answers only the live window's
  `webContents` and returns the chosen path or `null`; main relays nothing else of the collection,
  because the renderer sends the path to storage over its own port. Detail:
  [`apps/core/AGENTS.md`](../core/AGENTS.md).
- **Changed a port message (`{ liveSidPort }`), the `live-sid:chrome` IPC or `ShellBridge`?**
  `apps/ui`'s `bridge.ts` receives the ports and calls the bridge, and `chrome.ts` sends the colors
  and height main validates in `chrome.ts` here; a mismatch compiles on both sides and fails in the
  running app. Update `apps/ui` in the same change and run `pnpm --filter @live-sid/desktop test:e2e`.
  Detail: [`apps/ui/AGENTS.md`](../ui/AGENTS.md).
- **Changed a theme's `window` block, added a theme file, or changed `topBarHeightPx` in
  `apps/design-system`?** `theme.ts` lists the theme files it imports, so a new theme falls back to
  Dark's window colors until it is added there; the first window height is
  `topBarHeightPx × zoom`, which has to equal what the renderer's first `setChrome` sends. Detail:
  [`apps/design-system/AGENTS.md`](../design-system/AGENTS.md).
- **Added a place the window loads from, or a page the UI links to?** The content security policy and
  the navigation guard allow the `app://` origin only (and the development server in development).
  Widen them in `protocol.ts`, deliberately.
- **Changed the session view or what it is drawn from: a control's name, the grid's roles or
  `data-grid-*` attributes, `data-control`, or `__liveSidDev.session` and its snapshot?**
  `e2e/session.ts` finds places by them and reads what is heard from
  `__liveSidDev.session.getSnapshot()`. A renamed snapshot member fails its typecheck; a renamed
  attribute, role or hook compiles and fails in the run. Run `pnpm build`, then
  `pnpm --filter @live-sid/desktop test:e2e`. `tooling/measure-session.mjs` finds them too and runs
  only by hand, so it breaks unnoticed: run it with `--minutes 1`.
  Detail: [`apps/ui/AGENTS.md`](../ui/AGENTS.md).
- **Changed how the app is packaged or bundled, a process entry's name, or where the UI builds?**
  `bundle.mjs` names the entries, `main.ts` (`entryOf`, `resolveUiRoot`) names the bundled files and
  `installers.yml` names the `release/` folders it smokes. Run `pnpm build`, then
  `pnpm --filter @live-sid/desktop package` and the unpacked app's `--smoke`: every flag true.
- **Moved or renamed `analysis.worker.ts` in `apps/playback`?** `bundle.mjs` reads it from playback's
  compiled folder and emits it where `process.ts`'s URL points; a mismatch fails the smoke's `analysis`.
- **Moved or renamed `query.worker.ts` or `removal.worker.ts` in `apps/storage`?** `bundle.mjs` reads them
  from storage's compiled folder and emits each where `process.ts`'s URL points.
- **Moved the release worker, or changed `@julusian/midi`'s range in `libs/node-midi`?**
  `bundle.mjs` reads the worker from node-midi's compiled folder and emits it where node-midi's
  `workerUrl` default points, and this package's `@julusian/midi` range must equal node-midi's.
  Detail: [`libs/node-midi/AGENTS.md`](../../libs/node-midi/AGENTS.md).

## Commands

```
pnpm --filter @live-sid/desktop build
pnpm --filter @live-sid/desktop test
pnpm --filter @live-sid/desktop typecheck
pnpm --filter @live-sid/desktop test:e2e
pnpm --filter @live-sid/desktop start
pnpm --filter @live-sid/desktop package [--x64 | --arm64]   # after pnpm build; installers in release/
pnpm dev
```

`test:e2e` and `start` run the built app: build first. To run Electron from a launcher on a window
manager where the overlay misbehaves (the Raspberry Pi's included), pass `--native-frame` or set
`LIVE_SID_NATIVE_FRAME=1`; the bridge then reports `frame: 'native'`.

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map.
- [`apps/core/AGENTS.md`](../core/AGENTS.md) — `ShellBridge` and the message contract.
- [`apps/playback/AGENTS.md`](../playback/AGENTS.md), [`apps/storage/AGENTS.md`](../storage/AGENTS.md) —
  the processes this one forks.
- [`apps/design-system/AGENTS.md`](../design-system/AGENTS.md) — the theme JSON and sizes read here.
- [`libs/node-midi/AGENTS.md`](../../libs/node-midi/AGENTS.md) — the release worker file and the
  binding this package ships.
