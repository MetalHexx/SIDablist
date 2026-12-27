<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, userEvent } from 'storybook/test';
  import Panel from '../../organisms/panel/Panel.svelte';
  import TopBar from '../../organisms/top-bar/TopBar.svelte';
  import AppShell from './AppShell.svelte';

  const { Story } = defineMeta({ title: 'Templates/AppShell', component: AppShell });
</script>

<script lang="ts">
  let leftOpen = $state(true);
  let rightOpen = $state(true);
  let bottomOpen = $state(true);
  let leftSize = $state(200);
  let rightSize = $state(200);
  let bottomSize = $state(120);
</script>

<Story
  name="Panels on three edges"
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('region', { name: 'Browser' })).toBeInTheDocument();
    await expect(canvas.getByRole('region', { name: 'Inspector' })).toBeInTheDocument();
    await expect(canvas.getByRole('region', { name: 'Console' })).toBeInTheDocument();

    const main = canvas.getByRole('main');
    const width = () => main.getBoundingClientRect().width;
    const open = width();

    await userEvent.click(canvas.getByRole('button', { name: 'Fold Browser' }));
    await expect(width()).toBeGreaterThan(open);
    await userEvent.click(canvas.getByRole('button', { name: 'Open Browser' }));
    await expect(width()).toBe(open);

    await userEvent.click(canvas.getByRole('button', { name: 'Fold Console' }));
    await expect(canvas.getByRole('button', { name: 'Open Console' })).toBeInTheDocument();
  }}
>
  {#snippet template()}
    <div class="stage">
      <AppShell>
        {#snippet top()}
          <TopBar windowControls="none">
            {#snippet start()}
              <strong>Sessions</strong>
            {/snippet}
          </TopBar>
        {/snippet}
        {#snippet left()}
          <Panel
            edge="left"
            title="Browser"
            open={leftOpen}
            size={leftSize}
            min={120}
            max={300}
            ontoggle={() => (leftOpen = !leftOpen)}
            onresize={(size) => (leftSize = size)}
          >
            <p class="pad">Library</p>
          </Panel>
        {/snippet}
        {#snippet right()}
          <Panel
            edge="right"
            title="Inspector"
            open={rightOpen}
            size={rightSize}
            min={120}
            max={300}
            ontoggle={() => (rightOpen = !rightOpen)}
            onresize={(size) => (rightSize = size)}
          >
            <p class="pad">Properties</p>
          </Panel>
        {/snippet}
        {#snippet bottom()}
          <Panel
            edge="bottom"
            title="Console"
            open={bottomOpen}
            size={bottomSize}
            min={80}
            max={240}
            ontoggle={() => (bottomOpen = !bottomOpen)}
            onresize={(size) => (bottomSize = size)}
          >
            <p class="pad">Messages</p>
          </Panel>
        {/snippet}
        {#snippet main()}
          <p class="pad">Workspace</p>
        {/snippet}
      </AppShell>
    </div>
  {/snippet}
</Story>

<Story
  name="Main only"
  play={async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole('main')).toHaveTextContent('Workspace');
    await expect(getComputedStyle(canvas.getByRole('main')).containerType).toBe('size');
    await expect(canvasElement.querySelector('[role="region"]')).toBeNull();
  }}
>
  {#snippet template()}
    <div class="stage">
      <AppShell>
        {#snippet main()}
          <p class="pad">Workspace</p>
        {/snippet}
      </AppShell>
    </div>
  {/snippet}
</Story>

<style>
  @layer components {
    .stage {
      inline-size: var(--size-dialog-w);
      block-size: var(--size-dialog-h);
      border: var(--size-line) solid var(--border);
    }

    .pad {
      padding: var(--space-4);
    }
  }
</style>
