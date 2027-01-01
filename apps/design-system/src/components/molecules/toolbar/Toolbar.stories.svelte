<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import Button from '../../atoms/button/Button.svelte';
  import IconButton from '../../atoms/icon-button/IconButton.svelte';
  import Select from '../../atoms/select/Select.svelte';
  import NumberField from '../number-field/NumberField.svelte';
  import Toolbar from './Toolbar.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/Toolbar',
    component: Toolbar,
    args: { label: 'Controls' },
  });

  const options = [
    { value: 'one', label: 'One' },
    { value: 'two', label: 'Two' },
    { value: 'three', label: 'Three' },
  ];
</script>

{#snippet bar(args: ComponentProps<typeof Toolbar>)}
  <Button>Before</Button>
  <Toolbar label={args.label}>
    <NumberField value={120} min={20} max={300} label="Amount" />
    <Button variant="toggle" pressed={false}>Loop</Button>
    <Button variant="toggle" pressed>Snap</Button>
    <Select aria-label="Grid" size="sm" {options} value="two" />
    <IconButton icon="play" label="Play" />
    <IconButton icon="stop" label="Stop" />
  </Toolbar>
  <Button>After</Button>
{/snippet}

{#snippet gaps(args: ComponentProps<typeof Toolbar>)}
  <Toolbar label={args.label}>
    <Button disabled>First</Button>
    <Button>Second</Button>
    <NumberField value={120} min={20} max={300} label="Amount" disabled />
    <Button hidden>Hidden</Button>
    <span inert><Button>Inert</Button></span>
    <Button>Third</Button>
    <Button disabled>Last</Button>
  </Toolbar>
{/snippet}

<Story
  name="Arrow keys"
  template={bar}
  play={async ({ canvas }) => {
    const amount = canvas.getByRole('spinbutton', { name: 'Amount' });
    const loop = canvas.getByRole('button', { name: 'Loop' });
    const snap = canvas.getByRole('button', { name: 'Snap' });
    const grid = canvas.getByRole('combobox', { name: 'Grid' });
    const play = canvas.getByRole('button', { name: 'Play' });
    const stop = canvas.getByRole('button', { name: 'Stop' });

    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    await expect(amount).toHaveFocus();

    for (const next of [loop, snap, grid, play, stop, stop]) {
      await userEvent.keyboard('{ArrowRight}');
      await expect(next).toHaveFocus();
    }
    await userEvent.keyboard('{ArrowLeft}');
    await expect(play).toHaveFocus();
    await userEvent.keyboard('{Home}');
    await expect(amount).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(amount).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}{End}');
    await expect(stop).toHaveFocus();
  }}
/>

<Story
  name="Skips what is disabled"
  template={gaps}
  play={async ({ canvas }) => {
    const second = canvas.getByRole('button', { name: 'Second' });
    const third = canvas.getByRole('button', { name: 'Third' });
    await userEvent.tab();
    await expect(second).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(third).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(third).toHaveFocus();
    await userEvent.keyboard('{Home}');
    await expect(second).toHaveFocus();
    await userEvent.keyboard('{End}');
    await expect(third).toHaveFocus();
  }}
/>

<Story
  name="One tab stop"
  template={bar}
  play={async ({ canvas }) => {
    const snap = canvas.getByRole('button', { name: 'Snap' });
    const toolbar = canvas.getByRole('toolbar', { name: 'Controls' });
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    await expect(snap).toHaveFocus();
    await expect(toolbar.querySelectorAll('[tabindex="0"]')).toHaveLength(1);

    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'After' })).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(snap).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(canvas.getByRole('button', { name: 'Before' })).toHaveFocus();
  }}
/>

<Story
  name="Passes a closed select"
  template={bar}
  play={async ({ canvas }) => {
    const grid = canvas.getByRole('combobox', { name: 'Grid' });
    const heard = fn();
    const listen = (event: KeyboardEvent) => heard(event.defaultPrevented);
    window.addEventListener('keydown', listen);
    try {
      canvas.getByRole('button', { name: 'Snap' }).focus();
      await userEvent.keyboard('{ArrowRight}');
      await expect(grid).toHaveFocus();
      await userEvent.keyboard('{ArrowRight}');
      await expect(canvas.getByRole('button', { name: 'Play' })).toHaveFocus();
      await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
      await expect(canvas.getByRole('button', { name: 'Snap' })).toHaveFocus();
      // A synthetic key cannot move a select's value: that the key is taken from it is what shows.
      await expect(heard.mock.calls).toEqual([[true], [true], [true], [true]]);
      await expect(grid).toHaveValue('two');
    } finally {
      window.removeEventListener('keydown', listen);
    }
  }}
/>

<Story
  name="Leaves typing alone"
  template={bar}
  play={async ({ canvas }) => {
    const amount = canvas.getByRole('spinbutton', { name: 'Amount' });
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    const input = canvas.getByRole('textbox', { name: 'Amount' });
    for (const key of ['{ArrowRight}', '{ArrowLeft}', '{Home}', '{End}']) {
      await userEvent.keyboard(key);
      await expect(input).toHaveFocus();
    }
    await userEvent.keyboard('{Escape}');
    await expect(amount).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(canvas.getByRole('button', { name: 'Loop' })).toHaveFocus();

    // Typing and leaving by Tab keeps the field as the toolbar's tab stop.
    await userEvent.keyboard('{ArrowLeft}{Enter}');
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'After' })).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(canvas.getByRole('spinbutton', { name: 'Amount' })).toHaveFocus();
  }}
/>
