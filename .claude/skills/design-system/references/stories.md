# Stories

A story is a page in the workbench and a test in CI. Files sit beside the component:
`src/components/atoms/<name>/<Name>.stories.svelte`, which is what the workbench's glob matches.

## The shape (Svelte CSF)

```svelte
<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import Button from './Button.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Button',
    component: Button,
    args: { onclick: fn() },
  });
</script>

<Story
  name="Default"
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
    await expect(args.onclick).toHaveBeenCalledTimes(1);
  }}
>
  {#snippet template(args)}
    <Button {...args}>Save</Button>
  {/snippet}
</Story>
```

- `defineMeta` comes from `@storybook/svelte-vite`; Svelte CSF is built in, and the separate addon
  refuses to load.
- One `<Story>` per variant and per state, never a gallery of them in one. A component that takes
  children renders them in a `template` snippet; a shared snippet at the top of the file serves
  several stories (`template={frame}`), each setting its own variant or state in `args`.
- `title` is `Atoms/<Name>`, `Molecules/<Name>`, `Organisms/<Name>` or `Templates/<Name>`, matching the
  level. Files sit in `src/components/<level>/<name>/`.
- Stories take their styles from the design system only. No `<style>` for looks; a layout helper must
  use tokens and sit in `@layer components`.

## `play`

- `canvas` queries the story; `userEvent`, `expect`, `fn`, `waitFor` come from `storybook/test`.
  Query by role and accessible name, as a user finds things.
- Cover keyboard behavior (`userEvent.tab()`, `userEvent.keyboard('{Escape}')`) and the effect on the
  DOM or on a `fn()` callback. Skip pixel snapshots and class or CSS-value assertions; the one exception is a contract that lives only in CSS, such as `TopBar`'s drag region.
- Events are synthetic: they cannot open a native `<select>` picker or arrow through it. Use
  `selectOptions` and assert focus.
- A synthetic key press never reaches the browser's own handling, so `{Escape}` does not close a native
  `<dialog>`. Dispatch the `cancel` event the browser would raise: `dialog.dispatchEvent(new Event('cancel',
{ cancelable: true }))`.
- State a story needs (an `open` flag, a size) lives in the story file's instance `<script>`, one
  variable per story; the template passes it in and updates it from the component's callbacks.
- A layout story gives its component a stage sized from tokens (`--size-dialog-w`, `--size-list-max`);
  the container-query stories pick a stage on either side of the `compact` size.
- A tooltip or other popover lives in the top layer; find it with `canvasElement.querySelector`, not a
  role query, while it is hidden.

## The accessibility check

`preview.ts` sets `parameters.a11y.test = 'error'`, so any axe violation fails the story's test,
including color contrast. The suite runs in the Dark theme, the toolbar default, and in no other:
no story sets a theme (no `globals={{ theme }}`, no "(light)" copy), since the toolbar switches
every story. Theme readability is tested once, in `src/styling/theming/index.spec.ts`, on the pairs
listed under Contrast in `tokens.md`. Do not turn the check off for a story to make it pass; fix the
component. A control that needs a name from outside (a `TextField`) gets `aria-label` in the story's
args or a `Label`.
