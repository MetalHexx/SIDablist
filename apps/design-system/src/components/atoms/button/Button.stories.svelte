<script module lang="ts">
  import type { ComponentProps } from 'svelte';
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import Icon from '../icon/Icon.svelte';
  import Button from './Button.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Button',
    component: Button,
    args: { onclick: fn() },
  });
</script>

{#snippet onLight(args: ComponentProps<typeof Button>)}
  <div class="swatch" data-swatch="0">
    <Button {...args}>Cue</Button>
  </div>
{/snippet}

{#snippet onDark(args: ComponentProps<typeof Button>)}
  <div class="swatch" data-swatch="65">
    <Button {...args}>Cue</Button>
  </div>
{/snippet}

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

<Story name="Secondary" args={{ variant: 'secondary' }}>
  {#snippet template(args)}
    <Button {...args}>Secondary</Button>
  {/snippet}
</Story>

<Story name="Outline" args={{ variant: 'outline' }}>
  {#snippet template(args)}
    <Button {...args}>Outline</Button>
  {/snippet}
</Story>

<Story name="Ghost" args={{ variant: 'ghost' }}>
  {#snippet template(args)}
    <Button {...args}>Ghost</Button>
  {/snippet}
</Story>

<Story name="Destructive" args={{ variant: 'destructive' }}>
  {#snippet template(args)}
    <Button {...args}>Delete</Button>
  {/snippet}
</Story>

<Story name="Small" args={{ size: 'sm', variant: 'outline' }}>
  {#snippet template(args)}
    <Button {...args}>Small</Button>
  {/snippet}
</Story>

<Story
  name="Disabled"
  args={{ disabled: true }}
  play={async ({ canvas, args }) => {
    const button = canvas.getByRole('button', { name: 'Disabled' });
    await expect(button).toBeDisabled();
    await userEvent.click(button);
    await expect(args.onclick).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    <Button {...args}>Disabled</Button>
  {/snippet}
</Story>

<Story
  name="Pressed"
  args={{ pressed: true, variant: 'outline' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Loop' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }}
>
  {#snippet template(args)}
    <Button {...args}>Loop</Button>
  {/snippet}
</Story>

<Story
  name="Focus ring"
  play={async ({ canvas }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Focus' })).toHaveFocus();
  }}
>
  {#snippet template(args)}
    <Button {...args}>Focus</Button>
  {/snippet}
</Story>

<Story
  name="Toggle off"
  args={{ variant: 'toggle', pressed: false }}
  play={async ({ canvas, args }) => {
    const button = canvas.getByRole('button', { name: 'Sync' });
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(button);
    await expect(args.onclick).toHaveBeenCalledTimes(1);
  }}
>
  {#snippet template(args)}
    <Button {...args}>Sync</Button>
  {/snippet}
</Story>

<Story
  name="Toggle on"
  args={{ variant: 'toggle', pressed: true }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Sync' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }}
>
  {#snippet template(args)}
    <Button {...args}>Sync</Button>
  {/snippet}
</Story>

<Story
  name="Toggle on and dimmed"
  args={{ variant: 'toggle', pressed: true, dimmed: true }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Sync' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }}
>
  {#snippet template(args)}
    <Button {...args}>Sync</Button>
  {/snippet}
</Story>

<Story name="Plain on a light colour" args={{ variant: 'plain' }} template={onLight} />

<Story name="Plain on a dark colour" args={{ variant: 'plain' }} template={onDark} />

<Story
  name="Small icon"
  args={{ size: 'icon-sm', variant: 'outline', 'aria-label': 'Add' }}
  play={async ({ canvas }) => {
    const button = canvas.getByRole('button', { name: 'Add' });
    await expect(button.offsetWidth).toBe(button.offsetHeight);
  }}
>
  {#snippet template(args)}
    <Button {...args}><Icon name="plus" /></Button>
  {/snippet}
</Story>

<Story
  name="Fills the width"
  args={{ fill: 'inline', variant: 'outline' }}
  play={async ({ canvas }) => {
    const button = canvas.getByRole('button', { name: 'Wide' });
    await expect(button.offsetWidth).toBe(button.parentElement!.clientWidth);
  }}
>
  {#snippet template(args)}
    <div class="stage">
      <Button {...args}>Wide</Button>
    </div>
  {/snippet}
</Story>

<Story
  name="Fills its box"
  args={{ fill: 'both', variant: 'outline' }}
  play={async ({ canvas }) => {
    const button = canvas.getByRole('button', { name: 'Pad' });
    await expect(button.offsetWidth).toBe(button.parentElement!.clientWidth);
    await expect(button.offsetHeight).toBe(button.parentElement!.clientHeight);
  }}
>
  {#snippet template(args)}
    <div class="stage tall">
      <Button {...args}>Pad</Button>
    </div>
  {/snippet}
</Story>

<Story
  name="Capitals"
  args={{ caps: true, variant: 'outline' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Record' })).toBeInTheDocument();
  }}
>
  {#snippet template(args)}
    <Button {...args}>Record</Button>
  {/snippet}
</Story>

<style>
  @layer components {
    .swatch {
      padding: var(--space-3);
      background: var(--swatch);
      color: var(--swatch-foreground);
    }

    .stage {
      inline-size: var(--size-list-max);
    }

    .tall {
      block-size: var(--size-cell-row);
    }
  }
</style>
