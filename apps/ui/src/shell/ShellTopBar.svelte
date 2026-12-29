<script lang="ts">
  import { keyLabel, VIEWS, VIEW_LABELS, type Platform, type ViewId } from '@live-sid/core';
  import { Icon, IconButton, OutputLight, SegmentedControl, TopBar } from '@live-sid/design-system';

  interface Props {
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

  let { view, platform, frame, activity, warning, onview, onacknowledge, onsettings }: Props =
    $props();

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
      display: flex;
      align-items: center;
      padding-inline: var(--space-2);
      color: var(--foreground);
    }
  }
</style>
