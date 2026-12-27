<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import Switch from '../../atoms/switch/Switch.svelte';
  import ListRow from './ListRow.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/ListRow',
    component: ListRow,
    args: { focusable: true, onselect: fn() },
  });
</script>

{#snippet content()}
  Commodore 64
{/snippet}

{#snippet withSwitch(args: Omit<ComponentProps<typeof ListRow>, 'children'>)}
  <ul class="list">
    <ListRow {...args}>
      {#snippet trailing()}
        <Switch label="Enabled" checked />
      {/snippet}
      {@render content()}
    </ListRow>
  </ul>
{/snippet}

{#snippet plain(args: Omit<ComponentProps<typeof ListRow>, 'children'>)}
  <ul class="list">
    <ListRow {...args}>
      {@render content()}
    </ListRow>
  </ul>
{/snippet}

<Story
  name="Default"
  template={plain}
  play={async ({ canvas, args }) => {
    const select = canvas.getByRole('button', { name: 'Commodore 64' });
    await expect(select).not.toHaveAttribute('aria-current');
    await userEvent.click(select);
    await expect(args.onselect).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Selected"
  args={{ selected: true }}
  template={plain}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Commodore 64' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  }}
/>

<Story
  name="Selected (light)"
  globals={{ theme: 'light' }}
  args={{ selected: true }}
  template={plain}
/>

<Story
  name="Disabled"
  args={{ disabled: true }}
  template={plain}
  play={async ({ canvas, args }) => {
    const select = canvas.getByRole('button', { name: 'Commodore 64' });
    await expect(select).toBeDisabled();
    await userEvent.click(select);
    await expect(args.onselect).not.toHaveBeenCalled();
  }}
/>

<Story
  name="Not focusable"
  args={{ focusable: false }}
  template={plain}
  play={async ({ canvas }) => {
    const select = canvas.getByRole('button', { name: 'Commodore 64' });
    await expect(select).toHaveAttribute('tabindex', '-1');
    await userEvent.tab();
    await expect(select).not.toHaveFocus();
  }}
/>

<Story
  name="With a trailing switch"
  args={{ selected: true }}
  template={withSwitch}
  play={async ({ canvas, args }) => {
    const toggle = canvas.getByRole('switch', { name: 'Enabled' });
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(args.onselect).not.toHaveBeenCalled();
    await expect(toggle.closest('button:not([role])')).toBeNull();
  }}
/>

<style>
  @layer components {
    .list {
      max-inline-size: var(--size-list-max);
      list-style: none;
    }
  }
</style>
