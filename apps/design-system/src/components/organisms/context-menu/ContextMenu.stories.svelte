<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fireEvent, fn, userEvent, waitFor } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import Button from '../../atoms/button/Button.svelte';
  import TextField from '../../atoms/text-field/TextField.svelte';
  import ContextMenu, { type MenuEntry } from './ContextMenu.svelte';

  const plain: readonly MenuEntry[] = [
    { kind: 'item', id: 'rename', label: 'Rename' },
    { kind: 'item', id: 'duplicate', label: 'Duplicate' },
    { kind: 'separator' },
    { kind: 'item', id: 'remove', label: 'Remove' },
  ];

  const edits: readonly MenuEntry[] = [
    { kind: 'item', id: 'copy', label: 'Copy', shortcut: 'Ctrl+C' },
    { kind: 'item', id: 'cut', label: 'Cut', shortcut: 'Ctrl+X' },
    { kind: 'item', id: 'paste', label: 'Paste', shortcut: 'Ctrl+V' },
  ];

  const gaps: readonly MenuEntry[] = [
    { kind: 'item', id: 'copy', label: 'Copy', disabled: true },
    { kind: 'item', id: 'cut', label: 'Cut' },
    { kind: 'item', id: 'clear', label: 'Clear', disabled: true },
    { kind: 'item', id: 'paste', label: 'Paste' },
    { kind: 'item', id: 'remove', label: 'Remove', disabled: true },
  ];

  const coloured: readonly MenuEntry[] = [
    { kind: 'item', id: 'rename', label: 'Rename' },
    { kind: 'item', id: 'remove', label: 'Remove' },
    { kind: 'separator' },
    { kind: 'swatches', id: 'colour', label: 'Colour', value: 2 },
  ];

  const { Story } = defineMeta({
    title: 'Organisms/ContextMenu',
    component: ContextMenu,
    args: { label: 'Row actions', entries: plain, onselect: fn(), onclose: fn() },
  });

  type Canvas = {
    getByRole: (role: string, options?: { name: string }) => HTMLElement;
    queryByRole: (role: string) => HTMLElement | null;
  };

  /** Right-clicks the row, which takes focus first, as a press on it would. */
  async function rightClick(canvas: Canvas, x = 40, y = 40) {
    const row = canvas.getByRole('button', { name: 'Row' });
    row.focus();
    await fireEvent.contextMenu(row, { clientX: x, clientY: y });
    const menu = canvas.getByRole('menu', { name: 'Row actions' });
    return { row, menu };
  }

  /** Opens the menu on the row with the keyboard. */
  async function keyOpen(canvas: Canvas) {
    const row = canvas.getByRole('button', { name: 'Row' });
    row.focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    const menu = canvas.getByRole('menu', { name: 'Row actions' });
    return { row, menu };
  }

  async function expectInsideWindow(menu: HTMLElement) {
    const view = menu.ownerDocument.documentElement;
    const box = menu.getBoundingClientRect();
    await expect(box.width).toBeGreaterThan(0);
    await expect(box.left).toBeGreaterThan(0);
    await expect(box.top).toBeGreaterThan(0);
    await expect(box.right).toBeLessThan(view.clientWidth);
    await expect(box.bottom).toBeLessThan(view.clientHeight);
  }
</script>

<script lang="ts">
  type At = ComponentProps<typeof ContextMenu>['at'];

  /** Where each story's menu is open; none while it is closed. */
  let opened = $state.raw<Record<string, At | null>>({});
  let renaming = $state(false);

  const focusField: Attachment<HTMLElement> = (node) => node.querySelector('input')?.focus();
</script>

