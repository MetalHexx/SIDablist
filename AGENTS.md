# SIDablist

Framework-free TypeScript libraries for driving real SID hardware from a host: a timeline engine
that runs a `.sid` tune's own 6502 code and streams the register writes it makes, plus the sinks
that put those writes on a wire. `apps/` holds Live SID, the desktop app, beside the libraries.

The premise, because it explains every boundary below: a SID tune is not audio, it is a small 6502
program that writes to twenty-five registers fifty times a second. We run that program and watch
the writes. Nothing here synthesizes sound.

## Modules

Filled in as libraries land — a module missing from this table is a module no agent will route to.

| Module               | Owns                                                                                                                                                                                                                                                                                                                                                 | Detail                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `libs/core`          | The timeline engine: parsing a `.sid` file (PSID and RSID, header versions 1 to 5), running a tune's own 6502 code, turning its register writes into `SidFrame`s, and the timeline over them: position, tempo, loops, jumps and restore points.                                                                                                      | [`libs/core/AGENTS.md`](./libs/core/AGENTS.md)                   |
| `libs/clock`         | The musical clock: a tempo, a beat and a bar, and when the next line falls, led by one source at a time.                                                                                                                                                                                                                                             | [`libs/clock/AGENTS.md`](./libs/clock/AGENTS.md)                 |
| `libs/asid`          | The ASID wire format and its MIDI scheduling, taking back frames not yet released where the host asks for that: one `SidSink` implementation.                                                                                                                                                                                                        | [`libs/asid/AGENTS.md`](./libs/asid/AGENTS.md)                   |
| `libs/node-midi`     | The native MIDI transport under Node: lists outputs without opening them, opens one on request, and releases each scheduled packet at its moment from a release thread of its own. `libs/asid`'s `MidiOutputPort` for a host that is not a browser.                                                                                                  | [`libs/node-midi/AGENTS.md`](./libs/node-midi/AGENTS.md)         |
| `libs/analysis`      | Turns a scanned tune's register stream into its persisted `TuneIndexRecord` — the detectors, plus the scan ladder that decides how deep to scan — and the frame arithmetic over a beat grid, the loop-editing math and BPM.                                                                                                                          | [`libs/analysis/AGENTS.md`](./libs/analysis/AGENTS.md)           |
| `libs/tunes`         | The DJ's knowledge of a tune: identity, reference, `Playable`, named loop markers, sets and tune memory with the rules that edit them, the `TuneStore`/`TuneIndexer`/`LoopPositionsStore`/`SetStore`/`TuneMemoryStore` ports a host supplies, and the index-once-per-hash-and-subtune rule.                                                          | [`libs/tunes/AGENTS.md`](./libs/tunes/AGENTS.md)                 |
| `libs/dj`            | The DJ logic: a deck over one playhead (loops, cues, slip, the live looper, the hand, tune-shaping by numbered settings, and rewind) and the mix desk over several (take-overs, starts on a line, lead, follow and tempo on a beat clock), speaking industry DJ terms and knowing no application.                                                    | [`libs/dj/AGENTS.md`](./libs/dj/AGENTS.md)                       |
| `apps/core`          | Live SID's framework-free core: the model, the key map, the layout and device rules, the device-type interface, the collection and player records and rules, the set and the session that performs it, the names of the controls, the performance engine's contract, and the message contract between the UI and the playback and storage processes. | [`apps/core/AGENTS.md`](./apps/core/AGENTS.md)                   |
| `apps/storage`       | Live SID's storage process: settings, devices, layout and window state, and the music collection read from folders (with HVSC's documents, the browse index and the tune store), in a `node:sqlite` database, served over message links.                                                                                                             | [`apps/storage/AGENTS.md`](./apps/storage/AGENTS.md)             |
| `apps/playback`      | Live SID's playback process: owns the MIDI devices; runs the performance engine behind the page's link and the built-in test tune, each deck on ASID; scans and opens tunes on worker threads; reports activity, timing and late frames. It knows decks, devices, tunes and clips, never a set.                                                      | [`apps/playback/AGENTS.md`](./apps/playback/AGENTS.md)           |
| `apps/desktop`       | Live SID's thin Electron main: the VS Code-style window, the playback and storage utility processes and the ports between them and the page, security, window state, the minimal macOS menu and the smoke check. Never in the path between the UI and either process.                                                                                | [`apps/desktop/AGENTS.md`](./apps/desktop/AGENTS.md)             |
| `apps/ui`            | Live SID's renderer: the Svelte 5 shell over the app core, with the top bar and its tempo and transport, the views, Session View's grid, the Browser (collection tree and tune table), the Track Strip and the Developer panel with its player, the key map, theming and zoom, and the settings dialog with its Library and Playback pages.          | [`apps/ui/AGENTS.md`](./apps/ui/AGENTS.md)                       |
| `apps/design-system` | A generic component kit that knows nothing of the app: the two-tier tokens, themes as data, the closed global style set in cascade layers, the stylelint rules that keep components on tokens, and the Svelte components built on them, the virtualised `Tree`, `TreeGrid` and `CellGrid` among them.                                                | [`apps/design-system/AGENTS.md`](./apps/design-system/AGENTS.md) |
| `apps/storybook`     | The design system's workbench: Storybook with every story also run as a test in headless Chromium, with its `play` function and the accessibility check, in the Dark theme.                                                                                                                                                                          | [`apps/storybook/AGENTS.md`](./apps/storybook/AGENTS.md)         |

