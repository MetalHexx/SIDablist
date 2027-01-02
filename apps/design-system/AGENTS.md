# @live-sid/design-system

A generic component kit that knows nothing of the app: the tokens, the themes, the closed global
style set and the Svelte components built on them. Private, and consumed as source by Vite apps
(`apps/ui`, Storybook), so there is no build step.

> How to build a component here (atomic levels, the native platform first, the shadcn look, the
> token rules, stories and the accessibility check) lives in the `design-system` skill:
> [`.claude/skills/design-system/SKILL.md`](../../.claude/skills/design-system/SKILL.md). Load it
> before writing or changing a component.

## How it works

- `src/styling/tokens/`: tier one. `palette.json` is the raw palette; `breakpoints.json` and
  `sizes.json` are data that CSS, TypeScript and Electron main all read.
- `src/styling/themes/`: tier two. One JSON file per theme assigns every semantic token a palette
  name or a `{ mix, percent }`. Themes are data: a new theme needs no component change.
- `src/styling/theming/`: the one validator (`parseTheme`) and everything that turns a theme into CSS
  (`themeCss`, `applyTheme`), canvas colors (`readThemeColors`) or Electron hex (`windowColors`).
- `src/styling/css/`: the closed global set, `index.css` ordering the layers `reset, tokens, base,
components`.
- `src/components/<level>/<name>/` (`atoms`, `molecules`, `organisms`, `templates`): a
  `<Name>.svelte` and its `<Name>.stories.svelte`; the stories are the tests, run by
  `apps/storybook`. `src/index.ts` exports each component.
- `stylelint/`: the local stylelint plugin; the config that applies it is the root
  `stylelint.config.mjs`, which covers every Svelte package.

## Conventions

- **Atomic levels.** Every component sits at one level (atoms, molecules, organisms, templates) and
  imports only from levels below it.
- **Semantic tokens only.** A component names `--foreground`, `--space-3`, `--radius-md`; never a
  `--p-*` primitive and never a raw hex, named color or color function (`rgb()`, `lab()`, `color()`,
  `color-mix()`, `light-dark()` and the rest). The only units it may write are `%`, `fr` and `deg`,
  so no `px`, `rem`, `ms` or `vh`. Stylelint refuses them. A disable must say why.
- **Layers.** Every rule in a `.svelte` `<style>` sits inside `@layer components { }`: an unlayered
  rule would beat every layer. No `:global`, no `!important`.
- **The global set is closed**: `reset.css`, `tokens.css`, `base.css` and `utilities.css`, which
  holds `.visually-hidden` only. Adding to it is a decision, not a convenience.
- **Container queries, not window queries.** `@container` lengths come from `breakpoints.json`
  alone (`compact` 480, `medium` 720, `wide` 1024). A window `@media` is allowed only for
  `prefers-reduced-motion`, `prefers-contrast` and `forced-colors`.
- **No inline style.** A changing value goes in as a custom property: `style:--panel-size={size}`.
  A `style` attribute or any other `style:` directive fails lint, and a strict `style-src 'self'`
  stays workable.
- **Panel sizes are not tokens.** They live in the app core (`PANEL_LIMITS`, `DEFAULT_LAYOUT.sizes`)
  and reach Panel as `min`, `max` and `size` props; a CSS copy would drift from the script's.
- **`--size-traffic-inset`** is the strip macOS's traffic lights take at the start of `TopBar`. It is
  `0px` by default and `88px` under `:root[data-platform='mac'][data-frame='custom']` in
  `tokens.css`; the app sets those two attributes on the document (`apps/ui/src/main.ts`).
- **Heights that script computes with have a data twin.** `--size-titlebar`, `--size-tree-row`,
  `--size-grid-row` and `--size-cell-row` in `tokens.css` equal `topBarHeightPx`, `treeRowHeightPx`,
  `gridRowHeightPx` and `cellRowHeightPx` in `sizes.json`; `css/tokens.spec.ts` holds them together.
- **An icon takes its size from `--icon-size`.** A component that draws a smaller or larger icon sets
  that property on what holds it; it never reaches into `Icon`.
- **No component-library dependency.** Bits UI and shadcn-svelte are read, never installed or
  pasted. A chunk ever copied verbatim keeps its MIT notice.
- **Svelte 5 runes, and nothing older.** `$props()`, `$state`, `$derived`, `$effect` sparingly,
  `$bindable()` for two-way props. Callback props (`onclick`), not `createEventDispatcher`;
  snippets (`{@render children?.()}`), not slots; never `export let`, `$:` or `on:click`.
  `<script lang="ts">`, and `<svelte:window>` or `<svelte:document>` for global listeners.
- **Relative imports.** `.ts` imports carry `.js` and `.svelte` imports carry `.svelte`, as the
  root rule has it.
