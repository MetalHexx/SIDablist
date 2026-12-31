<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, within } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import ShellPanels from './ShellPanels.svelte';

  const { Story } = defineMeta({
    title: 'Shell/ShellPanels',
    component: ShellPanels,
    args: {
      browserOpen: true,
      stripOpen: true,
      developerOpen: true,
      developerMode: false,
      sizes: { browser: 320, browse: 268, strip: 180, developer: 264 },
      ontoggle: fn(),
      onresize: fn(),
    },
  });
</script>

{#snippet stage(args: Omit<ComponentProps<typeof ShellPanels>, 'top' | 'main'>)}
  <div class="stage">
    <ShellPanels {...args}>
      {#snippet top()}
        <p class="pad">Top bar</p>
      {/snippet}
      {#snippet main()}
        <p class="pad">Views</p>
      {/snippet}
    </ShellPanels>
  </div>
{/snippet}

{#snippet withBrowser(args: Omit<ComponentProps<typeof ShellPanels>, 'top' | 'main'>)}
  <div class="stage">
    <ShellPanels {...args}>
      {#snippet top()}
        <p class="pad">Top bar</p>
      {/snippet}
      {#snippet main()}
        <p class="pad">Views</p>
      {/snippet}
      {#snippet browser()}
        <p class="pad">Browser content</p>
      {/snippet}
      {#snippet browserTools()}
        <span>Browser header tool</span>
      {/snippet}
      {#snippet browserActions()}
        <span>Browser header note</span>
      {/snippet}
    </ShellPanels>
  </div>
{/snippet}

<Story
  name="Browser and Track Strip"
  template={stage}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('region', { name: 'Library' })).toBeInTheDocument();
    await expect(canvas.getByRole('region', { name: 'Track Strip' })).toBeInTheDocument();
    await expect(canvas.queryByRole('region', { name: 'Developer' })).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: 'Fold Track Strip' }));
    await expect(args.ontoggle).toHaveBeenCalledWith('strip');
  }}
/>

<Story
  name="Folded"
  args={{ browserOpen: false, stripOpen: false }}
  template={stage}
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Open Library' }));
    await expect(args.ontoggle).toHaveBeenCalledWith('browser');
    await expect(canvas.getByRole('button', { name: 'Open Track Strip' })).toBeInTheDocument();
  }}
/>

<Story
  name="Browser content"
  template={withBrowser}
  play={async ({ canvas }) => {
    const browser = within(canvas.getByRole('region', { name: 'Library' }));
    await expect(browser.getByText('Browser content')).toBeInTheDocument();
    await expect(browser.getByText('Browser header tool')).toBeInTheDocument();
    await expect(browser.getByText('Browser header note')).toBeInTheDocument();
  }}
/>

<Story
  name="Folded Browser"
  args={{ browserOpen: false }}
  template={withBrowser}
  play={async ({ canvas }) => {
    await expect(canvas.queryByText('Browser header tool')).toBeNull();
  }}
/>

<Story
  name="Developer mode"
  args={{ developerMode: true }}
  template={stage}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('region', { name: 'Developer' })).toBeInTheDocument();
    const grip = canvas.getByRole('separator', { name: 'Resize Developer' });
    grip.focus();
    await userEvent.keyboard('{Home}');
    await expect(args.onresize).toHaveBeenLastCalledWith('developer', 440, true);
  }}
/>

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