## Invariants

These hold across every module, and no single module can own them.

### `libs/core` and `libs/clock` have zero runtime dependencies

Not an aspiration — a checked property. CI builds _and tests_ each of them with nothing else
installed. If a change to either seems to need a package, either the change is wrong or the boundary
moved, and moving the boundary is a decision rather than an import.

### `libs/core`, `libs/clock`, `libs/asid` and `libs/dj` touch no browser global

On their main paths: no `window`, `document`, `navigator`, `localStorage`, and no `performance`,
`Date`, `console`, timers (`setTimeout`, `setInterval`, `setImmediate`, `requestAnimationFrame`),
`process`, `globalThis`, `self`, `fetch`, `Buffer`, `new Worker(...)`, or Node builtin import in their
`src/`, except in what is outside the main path by design (specs, the `testing/` folders,
`libs/asid/src/web-midi/`, `libs/dj/src/browser/`, `allocation-harness.ts`, `measure-allocation.ts`
and `replay.worker.ts`): time, timers, the log, the platform and the worker come from the host.
Everything environmental arrives through an injected port. Lint enforces it; the no-dependency CI
build catches what lint misses. A library that quietly assumes a browser or Node cannot run under
Node, under Electron, or in a test without one. `libs/node-midi` holds to the four browser names
(`window`, `document`, `navigator`, `localStorage`) only, because it is a host adapter that reads
`performance` and builds a `Worker` by design.

### Dependencies point inward, and the package manager enforces it

Sinks and analysis depend on `core`. `core` and `clock` depend on no package of ours and do not know
the others exist. `dj` stands on `core`, `analysis` and `clock` and is handed its sink, so it depends
on none. That is why they are separate packages rather than folders in one — a reverse import is a
circular dependency the package manager rejects, not a convention someone has to remember.

### The app sits beside the library, never inside it

An app uses a library only through its package exports: never `src/`, never `dist/`, never a path
into `libs/`. Nothing of the app goes into `libs/`, and libraries never import `@live-sid/*`. App
packages are private and excluded from the publish checks. Lint enforces the imports.

### The hot path does not allocate

Frame delivery runs fifty times a second. Code on that path reuses typed arrays
deliberately and says so in comments. Do not wrap it in value objects, getters, or immutable
structures for readability. Speed is the acceptance bar there, and a regression is audible rather
than visible; core's allocation specs measure the engine's tick path (see `libs/core/AGENTS.md`).

### Ear-validated constants are not tunable settings

Several timing constants were settled by listening on real hardware and cannot be re-derived from
tests. They carry comments saying so. Changing one is a hardware experiment, not a refactor.

### Relative imports carry explicit `.js` extensions

The build is plain `tsc` with no bundler, so output files stay files. That is what lets the web
workers resolve `new URL('./x.worker.js', import.meta.url)`, and what makes the output valid ESM
under Node rather than only under someone's bundler.

### Vendored code keeps its licence and says it was modified

`libs/core/src/vendor/` holds third-party source copied in rather than depended on. Each vendored
tree keeps its upstream `LICENSE` verbatim, names its author, its repo and the version forked from,
and states that it has been modified — so nobody attributes our bugs upstream.

## Commands

```
pnpm install
pnpm dev        # Live SID with HMR and restarts; start or reuse it via .claude/skills/dev-app
pnpm build
pnpm test
pnpm lint
pnpm typecheck
pnpm test:e2e
```

## Commits

- Conventional Commits (`feat`, `fix`, `refactor`, `docs`, `chore`), optional scopes.
- **Never** write `Co-Authored-By` or any other agent-harness attribution trailer.

## Instruction files

| File        | Role                                                                          |
| ----------- | ----------------------------------------------------------------------------- |
| `AGENTS.md` | This file, plus one per library. Authoritative.                               |
| `CLAUDE.md` | Thin — surfaces the essentials and points here.                               |
| `docs/`     | Long-form explanation: architecture, writing a sink, the PAL/NTSC correction. |

Creating or restructuring any `AGENTS.md`, standing up a new library, or sweeping the set for
drift follows [`.claude/skills/agents-md/SKILL.md`](./.claude/skills/agents-md/SKILL.md). Do not
improvise the format.

## Further reading

- [`docs/architecture.md`](./docs/architecture.md) — the _why_ behind every invariant above: the
  premise, why the dependency arrows point one way, the five layers of a performance, the two seams,
  how a consumer reads core, and the PAL/NTSC correction. Read it before restructuring a library, adding one, or drawing a new
  boundary — not for a routine edit.
- [`docs/live-sid-proof.md`](./docs/live-sid-proof.md) — the manual timing proof and the packaged-build
  check for Live SID on a TeensyROM. Follow it when a change moves timing, the release path or the
  packaging, not for a routine edit.
- Upstream context lives in the `DJ-LIBRARY` and `ASID-DJ` planning documents outside this repo.
