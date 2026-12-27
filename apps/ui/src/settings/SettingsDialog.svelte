<script lang="ts">
  import type { SettingsPage, ZoomLevel } from '@live-sid/core';
  import { SettingsLayout, SideNav } from '@live-sid/design-system';
  import DeveloperPage from './DeveloperPage.svelte';
  import DevicesPage from './DevicesPage.svelte';
  import LookAndFeelPage from './LookAndFeelPage.svelte';

  interface Props {
    open: boolean;
    page: SettingsPage;
    theme: string;
    zoom: ZoomLevel;
    developerMode: boolean;
    onclose: () => void;
    onpage: (page: SettingsPage) => void;
    ontheme: (id: string) => void;
    onzoom: (level: ZoomLevel) => void;
    ondeveloper: (on: boolean) => void;
  }

  let {
    open,
    page,
    theme,
    zoom,
    developerMode,
    onclose,
    onpage,
    ontheme,
    onzoom,
    ondeveloper,
  }: Props = $props();

  const PAGES: readonly { id: SettingsPage; label: string }[] = [
    { id: 'devices', label: 'Devices' },
    { id: 'look', label: 'Look & Feel' },
    { id: 'developer', label: 'Developer' },
  ];

  function select(id: string) {
    const next = PAGES.find((candidate) => candidate.id === id);
    if (next !== undefined) onpage(next.id);
  }
</script>

{#snippet nav()}
  <SideNav label="Settings sections" items={PAGES} current={page} onselect={select} />
{/snippet}

{#snippet content()}
  {#if page === 'look'}
    <LookAndFeelPage {theme} {zoom} {ontheme} {onzoom} />
  {:else if page === 'developer'}
    <DeveloperPage {developerMode} {ondeveloper} />
  {:else}
    <DevicesPage />
  {/if}
{/snippet}

<SettingsLayout {open} title="Settings" {onclose} {nav} page={content} />
