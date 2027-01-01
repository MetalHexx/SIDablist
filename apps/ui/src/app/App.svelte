<script lang="ts">
  import type { AppCore, ShellBridge } from '@live-sid/core';
  import { SEARCH_MAX_CHARS, VIEWS, browserShowing, keyLabel, stripShowing } from '@live-sid/core';
  import {
    controlName,
    controlState,
    type AppControl,
    type ControlRef,
    type MixerControl,
    type ViewAsk,
  } from '@live-sid/core/session';
  import { SearchField } from '@live-sid/design-system';
  import { onMount, tick } from 'svelte';
  import BrowserPanel from '../browser/BrowserPanel.svelte';
  import BrowseTree from '../browser/BrowseTree.svelte';
  import ReadingStatus from '../browser/ReadingStatus.svelte';
  import TunePane from '../browser/TunePane.svelte';
  import { createCollectionView } from '../browser/collection-view.svelte.js';
  import SessionView from '../session/SessionView.svelte';
  import { createSessionView } from '../session/session-view.svelte.js';
  import TempoBar from '../session/TempoBar.svelte';
  import ShellPanels from '../shell/ShellPanels.svelte';
  import ShellTopBar from '../shell/ShellTopBar.svelte';
  import ViewPlaceholder from '../shell/ViewPlaceholder.svelte';
  import SettingsDialog from '../settings/SettingsDialog.svelte';
  import DeveloperPanel from '../developer/DeveloperPanel.svelte';
  import { busyUiWhile } from '../developer/busy-ui-while.svelte.js';
  import { playerCard } from '../developer/player-card.js';
  import { createCoreState } from './core-state.svelte.js';

  interface Props {
    core: AppCore;
    bridge: ShellBridge | undefined;
  }

  let { core, bridge }: Props = $props();

  // `core` is fixed for the life of the app, so one adapter serves it.
  // svelte-ignore state_referenced_locally
  const coreState = createCoreState(core);
  // svelte-ignore state_referenced_locally
  const sessionView = createSessionView(core.session, { platform: bridge?.platform ?? 'windows' });

  const snapshot = $derived(coreState.snapshot);
  const layout = $derived(snapshot.layout);
  // Busy UI is runtime-only: it is off at every start, and off whenever Developer mode is.
  let busy = $state(false);
  busyUiWhile(() => busy && snapshot.settings.developerMode);

  const reading = $derived(snapshot.sources.find((source) => source.status === 'reading'));

  /** The Developer panel's player card, with its callbacks. */
  const card = $derived({
    ...playerCard(snapshot, coreState.elapsedMs),
    onplay: () => core.play(),
    onstop: () => core.stopPlayer(),
  });

  const collection = createCollectionView({
    tree: (node, search) => core.tree(node, search),
    rows: (query) => core.rows(query),
    subtunes: (sidHash) => core.subtunes(sidHash),
    select: (selection) => core.select(selection),
    enabled: () => snapshot.sources.length > 0,
    revision: () => snapshot.collectionRevision,
    library: () => snapshot.settings.library,
    onerror: (error) => console.error('Could not read the collection', error),
  });

  let searchBox = $state<ReturnType<typeof SearchField>>();
  let tunePane = $state<ReturnType<typeof TunePane>>();
  let browseTree = $state<ReturnType<typeof BrowseTree>>();

  // Core moves this number to ask for the box. A panel it has just opened has to render before
  // the box is there.
  onMount(() => {
    let asked = core.getSnapshot().searchFocus;
    return core.subscribe(() => {
      const next = core.getSnapshot().searchFocus;
      if (next === asked) return;
      asked = next;
      void tick().then(() => searchBox?.focus());
    });
  });

  let sessionGrid = $state<ReturnType<typeof SessionView>>();
  let tempoBar = $state<ReturnType<typeof TempoBar>>();

  /** What the top bar's tempo and transport are drawn from. */
  // svelte-ignore state_referenced_locally
  let sessionSnapshot = $state.raw(core.session.getSnapshot());
  onMount(() => {
    const take = () => (sessionSnapshot = core.session.getSnapshot());
    const release = core.session.subscribe(take);
    take();
    return release;
  });

  /** The top bar names its controls bare; three of them are the mixer's. */
  function barControl(control: AppControl | MixerControl): ControlRef {
    return control === 'bpm' || control === 'master' || control === 'auto'
      ? { of: 'mixer', control }
      : { of: 'app', control };
  }

  onMount(() => core.onAsk((ask) => void answer(ask)));

  /** What a key or a control asks that only the page can do. */
  async function answer(ask: ViewAsk) {
    switch (ask.ask) {
      case 'focus':
        // The view or the panel the ask has just opened has to show before it can take focus.
        await tick();
        if (ask.area === 'session') sessionGrid?.focus();
        else if (ask.area === 'library') focusLibrary();
        else tempoBar?.focus();
        break;
      case 'menu':
        sessionGrid?.openMenu();
        break;
      case 'rename':
        await sessionGrid?.rename(ask.track);
        break;
      case 'devices':
        sessionGrid?.pickDevice(ask.deck);
        break;
      case 'subtunes':
        collection.toggleSelected(ask.open);
        break;
    }
  }

  /** The tune table, or its search box while the table has no row to stand on. */
  function focusLibrary() {
    if (collection.rowCount > 0) tunePane?.resume();
    else searchBox?.focus();
  }

  /** A press on a tune's row selects it, and a drag from there carries it to a slot. */
  function grabRow(id: string, event: PointerEvent) {
    collection.selectRow(id);
    const tune = collection.selectionAt(id);
    if (tune !== null) sessionView.grabTune(tune, event);
  }

  /** Down in the box: into the table once it shows what is typed, unless the DJ has typed or moved on. */
  async function enterTable() {
    const box = document.activeElement;
    if (!(await collection.settled())) return;
    await tick();
    if (document.activeElement === box) tunePane?.enter();
  }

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
        >
          {#snippet tempo()}
            <TempoBar
              bind:this={tempoBar}
              state={(control) => controlState(sessionSnapshot, barControl(control))}
              control={(control) => controlName(barControl(control))}
              platform={bridge?.platform ?? 'windows'}
              onuse={(control, value) => core.session.use(controlName(barControl(control)), value)}
            />
          {/snippet}
        </ShellTopBar>
      {/snippet}
      {#snippet main()}
        {#each VIEWS as view (view)}
          {#if view === 'session'}
            <ViewPlaceholder {view} active={layout.view === view}>
              <SessionView
                bind:this={sessionGrid}
                view={sessionView}
                active={layout.view === view}
              />
            </ViewPlaceholder>
          {:else}
            <ViewPlaceholder {view} active={layout.view === view} />
          {/if}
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
              bind:this={browseTree}
              items={collection.treeItems}
              selected={collection.selectedKey}
              onselect={collection.selectNode}
              onexpand={collection.toggleNode}
              onleave={() => tunePane?.resume()}
            />
          {/snippet}
          {#snippet table()}
            <TunePane
              bind:this={tunePane}
              trail={collection.trail}
              count={collection.count}
              found={collection.found}
              searchFailed={collection.searchFailed}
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
              onrowpress={grabRow}
              onleave={() => browseTree?.focus()}
            />
          {/snippet}
        </BrowserPanel>
      {/snippet}
      {#snippet browserTools()}
        {#if snapshot.sources.length > 0}
          <SearchField
            bind:this={searchBox}
            value={collection.searchText}
            label="Search the library"
            placeholder="Search"
            hint={keyLabel('search.focus', bridge?.platform ?? 'windows')}
            maxlength={SEARCH_MAX_CHARS}
            onvalue={collection.search}
            ondown={() => void enterTable()}
          />
        {/if}
      {/snippet}
      {#snippet browserActions()}
        {#if reading}
          <ReadingStatus name={reading.name} read={reading.read} total={reading.total} />
        {/if}
      {/snippet}
      {#snippet developer()}
        <DeveloperPanel
          player={card}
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
      sync={snapshot.settings.playback.sync}
      sources={snapshot.sources}
      library={snapshot.settings.library}
      entries={snapshot.entries}
      states={snapshot.states}
      deviceTypes={snapshot.deviceTypes}
      selectedDevice={snapshot.selectedDevice}
      busy={snapshot.selectedDevice !== null &&
        snapshot.busyDevices.includes(snapshot.selectedDevice)}
      test={snapshot.test}
      onclose={() => core.closeSettings()}
      onpage={(page) => core.showSettingsPage(page)}
      ontheme={(id) => core.setTheme(id)}
      onzoom={(level) => core.setZoom(level)}
      ondeveloper={(on) => core.setDeveloperMode(on)}
      onsync={(sync) => core.setSync(sync)}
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
  }
</style>
