<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, userEvent } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import IconButton from '../../atoms/icon-button/IconButton.svelte';
  import TopBar from './TopBar.svelte';

  const { Story } = defineMeta({
    title: 'Organisms/TopBar',
    component: TopBar,
    args: { windowControls: 'overlay' },
  });

  const appRegion = (element: Element | null) =>
    element ? getComputedStyle(element).getPropertyValue('-webkit-app-region') : '';
</script>

{#snippet bar(args: Omit<ComponentProps<typeof TopBar>, 'start' | 'center' | 'end'>)}
  <TopBar {...args}>
    {#snippet start()}
      <strong>Sessions</strong>
    {/snippet}
    {#snippet center()}
      <span>Untitled</span>
    {/snippet}
    {#snippet end()}
      <IconButton label="Settings" icon="gear" />
    {/snippet}
  </TopBar>
{/snippet}

<Story
  name="Overlay"
  template={bar}
  play={async ({ canvas, canvasElement }) => {
    const button = canvas.getByRole('button', { name: 'Settings' });
    await expect(appRegion(canvasElement.querySelector('[data-window-controls]'))).toBe('drag');
    await expect(appRegion(button.parentElement)).toBe('no-drag');
    await userEvent.tab();
    await expect(button).toHaveFocus();
  }}
/>

<Story
  name="No window controls"
  args={{ windowControls: 'none' }}
  template={bar}
  play={async ({ canvasElement }) => {
    await expect(appRegion(canvasElement.querySelector('[data-window-controls]'))).not.toBe('drag');
  }}
/>

<!-- The start is wider than half the bar, and still has room beside the end. -->
{#snippet lopsided(args: Omit<ComponentProps<typeof TopBar>, 'start' | 'center' | 'end'>)}
  <div class="stage">
    <TopBar {...args}>
      {#snippet start()}
        <div class="wide">Sessions</div>
      {/snippet}
      {#snippet end()}
        <IconButton label="Settings" icon="gear" />
      {/snippet}
    </TopBar>
  </div>
{/snippet}

<Story
  name="Nothing in the centre"
  template={lopsided}
  play={async ({ canvas }) => {
    const wide = canvas.getByText('Sessions').getBoundingClientRect();
    const end = canvas.getByRole('button', { name: 'Settings' }).getBoundingClientRect();
    const stage = canvas.getByText('Sessions').closest('.stage')!.getBoundingClientRect();
    await expect(wide.width).toBeGreaterThan(stage.width / 2);
    await expect(wide.right).toBeLessThanOrEqual(end.left);
  }}
/>

<style>
  @layer components {
    .stage {
      inline-size: calc(var(--size-search) + var(--size-list-min));
    }

    .wide {
      inline-size: var(--size-search);
    }
  }
</style>
