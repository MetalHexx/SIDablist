<script lang="ts">
  import { keyLabel, VIEWS, VIEW_LABELS, type Platform, type ViewId } from '@live-sid/core';
  import { IconButton, OutputLight, SegmentedControl, TopBar } from '@live-sid/design-system';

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
  // macOS draws its window buttons at the start of a custom bar; the bar leaves them this much room.
  const trafficInset = $derived(custom && platform === 'mac' ? '88px' : undefined);

  function choose(value: string) {
    const next = VIEWS.find((id) => id === value);
    if (next !== undefined) onview(next);
  }
</script>

<div class="host" style:--size-traffic-inset={trafficInset}>
  <TopBar windowControls={custom ? 'overlay' : 'none'}>
    {#snippet center()}
      <SegmentedControl label="View" options={VIEW_OPTIONS} value={view} onchange={choose} />
    {/snippet}
    {#snippet end()}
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
  }
</style>
