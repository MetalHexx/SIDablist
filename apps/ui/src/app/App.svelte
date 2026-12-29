<script lang="ts">
  import type { AppCore, ShellBridge } from '@live-sid/core';
  import {
    NO_PLAYER_DEVICE,
    VIEWS,
    browserShowing,
    playability,
    playerDevice,
    stripShowing,
  } from '@live-sid/core';
  import { Breadcrumb, EmptyState } from '@live-sid/design-system';
  import BrowserPanel from '../browser/BrowserPanel.svelte';
  import BrowseTree from '../browser/BrowseTree.svelte';
  import ReadingStatus from '../browser/ReadingStatus.svelte';
  import TuneTable from '../browser/TuneTable.svelte';
  import { createCollectionView } from '../browser/collection-view.svelte.js';
  import { formatTunes } from '../browser/format.js';
  import ShellPanels from '../shell/ShellPanels.svelte';
  import ShellTopBar from '../shell/ShellTopBar.svelte';
  import ViewPlaceholder from '../shell/ViewPlaceholder.svelte';
  import SettingsDialog from '../settings/SettingsDialog.svelte';
  import DeveloperPanel from '../developer/DeveloperPanel.svelte';
  import { busyUiWhile } from '../developer/busy-ui-while.svelte.js';
  import { createCoreState } from './core-state.svelte.js';

  interface Props {
    core: AppCore;
    bridge: ShellBridge | undefined;
  }

  let { core, bridge }: Props = $props();

  // `core` is fixed for the life of the app, so one adapter serves it.
  // svelte-ignore state_referenced_locally
  const coreState = createCoreState(core);

  const snapshot = $derived(coreState.snapshot);
  const layout = $derived(snapshot.layout);
  // Busy UI is runtime-only: it is off at every start, and off whenever Developer mode is.
  let busy = $state(false);
  busyUiWhile(() => busy && snapshot.settings.developerMode);

  const reading = $derived(snapshot.sources.find((source) => source.status === 'reading'));

  /** The Developer panel's player: the Browser's selection, its text and what may play. */
  const playerCard = $derived.by(() => {
    const { selection, player } = snapshot;
    const device = playerDevice(snapshot.devices, snapshot.states);
    const active = player.status === 'playing' || player.status === 'starting';
    // The device it plays on is not `playerDevice`: a device that is playing reads as in use.
    const playingOn = snapshot.devices.find((d) => d.id === player.device)?.name ?? '';
    const reason = selection === null ? null : playability(selection, device);
    let statusText: string;
    if (player.status === 'playing') statusText = `Playing on ${playingOn}`;
    else if (player.status === 'starting') statusText = `Starting on ${playingOn}`;
    else if (player.status === 'failed') statusText = player.reason ?? 'Failed';
    else if (device === null) statusText = NO_PLAYER_DEVICE;
    else statusText = reason ?? 'Stopped';
    return {
      title: selection === null ? 'Nothing selected' : selection.title,
      subtitle:
        selection === null
          ? ''
          : selection.subtune === null
            ? selection.fileName
            : `${selection.fileTitle} · ${selection.subtune} of ${selection.subtunes}`,
      status: player.status,
      statusText,
      elapsedMs: player.status === 'playing' ? coreState.elapsedMs : null,
      canPlay: selection !== null && device !== null && reason === null && !active,
      onplay: () => core.play(),
      onstop: () => core.stopPlayer(),
    };
  });

  const collection = createCollectionView({
    tree: (node) => core.tree(node),
    rows: (query) => core.rows(query),
    subtunes: (sidHash) => core.subtunes(sidHash),
    select: (selection) => core.select(selection),
    enabled: () => snapshot.sources.length > 0,
    revision: () => snapshot.collectionRevision,
    library: () => snapshot.settings.library,
    onerror: (error) => console.error('Could not read the collection', error),
  });

  async function addFolder() {
    if (bridge === undefined) return;
    try {
      const path = await bridge.pickFolder();
      if (path !== null) await core.addFolder(path);
    } catch (error) {
      console.error('Could not add the folder', error);
    }
  }

  async function removeSource(id: string) {
    try {
      await core.removeSource(id);
    } catch (error) {
      console.error('Could not remove the folder', error);
    }
  }

  // Under a shell the window shows its own background until storage has answered.
  const ready = $derived(bridge === undefined || snapshot.loaded);
</script>

