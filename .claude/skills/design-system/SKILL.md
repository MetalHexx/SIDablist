---
name: design-system
description: The rules for writing or changing a component in apps/design-system, and its stories. Load this before creating or editing any .svelte file or story under apps/design-system, adding a token or theme, or touching the workbench (apps/storybook).
user-invocable: false
---

# Writing design-system components

The package's `AGENTS.md` says what it owns and what bites; this says how to build in it. Detail is in
`references/`: `tokens.md` (token names and tiers, adding a theme), `stories.md` (the story shape,
`play`, the accessibility check), `keyboard.md` (each widget's pattern and keys).

## Rules, every time

- **The kit stays generic.** It knows nothing of Live SID, SID, MIDI or a deck. Atomic levels (atoms,
  molecules, organisms, templates): a component imports only from its own level or below.
- **Native platform first.** Reach for the element that already does the job (`<button>`,
  `<select>`, `<dialog>`, `<output>`, the Popover API, CSS anchor positioning) before ARIA on a
  `<div>`, and before script.
- **Each widget follows its W3C ARIA Authoring Practices pattern**: the roles, states, names and keys
  it names. Record the pattern and keys in `references/keyboard.md`.
- **The shadcn look at desktop density.** The look is shadcn's (radius, borders, the muted palette,
  soft shadows); the size is Ableton-dense, from the `--size-*` tokens.
- **Bits UI and shadcn-svelte are for reading only.** Never install or paste them.
- **Semantic tokens only, never raw values.** `--foreground`, `--space-3`, `--radius-md`; no `--p-*`,
  hex, named color, `rgb()`, `color-mix()`, or `px`/`rem`/`em`/`pt`/`ms`/`s`. A missing value is a new
  token in `src/styling/css/tokens.css`, not a literal. Every color comes from the theme.
- **Component styles go inside `@layer components`.** No `:global`, no `!important`.
- **A changing value goes in as a custom property** (`style:--panel-size={size}`); no `style`
  attribute.
- **No `title` attribute.** Tooltips come from the design system's `Tooltip` (or `IconButton`'s
  `tooltip`), never the browser's.
- **A hidden panel stays mounted.** Folding hides its content with `hidden`; it never destroys or
  rebuilds it, because the app puts live views and canvas content there. Anything that folds, tabs or
  switches views follows the same rule.
- **Templates never assume a window size.** They size from their container: grid tracks, container
  queries at the named sizes (`compact`, `medium`, `wide`), and `min-*: 0` so a region shrinks rather
  than forcing the window. No `vw`, `vh` or window `@media` for layout.
- **Drag regions live only in `TopBar`.** `-webkit-app-region` is set there and nowhere else; no other
  component makes part of the window draggable.
- **Every component has stories covering its states**, with `play` for interaction and keyboard
  behavior, and they pass the accessibility check in the Dark theme. No story means no test.
- **One story per variant and per state.** Never show several variants or states of a component in
  one story. A sheet of the icon set is a catalogue, not variants, and a list whose rows are in
  different states is one state of that list.
- **No story sets a theme.** No `globals={{ theme }}` and no "(light)" copy: the toolbar switches
  every story, and theme readability is tested once, in `src/styling/theming/index.spec.ts`.
- **Run `svelte-autofixer` on every `.svelte` file** until it reports nothing; `pnpm lint` fails
  otherwise. Svelte 5 runes only; callback props and snippets, not events and slots.

## Checks

```
pnpm --filter @live-sid/storybook test       # every story, in Chromium, with axe in Dark
pnpm --filter @live-sid/design-system test   # theme contrast, every theme
pnpm --filter @live-sid/design-system typecheck
pnpm lint
```