{#snippet stage(args: ComponentProps<typeof ContextMenu>, context: { name: string })}
  <Button
    oncontextmenu={(event) => {
      event.preventDefault();
      opened = { ...opened, [context.name]: { x: event.clientX, y: event.clientY } };
    }}
    onkeydown={(event) => {
      if (event.key !== 'F10' || !event.shiftKey) return;
      event.preventDefault();
      opened = { ...opened, [context.name]: event.currentTarget };
    }}
  >
    Row
  </Button>
  {#if renaming}
    <span {@attach focusField}><TextField aria-label="Name" value="Row" /></span>
  {/if}
  {#if opened[context.name]}
    <ContextMenu
      label={args.label}
      entries={args.entries}
      at={opened[context.name] as At}
      onselect={(id, place) => {
        if (place === undefined) args.onselect(id);
        else args.onselect(id, place);
        if (id === 'rename') renaming = true;
      }}
      onclose={() => {
        args.onclose();
        opened = { ...opened, [context.name]: null };
      }}
    />
  {/if}
{/snippet}

<Story
  name="At the pointer"
  template={stage}
  play={async ({ canvas, args }) => {
    const { row, menu } = await rightClick(canvas);
    const item = (name: string) => canvas.getByRole('menuitem', { name });
    await expect(menu).toHaveFocus();
    await expectInsideWindow(menu);

    for (const [key, name] of [
      ['{ArrowDown}', 'Rename'],
      ['{ArrowDown}', 'Duplicate'],
      ['{ArrowDown}', 'Remove'],
      ['{ArrowDown}', 'Rename'],
      ['{ArrowUp}', 'Remove'],
      ['{Home}', 'Rename'],
      ['{End}', 'Remove'],
    ]) {
      await userEvent.keyboard(key);
      await expect(item(name)).toHaveFocus();
    }
    await userEvent.hover(item('Duplicate'));
    await expect(item('Duplicate')).toHaveFocus();

    await userEvent.click(item('Duplicate'));
    await expect(args.onselect).toHaveBeenCalledWith('duplicate');
    await waitFor(() => expect(canvas.queryByRole('menu')).toBeNull());
    await expect(row).toHaveFocus();
  }}
/>

<Story
  name="From a key"
  template={stage}
  play={async ({ canvas, args }) => {
    const { row, menu } = await keyOpen(canvas);
    await expect(canvas.getByRole('menuitem', { name: 'Rename' })).toHaveFocus();
    await expectInsideWindow(menu);
    await expect(menu.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      row.getBoundingClientRect().bottom,
    );

    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect(args.onselect).toHaveBeenCalledWith('duplicate');
    await expect(args.onclose).toHaveBeenCalledTimes(1);
    const [closed] = (args.onclose as ReturnType<typeof fn>).mock.invocationCallOrder;
    const [chosen] = (args.onselect as ReturnType<typeof fn>).mock.invocationCallOrder;
    await expect(closed).toBeLessThan(chosen);
    await waitFor(() => expect(canvas.queryByRole('menu')).toBeNull());
    await expect(row).toHaveFocus();

    await keyOpen(canvas);
    await userEvent.keyboard('{End} ');
    await expect(args.onselect).toHaveBeenLastCalledWith('remove');
    await waitFor(() => expect(canvas.queryByRole('menu')).toBeNull());
    await expect(row).toHaveFocus();

    await keyOpen(canvas);
    await userEvent.tab();
    await waitFor(() => expect(canvas.queryByRole('menu')).toBeNull());
    await expect(row).toHaveFocus();
  }}
/>

<Story
  name="With shortcuts"
  args={{ entries: edits }}
  template={stage}
  play={async ({ canvas }) => {
    await keyOpen(canvas);
    const cut = canvas.getByRole('menuitem', { name: 'Cut' });
    await expect(cut).toHaveTextContent('Ctrl+X');
  }}
/>

<Story
  name="With a disabled item"
  args={{ entries: gaps }}
  template={stage}
  play={async ({ canvas, args }) => {
    await keyOpen(canvas);
    const cut = canvas.getByRole('menuitem', { name: 'Cut' });
    const paste = canvas.getByRole('menuitem', { name: 'Paste' });
    const clear = canvas.getByRole('menuitem', { name: 'Clear' });
    await expect(clear).toBeDisabled();
    await expect(cut).toHaveFocus();
    for (const [key, next] of [
      ['{ArrowDown}', paste],
      ['{ArrowDown}', cut],
      ['{ArrowUp}', paste],
      ['{Home}', cut],
      ['{End}', paste],
      ['c', cut],
      ['c', cut],
    ] as const) {
      await userEvent.keyboard(key);
      await expect(next).toHaveFocus();
    }
    await userEvent.hover(clear);
    await expect(cut).toHaveFocus();
    clear.click();
    await expect(args.onselect).not.toHaveBeenCalled();
    await expect(args.onclose).not.toHaveBeenCalled();
  }}
/>

<Story
  name="With swatches"
  args={{ entries: coloured }}
  template={stage}
  play={async ({ canvas, args }) => {
    const { row, menu } = await rightClick(canvas);
    const item = (name: string) => canvas.getByRole('menuitem', { name });
    const swatch = (name: string) => canvas.getByRole('menuitemradio', { name });
    await expectInsideWindow(menu);

    await userEvent.keyboard('{End}{ArrowDown}');
    await expect(swatch('Amber 1')).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    await expect(item('Remove')).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}');
    await expect(swatch('Amber 5')).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    await expect(item('Rename')).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    await expect(swatch('Amber 1')).toHaveFocus();

    await userEvent.keyboard('{ArrowRight}{Enter}');
    await expect(args.onselect).toHaveBeenCalledTimes(1);
    await expect(args.onselect).toHaveBeenCalledWith('colour', 3);
    await expect(args.onclose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(canvas.queryByRole('menu')).toBeNull());
    await expect(row).toHaveFocus();

    await rightClick(canvas);
    await userEvent.keyboard('{ArrowUp}');
    await expect(swatch('Amber 1')).toHaveFocus();
  }}
/>

<Story
  name="A letter"
  args={{ entries: edits }}
  template={stage}
  play={async ({ canvas }) => {
    const heard = fn();
    const listen = (event: KeyboardEvent) => heard(event.key);
    await rightClick(canvas);
    window.addEventListener('keydown', listen);
    try {
      for (const [key, name] of [
        ['c', 'Copy'],
        ['c', 'Cut'],
        ['c', 'Copy'],
        ['p', 'Paste'],
        ['C', 'Copy'],
        ['z', 'Copy'],
      ]) {
        await userEvent.keyboard(key);
        await expect(canvas.getByRole('menuitem', { name })).toHaveFocus();
      }
      await expect(heard).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', listen);
    }
  }}
/>

<Story
  name="Kept inside the window"
  args={{ entries: coloured }}
  template={stage}
  play={async ({ canvas }) => {
    const view = document.documentElement;
    const right = view.clientWidth;
    const bottom = view.clientHeight;
    for (const [x, y] of [
      [0, 0],
      [right, 0],
      [0, bottom],
      [right, bottom],
    ]) {
      // Each corner moves the menu that the one before left open.
      const { menu } = await rightClick(canvas, x, y);
      await waitFor(() => expectInsideWindow(menu));
      await expect(menu).toHaveFocus();
    }
  }}
/>

<Story
  name="Closed by Escape"
  template={stage}
  play={async ({ canvas, args }) => {
    const { row } = await rightClick(canvas);
    const heard = fn();
    const listen = (event: KeyboardEvent) => heard(event.key);
    window.addEventListener('keydown', listen);
    try {
      await userEvent.keyboard('{ArrowDown}{Escape}');
      await expect(heard).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', listen);
    }
    await waitFor(() => expect(canvas.queryByRole('menu')).toBeNull());
    await expect(args.onclose).toHaveBeenCalledTimes(1);
    await expect(args.onselect).not.toHaveBeenCalled();
    await expect(row).toHaveFocus();
  }}
/>

<Story
  name="Closed from outside"
  template={stage}
  play={async ({ canvas, canvasElement, args }) => {
    const { row, menu } = await rightClick(canvas);
    // A press on something that takes no focus leaves the body with it before the menu closes.
    menu.blur();
    menu.hidePopover();
    // A hidden menu has no role to find, so look for the element itself.
    await waitFor(() => expect(canvasElement.querySelector('[role="menu"]')).toBeNull());
    await expect(args.onclose).toHaveBeenCalledTimes(1);
    await expect(row).toHaveFocus();
  }}
/>

<Story
  name="Opens a text field"
  template={stage}
  play={async ({ canvas }) => {
    await keyOpen(canvas);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(canvas.queryByRole('menu')).toBeNull());
    await expect(canvas.getByRole('textbox', { name: 'Name' })).toHaveFocus();
  }}
/>
