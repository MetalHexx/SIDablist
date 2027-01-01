<script lang="ts">
  import type {
    ColumnId,
    DeviceEntry,
    DeviceId,
    DevicePatch,
    DeviceState,
    DeviceTypeInfo,
    GroupingId,
    LibrarySettings,
    SettingsPage,
    SourceInfo,
    TempoHold,
    ZoomLevel,
  } from '@live-sid/core';
  import { SettingsLayout, SideNav, type IconName } from '@live-sid/design-system';
  import DeveloperPage from './DeveloperPage.svelte';
  import DevicesPage from './DevicesPage.svelte';
  import LibraryPage from './LibraryPage.svelte';
  import LookAndFeelPage from './LookAndFeelPage.svelte';
  import PlaybackPage from './PlaybackPage.svelte';

  interface Props {
    open: boolean;
    page: SettingsPage;
    theme: string;
    zoom: ZoomLevel;
    developerMode: boolean;
    /** What Sync holds. */
    sync: TempoHold;
    sources: readonly SourceInfo[];
    library: LibrarySettings;
    entries: readonly DeviceEntry[];
    states: Readonly<Record<DeviceId, DeviceState>>;
    deviceTypes: readonly DeviceTypeInfo[];
    selectedDevice: DeviceId | null;
    /** Whether a deck on the selected device plays, is paused or waits. */
    busy: boolean;
    test: { readonly device: DeviceId; readonly step: number | null } | null;
    onclose: () => void;
    onpage: (page: SettingsPage) => void;
    ontheme: (id: string) => void;
    onzoom: (level: ZoomLevel) => void;
    ondeveloper: (on: boolean) => void;
    onsync: (sync: TempoHold) => void;
    onswitch: (output: string, on: boolean) => void;
    onselect: (id: DeviceId) => void;
    onupdate: (id: DeviceId, patch: DevicePatch) => void;
    ontest: (id: DeviceId, on: boolean) => void;
    onaddfolder: () => void;
    onremovesource: (id: string) => void;
    ongrouping: (id: GroupingId, on: boolean) => void;
    oncolumn: (id: ColumnId, on: boolean) => void;
  }

  let {
    open,
    page,
    theme,
    zoom,
    developerMode,
    sync,
    sources,
    library,
    entries,
    states,
    deviceTypes,
    selectedDevice,
    busy,
    test,
    onclose,
    onpage,
    ontheme,
    onzoom,
    ondeveloper,
    onsync,
    onswitch,
    onselect,
    onupdate,
    ontest,
    onaddfolder,
    onremovesource,
    ongrouping,
    oncolumn,
  }: Props = $props();

  const PAGES: readonly { id: SettingsPage; label: string; icon: IconName }[] = [
    { id: 'devices', label: 'Devices', icon: 'chip' },
    { id: 'library', label: 'Library', icon: 'library' },
    { id: 'playback', label: 'Playback', icon: 'play' },
    { id: 'look', label: 'Look & Feel', icon: 'contrast' },
    { id: 'developer', label: 'Developer', icon: 'code' },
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
  {:else if page === 'library'}
    <LibraryPage
      {sources}
      {library}
      onadd={onaddfolder}
      onremove={onremovesource}
      {ongrouping}
      {oncolumn}
    />
  {:else if page === 'playback'}
    <PlaybackPage {sync} {onsync} />
  {:else if page === 'developer'}
    <DeveloperPage {developerMode} {ondeveloper} />
  {:else}
    <DevicesPage
      {entries}
      {states}
      {deviceTypes}
      {selectedDevice}
      {busy}
      {test}
      {onswitch}
      {onselect}
      {onupdate}
      {ontest}
    />
  {/if}
{/snippet}

<SettingsLayout {open} title="Settings" {onclose} {nav} page={content} />
