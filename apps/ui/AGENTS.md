# ui (Live SID)

Live SID's renderer: a Svelte 5 app over the framework-free app core (`@live-sid/core`) and the
design system's components. It owns the shell (top bar, views, the Browser, Track Strip and
Developer panels), Session View, the key map's wiring, theming and zoom, and the settings dialog. It
holds no model of its own: core is the authority, and persistence is a process behind a message link.

## How it works

- `src/main.ts` creates the core, wires the bridge, the keyboard, the chrome and the native-feel
  suppression, and mounts `App`. `src/app/App.svelte` is the only file that touches core.
- `src/app/bridge.ts` reads `window.liveSid` (declared there once) and receives the ports the shell
  delivers as `{ liveSidPort }` window messages.
- `src/app/core-state.svelte.ts` is the runes adapter. `snapshot` is `$state.raw`; `activity` and
  `timing` are separate, so the high-rate streams never re-render the app.
- `src/shell/`, `src/browser/`, `src/settings/` and `src/developer/` are presentational compositions: props and callbacks,
  never core. Each has stories, run by `apps/storybook`.
- `src/session/` is Session View: a controller over `core.session`, which `App.svelte` hands it, draws
  its parts in the kit's `CellGrid`. `fixtures/` runs the real app core over a scripted storage and
  playback, for stories and tests.
- `src/app/dev-hook.ts` puts `globalThis.__liveSidDev` on the page, only when the shell reports
  `production === false`: it reads the app for an agent and drives what CDP cannot, such as adding a
  folder without the OS picker.

## Conventions

- **Compositions never import the core object**, only its types, constants and pure rules. `App.svelte`
  maps snapshot to props and callbacks to core calls; the player card's mapping is the pure
  `src/developer/player-card.ts`.
- **The Browser is titled "Library" on screen.** The code keeps `browser` (`browserOpen`, the
  `browser/` folder); the panel nested inside it is "Browse".
- **The Browser's collection state is one controller**, `src/browser/collection-view.svelte.ts`
  (search, table pages, sort, open files, with the tree it holds in `collection-tree.svelte.ts`).
  `App.svelte` hands it `AppCore`'s queries as callbacks, so neither it nor the compositions import
  core's state.
- **The search box sits in the Library's header; `TunePane` is everything beside the tree.** Ctrl+F
  goes through core: it opens a folded Library and moves `AppSnapshot.searchFocus`, and `App.svelte`
  focuses the box when that number changes.
- **In the Library, Right and Left move between the tree and the table.** Tab switches views, so these
  are the keyboard's way across: `App.svelte` wires each side's `onleave` to the other's way in. Enter
  opens and closes in the tree; in the table it places the tune, and `+` and `-` open and close.
- **Space is the transport's, never a button's.** Wherever no text is typed, `keyboard.ts` takes it
  before the focused element does, as it takes Enter, `+` and `-` on the table's rows. `TreeGrid`
  leaves a key the map has taken alone; the kit's `Tree` does not, so Space on a node also opens or
  closes it.
- **Every tree and table question on its way carries the same search.** Storage gives a search up as
  soon as a question with another text arrives, so a new question must use the controller's current
  search and drop the replies to the old one.
- **The renderer persists nothing.** `localStorage`, `sessionStorage` and `indexedDB` are lint errors.
- **In settings, Escape belongs to the dialog.** `keyboard.ts` drops the map's `settings.close`
  binding; the dialog's native `cancel` closes settings. A picker or tooltip open inside consumes its
  own Escape first, as the search box does while it holds text.
- **`data-area` decides where keys go.** `keyboard.ts` reads the nearest one around what has focus
  (`grid`, `tunes`), and nothing else decides. Give an area the attribute; do not handle the map's keys
  in a component.
- **What the grid draws keeps its identity.** `clipFace` and its fellows build a new object each time,
  so the session view hands back the last one while it is equal. Otherwise every cell redraws on every
  snapshot.
- **A moving value goes to a painter, never a prop.** Position, time and lap reach the parts as `Live`
  values from `session/motion.ts`.
- **Svelte 5 runes, and nothing older**, and the design system's component conventions: callback
  props, snippets, no inline `style` attribute, every rule in `@layer components`, semantic tokens only.
  The `design-system` skill holds the rules; `svelte-autofixer` must report nothing on every `.svelte`
  file (`pnpm lint` runs it).
- Relative imports carry `.js` for `.ts` and `.svelte` for components.

## Hazards

- **Under a shell, nothing renders and no theme is applied until storage has answered.** The window
  shows the background main read from the stored theme until then; applying the default theme first
  would flash it. With no bridge (a browser, Storybook) the app renders defaults at once.
- **Core ignores saves before it has loaded.** A key press before `loaded` is overwritten by the load.
- **Runes in a Node test need the client build.** `vitest.environment.ts` makes tests transform as the
  client; without it `$effect.root` silently runs nothing and a test passes without asserting.