{#if ready}
  <div class="app">
    <ShellPanels
      browserOpen={browserShowing(layout)}
      stripOpen={stripShowing(layout)}
      developerOpen={layout.developer}
      developerMode={snapshot.settings.developerMode}
      sizes={layout.sizes}
      ontoggle={(panel) => core.togglePanel(panel)}
      onresize={(panel, size, final) => core.resizePanel(panel, size, final)}
    >
      {#snippet top()}
        <ShellTopBar
          view={layout.view}
          platform={bridge?.platform ?? 'windows'}
          frame={bridge?.frame ?? 'custom'}
          activity={coreState.activity}
          warning={snapshot.lateWarning}
          onview={(view) => core.setView(view)}
          onacknowledge={() => core.acknowledgeLateFrame()}
          onsettings={() => core.openSettings()}
        />
      {/snippet}
      {#snippet main()}
        {#each VIEWS as view (view)}
          <ViewPlaceholder {view} active={layout.view === view} />
        {/each}
      {/snippet}
      {#snippet browser()}
        <BrowserPanel
          hasSources={snapshot.sources.length > 0}
          browseOpen={layout.browse}
          browseSize={layout.sizes.browse}
          ontogglebrowse={() => core.togglePanel('browse')}
          onresizebrowse={(size, final) => core.resizePanel('browse', size, final)}
          onaddfolder={addFolder}
        >
          {#snippet tree()}
            <BrowseTree
              items={collection.treeItems}
              selected={collection.selectedKey}
              onselect={collection.selectNode}
              onexpand={collection.toggleNode}
            />
          {/snippet}
          {#snippet table()}
            {#if collection.selectedKey === null}
              <EmptyState
                icon="folder"
                title="Nothing selected"
                description="Pick a grouping or a folder in Browse."
              />
            {:else}
              <div class="collection">
                <Breadcrumb
                  label="Selection"
                  labels={collection.trail}
                  meta={collection.count === null ? undefined : formatTunes(collection.count)}
                />
                <TuneTable
                  columns={snapshot.settings.library.columns}
                  rowCount={collection.rowCount}
                  rowAt={collection.rowAt}
                  sort={collection.sort}
                  selected={collection.selectedRowId}
                  devices={snapshot.devices}
                  states={snapshot.states}
                  player={snapshot.player}
                  resetKey={collection.resetKey}
                  onrange={collection.range}
                  onsort={collection.sortBy}
                  onselect={collection.selectRow}
                  onexpand={collection.toggleRow}
                />
              </div>
            {/if}
          {/snippet}
        </BrowserPanel>
      {/snippet}
      {#snippet browserActions()}
        {#if reading}
          <ReadingStatus name={reading.name} read={reading.read} total={reading.total} />
        {/if}
      {/snippet}
      {#snippet developer()}
        <DeveloperPanel
          player={playerCard}
          timing={coreState.timing}
          {busy}
          playing={snapshot.test !== null || snapshot.player.status === 'playing'}
          onbusy={(on) => (busy = on)}
          oninject={() => core.injectLateFrame()}
        />
      {/snippet}
    </ShellPanels>
    <SettingsDialog
      open={snapshot.settingsOpen}
      page={snapshot.settingsPage}
      theme={snapshot.settings.theme}
      zoom={snapshot.settings.zoom}
      developerMode={snapshot.settings.developerMode}
      sources={snapshot.sources}
      library={snapshot.settings.library}
      entries={snapshot.entries}
      states={snapshot.states}
      deviceTypes={snapshot.deviceTypes}
      selectedDevice={snapshot.selectedDevice}
      test={snapshot.test}
      onclose={() => core.closeSettings()}
      onpage={(page) => core.showSettingsPage(page)}
      ontheme={(id) => core.setTheme(id)}
      onzoom={(level) => core.setZoom(level)}
      ondeveloper={(on) => core.setDeveloperMode(on)}
      onswitch={(output, on) => core.switchOutput(output, on)}
      onselect={(id) => core.selectDevice(id)}
      onupdate={(id, patch) => core.updateDevice(id, patch)}
      ontest={(id, on) => (on ? core.startTest(id) : core.stopTest())}
      onaddfolder={addFolder}
      onremovesource={removeSource}
      ongrouping={(id, on) => core.setGrouping(id, on)}
      oncolumn={(id, on) => core.setColumn(id, on)}
    />
  </div>
{/if}

<style>
  @layer components {
    /* Fills the window itself: the mount point above has no height to take a percentage of. Not
       `position: fixed`, which gets its own layer and loses subpixel text smoothing. */
    .app {
      position: absolute;
      inset: 0;
      overflow: hidden;
    }

    .collection {
      display: grid;
      grid-template-rows: auto minmax(0, 1fr);
      block-size: 100%;
      min-block-size: 0;
    }
  }
</style>
