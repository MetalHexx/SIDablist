<script lang="ts">
  import { keyLabel, VIEWS, VIEW_LABELS, type Platform, type ViewId } from '@live-sid/core';
  import { Icon, IconButton, OutputLight, SegmentedControl, TopBar } from '@live-sid/design-system';
  import type { Snippet } from 'svelte';

  interface Props {
    /** The set's tempo and transport; a narrow bar clips its end. */
    tempo?: Snippet;
    view: ViewId;
    platform: Platform;
    /** `custom`: the bar is the window's drag region. `native`: the operating system draws the frame. */
    frame: 'custom' | 'native';
    /** A counter; every change flashes the output light. */
    activity: number;
    /** A late frame is waiting to be acknowledged. */
    warning: boolean;
    onview: (view: ViewId) => void;
    onacknowledge: () => void;
    onsettings: () => void;
  }

  let {
    tempo,
    view,
    platform,
    frame,
    activity,
    warning,
    onview,
    onacknowledge,
    onsettings,
  }: Props = $props();

  const VIEW_OPTIONS = VIEWS.map((id) => ({ value: id, label: VIEW_LABELS[id] }));

  const custom = $derived(frame === 'custom');

  function choose(value: string) {
    const next = VIEWS.find((id) => id === value);
    if (next !== undefined) onview(next);
  }
</script>

<div class="host">
  <TopBar windowControls={custom ? 'overlay' : 'none'}>
    {#snippet start()}
      {#if platform !== 'mac'}
        <span class="mark"><Icon name="wave" /></span>
      {/if}
      {#if tempo}
        <span class="separator" role="separator" aria-orientation="vertical"></span>
        <div class="tempo">{@render tempo()}</div>
      {/if}
    {/snippet}
    {#snippet end()}
      <SegmentedControl label="View" options={VIEW_OPTIONS} value={view} onchange={choose} />
      <OutputLight label="Output" {activity} {warning} onclick={onacknowledge} />
      <IconButton
        label="Settings"
        icon="gear"
        tooltip={`Settings ${keyLabel('settings.toggle', platform)}`}
        onclick={onsettings}
      />
    {/snippet}
  </TopBar>
</div>

<style>
  @layer components {
    .host {
      display: contents;
    }

    .mark {
      --icon-size: var(--space-6);

      display: flex;
      align-items: center;
      padding-inline: calc(var(--space-4) + var(--size-line))
        calc(var(--space-1) + var(--size-line));
      color: var(--foreground);
    }

    .separator {
      flex: none;
      inline-size: var(--size-line);
      block-size: var(--space-6);
      margin-inline-end: var(--space-1);
      background: var(--border);
    }

    /* `clip`, not `hidden`: focusing a cut-off control must not scroll the group. The margin keeps
       the focus outline whole. The column's 0 minimum lets the bar's start slot shrink: without it
       the group's whole width would be the slot's least. */
    .tempo {
      display: grid;
      grid-template-columns: minmax(0, max-content);
      min-inline-size: 0;
      overflow: clip;
      overflow-clip-margin: var(--space-1);
    }
  }
</style>