- **The kit's barrel does not load in Node**, as it compiles every component. A Node test of a module
  that takes a function from `@live-sid/design-system` stands that function's own module in with
  `vi.mock`.
- **Node refs go back to storage exactly as `tree` returned them.** Never build a path or bucket id
  in the renderer; the controller keys nodes by `nodeKey` and looks the ref up.
- **The table never holds the whole list and never sorts.** It keeps a few pages of 200 and asks
  `core.rows` for every order; sorting in the renderer would be wrong past the first page.
- **The page's CSP is `style-src 'self'`.** Themes arrive through a constructable stylesheet and a
  changing value as a custom property; an inline `<style>` or `style` attribute is blocked.

## When a change here ripples

- **Changed `data-area`, `data-control` or a part's accessible names?** `keyboard.ts`, the end-to-end
  specs in `apps/desktop/e2e/` and the measuring tools in `apps/desktop/tooling/` and
  `apps/storybook/tooling/` find things by them, and break with no compile error.
- **Moved or renamed a story file, or changed the `*.stories.svelte` naming?** The workbench's glob
  (`apps/storybook/.storybook/main.ts`) finds them: stories vanish with no error. Run
  `pnpm --filter @live-sid/storybook test`.
- **Changed the `{ liveSidPort }` window message, or how `setChrome` and `setZoomFactor` are used?**
  The preload posts that message and main applies the chrome (`apps/desktop`); a mismatch leaves
  the page with no storage or a window of the wrong color, and nothing fails to compile. Detail:
  [`apps/desktop/AGENTS.md`](../desktop/AGENTS.md).
- **Changed what `dist/` holds or its base?** Main serves `dist/index.html` over `app://`; the build
  is relative (`base: './'`) and its CSS is extracted to files.
- **Renamed `__liveSidDev` or one of its members?** `.claude/skills/dev-app/scripts/timing.mjs`
  (`timing()`), the end-to-end specs in `apps/desktop/e2e/` and
  [`docs/live-sid-browser-performance.md`](../../docs/live-sid-browser-performance.md) call them on the
  running page, and break with no compile error.
- **Changed the search box, `SEARCH_PAUSE_MS`, `TunePane`'s status or `.pane`, or the tree's or
  table's markup?** `apps/desktop/tooling/measure-browser.mjs` reads them off the running page (the
  pause off the source) and runs only by hand, so it breaks unnoticed. Run it, with `--only search` too.
- **Changed the top bar's height, or the theme's `window` colors?** Main reads the same data for the
  first paint; `chrome.ts` must keep sending the same values. Detail:
  [`apps/design-system/AGENTS.md`](../design-system/AGENTS.md).

- **Changed `LiveSidDev.session`, or what `Session` offers?** The measuring tool and the end-to-end
  specs in `apps/desktop/` drive the session through it on the running page, and break with no compile
  error.

## Commands

```
pnpm --filter @live-sid/ui dev
pnpm --filter @live-sid/ui build
pnpm --filter @live-sid/ui test
pnpm --filter @live-sid/ui typecheck
pnpm --filter @live-sid/desktop test:e2e
```

`test:e2e` runs the built app: build `@live-sid/ui` and `@live-sid/desktop` first.

## Svelte's instructions block

From Svelte's MCP documentation (<https://github.com/sveltejs/ai-tools>, MIT). The server is
configured by the root `.mcp.json`.

You are able to use the Svelte MCP server, where you have access to comprehensive Svelte 5 and
SvelteKit documentation. Here's how to use the available tools effectively:

### Available Svelte MCP Tools

1. **list-sections**: use this FIRST to discover all available documentation sections. It returns a
   structured list with titles, use_cases, and paths. When asked about Svelte or SvelteKit topics,
   ALWAYS use this tool at the start of the chat to find relevant sections.
2. **get-documentation**: retrieves full documentation content for specific sections. Accepts single
   or multiple sections. After calling the list-sections tool, you MUST analyze the returned
   documentation sections (especially the use_cases field) and then use the get-documentation tool
   to fetch ALL documentation sections that are relevant for the user's task.
3. **svelte-autofixer**: analyzes Svelte code and returns issues and suggestions. You MUST use this
   tool whenever writing Svelte code before sending it to the user. Keep calling it until no issues
   or suggestions are returned.
4. **playground-link**: generates a Svelte Playground link with the provided code. After completing
   the code, ask the user if they want a playground link. Only call this tool after user
   confirmation and NEVER if code was written to files in their project.

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map.
- [`apps/core/AGENTS.md`](../core/AGENTS.md) — the model, the key map and `ShellBridge`.
- [`apps/design-system/AGENTS.md`](../design-system/AGENTS.md) — the components and tokens.
- [`apps/desktop/AGENTS.md`](../desktop/AGENTS.md) — the shell that loads this page.
