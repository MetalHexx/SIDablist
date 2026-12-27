<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, waitFor } from 'storybook/test';
  import TextField from '../../atoms/text-field/TextField.svelte';
  import SideNav from '../../organisms/side-nav/SideNav.svelte';
  import SettingsLayout from './SettingsLayout.svelte';

  const { Story } = defineMeta({
    title: 'Templates/SettingsLayout',
    component: SettingsLayout,
    args: { open: true, title: 'Settings', onclose: fn() },
  });

  const SECTIONS = [
    { id: 'general', label: 'General' },
    { id: 'audio', label: 'Audio' },
  ];
</script>

<script lang="ts">
  let open = $state(true);
  let section = $state('general');
</script>

<Story
  name="Default"
  play={async ({ canvas, args }) => {
    const dialog = await canvas.findByRole('dialog', { name: 'Settings' });
    await expect(canvas.getByRole('navigation', { name: 'Sections' })).toBeInTheDocument();
    await expect(canvas.getByRole('heading', { name: 'General settings' })).toBeInTheDocument();

    await userEvent.click(canvas.getByRole('button', { name: 'Audio' }));
    await expect(canvas.getByRole('heading', { name: 'Audio settings' })).toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Audio' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(dialog).not.toBeVisible());
    await expect(args.onclose).toHaveBeenCalledTimes(1);
  }}
>
  {#snippet template(args)}
    <SettingsLayout {...args} bind:open>
      {#snippet nav()}
        <SideNav
          label="Sections"
          items={SECTIONS}
          current={section}
          onselect={(id) => (section = id)}
        />
      {/snippet}
      {#snippet page()}
        <h3>{section === 'audio' ? 'Audio settings' : 'General settings'}</h3>
        <TextField aria-label="Device name" value="Studio" />
      {/snippet}
    </SettingsLayout>
  {/snippet}
</Story>
