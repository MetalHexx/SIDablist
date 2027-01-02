# storybook (Live SID)

The workbench for the design system and the UI: every story under `apps/design-system` and `apps/ui` is both a page to look at
and a test that runs in headless Chromium with its `play` function and the accessibility check. It
owns the Storybook and Vitest configuration and nothing a component looks like.

## How it works

- `.storybook/main.ts` — the story globs, `../../design-system/src/**/*.stories.svelte` and
  `../../ui/src/**/*.stories.svelte`, and the addons (`a11y`, `vitest`). Svelte CSF is built into Storybook 11's Svelte framework: there is no
  `addon-svelte-csf`, and `defineMeta` comes from `@storybook/svelte-vite`.
- `.storybook/preview.ts` — imports the design system's `styles.css`, adds the Dark/Light `theme`
  toolbar global and applies it with the app's own `applyTheme`, and sets `a11y.test = 'error'`.
- `tooling/compare-blueprint.mjs` — run by hand: sets Session View's four stories beside the blueprint
  they were designed from, measures their parts and exits 1 on a difference it does not list as
  meant. It starts a Storybook of its own. The record of the comparison, and how to run it, is
  [`docs/live-sid-session-check.md`](../../docs/live-sid-session-check.md).
- `vite.config.ts` — the Svelte plugin; `vitest.config.ts` merges it with the Storybook test plugin
  and the Playwright Chromium browser. `@storybook/addon-vitest` applies the preview's annotations
  itself, so there is no setup file.

## Conventions

- No workbench CSS dresses a component: the preview loads the design system's styles and nothing else.
- The suite runs with the toolbar's default theme (Dark). No story sets a theme: no
  `globals={{ theme }}` and no "(light)" copy, since the toolbar switches every story. Theme
  contrast is tested in the design system, in `src/styling/theming/index.spec.ts`.
- How to write a story, and the rules a component follows: the `design-system` skill
  ([`.claude/skills/design-system/SKILL.md`](../../.claude/skills/design-system/SKILL.md)).

## Hazards

- **One Vitest version in the workspace.** `vitest`, `@vitest/browser` and `@vitest/browser-playwright`
  must resolve to the same version, and Vitest refuses a mix. They are pinned exactly here; raise all
  three together and check `pnpm-lock.yaml` still holds one version of each.
- **Stories import `@storybook/svelte-vite` and `storybook/test` from inside `apps/design-system`**,
  so that package lists both as dev dependencies; pnpm will not resolve them otherwise.
- **The browser is a download.** `pnpm --filter @live-sid/storybook exec playwright install chromium`
  once per Playwright version; CI does it before Test.
- **Synthetic events do not open native widgets.** `userEvent` cannot open a `<select>` picker or
  move its value with arrow keys; test it with `selectOptions` and focus.

## When a change here ripples

- **Changed `applyTheme`, the `styles.css` export or story file naming in `apps/design-system`?** The
  preview and the story glob read them: stories render unstyled or are not found, with no compile
  error. Run `pnpm --filter @live-sid/storybook test`.
- **Renamed a Session view story (`Fresh`, `Mix`, `Long`, `No device`) or its title, or changed a
  part's role, accessible name, `data-control` or the cell grid's `data-grid-*` markup?**
  `tooling/compare-blueprint.mjs` finds stories by id and parts by those, runs only by hand, and so
  breaks unnoticed. Run it.
- **Changed the story glob?** Keep one glob per source (`apps/design-system`, `apps/ui`).
- **Changed a theme token?** The story run checks contrast in Dark only, so a green run says nothing
  about Light. Run `pnpm --filter @live-sid/design-system test` too: its theme spec checks the text
  pairs it lists in every theme.

## Commands

```
pnpm --filter @live-sid/storybook storybook
pnpm --filter @live-sid/storybook build-storybook
pnpm --filter @live-sid/storybook test
pnpm --filter @live-sid/storybook typecheck
```
