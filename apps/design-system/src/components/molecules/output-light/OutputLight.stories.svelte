<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import Button from '../../atoms/button/Button.svelte';
  import OutputLight from './OutputLight.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/OutputLight',
    component: OutputLight,
    args: { label: 'Output', activity: 0, warning: false, onclick: fn() },
  });
</script>

<script lang="ts">
  let activity = $state(0);
  let warning = $state(true);
</script>

<Story
  name="Idle"
  play={async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole('button', { name: 'Output' })).toBeInTheDocument();
    await expect(canvasElement.querySelector('[data-flash]')).toBeNull();
  }}
/>

<Story
  name="Active"
  play={async ({ canvas, canvasElement }) => {
    const pulse = canvas.getByRole('button', { name: 'Pulse' });
    await userEvent.click(pulse);
    const light = canvasElement.querySelector('[data-flash]')!;
    await expect(light).not.toBeNull();
    const [flash] = light.getAnimations();
    flash!.finish();
    await userEvent.click(pulse);
    // Wound back, not replaced: one made for every change would pile up in the page.
    await expect(light.getAnimations()[0]).toBe(flash);
    await expect(flash!.playState).toBe('running');
  }}
>
  {#snippet template(args)}
    <OutputLight {...args} {activity} />
    <Button variant="outline" size="sm" onclick={() => activity++}>Pulse</Button>
  {/snippet}
</Story>

<Story
  name="Warning"
  args={{ warning: true }}
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Output: warning' }));
    await expect(args.onclick).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Warning acknowledged"
  play={async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Output: warning' }));
    await expect(canvas.getByRole('button', { name: 'Output' })).toBeInTheDocument();
  }}
>
  {#snippet template(args)}
    <OutputLight {...args} {warning} onclick={() => (warning = false)} />
  {/snippet}
</Story>
