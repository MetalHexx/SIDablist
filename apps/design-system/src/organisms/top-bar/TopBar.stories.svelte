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
