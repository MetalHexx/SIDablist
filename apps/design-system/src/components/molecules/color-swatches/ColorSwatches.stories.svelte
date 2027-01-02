<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import { SWATCH_COUNT } from '../../../styling/tokens/swatches.js';
  import ColorSwatches from './ColorSwatches.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/ColorSwatches',
    component: ColorSwatches,
    args: { label: 'Colour', value: 16, onselect: fn(), onleave: fn() },
  });
</script>

{#snippet inMenu(args: ComponentProps<typeof ColorSwatches>)}
  <div role="menu" aria-label="Choices">
    <ColorSwatches {...args} />
  </div>
{/snippet}

<Story
  name="One chosen"
  play={async ({ canvas, args }) => {
    const group = canvas.getByRole('radiogroup', { name: 'Colour' });
    await expect(canvas.getAllByRole('radio')).toHaveLength(SWATCH_COUNT);
    const chosen = canvas.getByRole('radio', { name: 'Amber 2' });
    await expect(canvas.getByRole('radio', { checked: true })).toBe(chosen);
    await expect(group.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    await userEvent.tab();
    await expect(chosen).toHaveFocus();

    await userEvent.click(canvas.getByRole('radio', { name: 'Grey 5' }));
    await expect(args.onselect).toHaveBeenLastCalledWith(SWATCH_COUNT - 1);
  }}
/>

<Story
  name="None chosen"
  args={{ value: null }}
  play={async ({ canvas, args }) => {
    await expect(canvas.queryByRole('radio', { checked: true })).toBeNull();
    await userEvent.tab();
    await expect(canvas.getByRole('radio', { name: 'Red 1' })).toHaveFocus();
    await userEvent.keyboard(' ');
    await expect(args.onselect).toHaveBeenLastCalledWith(0);
  }}
/>

<Story
  name="Arrow keys"
  args={{ value: 13 }}
  play={async ({ canvas, args }) => {
    const radio = (name: string) => canvas.getByRole('radio', { name });
    const heard = fn();
    const listen = (event: KeyboardEvent) => heard(event.key);
    window.addEventListener('keydown', listen);
    try {
      radio('Grey 1').focus();
      for (const [key, name] of [
        ['{ArrowRight}', 'Red 2'],
        ['{ArrowLeft}', 'Grey 1'],
        ['{ArrowRight}', 'Red 2'],
        ['{ArrowDown}', 'Red 3'],
        ['{ArrowUp}', 'Red 2'],
        ['{End}', 'Grey 2'],
        ['{Home}', 'Red 2'],
        ['{ArrowUp}', 'Red 1'],
      ]) {
        await userEvent.keyboard(key);
        await expect(radio(name)).toHaveFocus();
      }
      await expect(args.onleave).not.toHaveBeenCalled();
      await userEvent.keyboard('{ArrowUp}');
      await expect(args.onleave).toHaveBeenLastCalledWith('up');
      await expect(args.onselect).not.toHaveBeenCalled();

      await userEvent.keyboard('{Enter}');
      await expect(args.onselect).toHaveBeenLastCalledWith(0);

      radio('Red 5').focus();
      await userEvent.keyboard('{ArrowDown}');
      await expect(args.onleave).toHaveBeenLastCalledWith('down');
      await expect(heard).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', listen);
    }
  }}
/>

<Story
  name="In a menu"
  args={{ role: 'menuitemradio' }}
  template={inMenu}
  play={async ({ canvas }) => {
    const group = canvas.getByRole('group', { name: 'Colour' });
    await expect(canvas.getAllByRole('menuitemradio')).toHaveLength(SWATCH_COUNT);
    await expect(canvas.getByRole('menuitemradio', { checked: true })).toHaveAccessibleName(
      'Amber 2',
    );
    await expect(group.querySelectorAll('[tabindex="0"]')).toHaveLength(0);
  }}
/>