- **Run `svelte-autofixer` on every `.svelte` file you write**, until it reports nothing. `pnpm
lint` runs it over every `.svelte` file under `apps/` (`scripts/svelte-autofix-check.mjs`): the
  CLI always exits 0 and prints a JS-formatted object, so the script passes a file only on the exact
  clean result. The `svelte-core-bestpractices` skill is vendored under `.claude/skills/`.

### Svelte's instructions block

From Svelte's MCP documentation (<https://github.com/sveltejs/ai-tools>, MIT), here only: the
libraries never see it, and `apps/ui` carries it too ([`apps/ui/AGENTS.md`](../ui/AGENTS.md)). The
server is configured by the root `.mcp.json`.

You are able to use the Svelte MCP server, where you have access to comprehensive Svelte 5 and
SvelteKit documentation. Here's how to use the available tools effectively:

#### Available Svelte MCP Tools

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

## Hazards

- A theme file that misses a semantic token, names a color outside the palette, or gives `window` a
  mix fails `parseTheme` when the module loads, so the whole kit fails to import rather than render
  a wrong color.
- Electron needs hex, which is why `window` takes plain palette names. The package root re-exports
  `.svelte` files and `./theming` is TypeScript source that needs the DOM, so compiled Electron main
  (`apps/desktop`) reads only `./themes/*.json` and `./tokens/*.json` (`palette.json` and
  `sizes.json`) and does its own tiny lookup. It never imports `.` or `./theming`.

- **A scoped style also matches a nested instance of the same component.** A descendant selector in
  `Panel` once styled the panel inside it: a stray scrollbar, and the inner grip on the wrong side.
  Where a component can hold another of itself, select with `>`.
- **A popover is anchored by its source.** `showPopover({ source })` is what `position-area` measures
  from; the `anchor` attribute does nothing, and the popover lands in the window's corner.
- **What is drawn hundreds of times, or moves every frame, is measured in the app,** with
  `apps/desktop/tooling/measure-session.mjs`. Each of these has cost a full session grid its frames:
  an animation started anew for every event (they pile up until collected, and every style
  recalculation walks them); a transform or opacity animated on an element that repeats (a recomposite
  of the window each frame, or a layer each); a state on a container styling its descendants
  (`:focus-within .x` restyles every one); a row that is a stacking context before one that sticks
  (a layer for every row after it); and a keyed `each` that reuses its elements in another order
  (Svelte moves them all).

## When a change here ripples

- **Changed a tree or grid row height?** `Tree` and `TreeGrid` window their rows from the figure in
  `sizes.json`, so a CSS-only change leaves gaps or overlaps as the list scrolls. Change the token and
  its twin together and run the package's tests. The same holds for any row that is not an item, such
  as `Tree`'s separator with or without a heading: it must be exactly one row high.
- **Changed how many swatches there are, or their order (`styling/tokens/swatches.ts`)?** A set
  stores a color as a place among them, and `apps/core` states their number and hues itself
  (`set/defaults.ts`), so stored colors change or point at nothing. Change both and run
  `pnpm --filter @live-sid/ui test`, whose `session/color-count.test.ts` holds the counts together.
  Detail: [`apps/core/AGENTS.md`](../core/AGENTS.md).
- **Renamed or removed a token?** Every component and `apps/ui` names tokens as plain strings, so
  nothing fails to compile and the value silently falls back to nothing. Run `pnpm lint` and the
  package's tests.
- **Added a name to `SEMANTIC_COLOR_TOKENS`?** Every theme JSON must assign it or `parseTheme`
  throws on import. Add it to each file in `src/styling/themes/`.
- **Added a stylelint rule or an exemption?** The one root `stylelint.config.mjs` covers every
  Svelte package, so a loosened rule loosens it for `apps/ui` too. Change the rule there and update
  the Conventions above.

- **Renamed `applyTheme`, the `styles.css` export or the `*.stories.svelte` naming?** The workbench
  (`apps/storybook`) reads all three: its preview applies themes through `applyTheme` and imports
  `styles.css`, and its story glob matches `*.stories.svelte`. Nothing fails to compile; stories
  render unstyled or vanish. Run `pnpm --filter @live-sid/storybook test`.
- **Changed a theme color?** A contrast failure fails CI: `src/styling/theming/index.spec.ts` checks
  the text pairs it lists in every theme, and story tests run axe in Dark only. A pair the spec does
  not list goes untested in Light: add it there, or check it with the workbench's theme toolbar.

- **Changed a theme's `window` block, added a theme file, or changed `topBarHeightPx` in
  `sizes.json`?** `apps/desktop/src/theme.ts` imports each theme's JSON by name and reads
  `topBarHeightPx` for the window's first height, so a new theme falls back to Dark's window colors
  until it is listed there, and a new height must still equal `--size-titlebar`. Detail:
  [`apps/desktop/AGENTS.md`](../desktop/AGENTS.md).

## Commands

```
pnpm --filter @live-sid/design-system test
pnpm --filter @live-sid/design-system typecheck
pnpm --filter @live-sid/storybook test
pnpm lint
```
