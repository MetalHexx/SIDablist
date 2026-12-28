<script lang="ts">
  import type { TimingSnapshot } from '@live-sid/core';
  import { Button, StatRow, Switch } from '@live-sid/design-system';

  interface Props {
    /** The latest timing playback reported, or null before any arrives. */
    timing: TimingSnapshot | null;
    /** Busy UI is on: the renderer's thread is being held on purpose. */
    busy: boolean;
    /** A test is playing, so a late frame can be injected. */
    testing: boolean;
    onbusy: (on: boolean) => void;
    oninject: () => void;
  }

  let { timing, busy, testing, onbusy, oninject }: Props = $props();

  const uid = $props.id();
  const busyLabel = `${uid}-busy`;

  /** A millisecond figure as a value and its unit; "—" and no unit before any timing arrives. */
  const ms = (value: number | undefined): { value: string; unit?: string } =>
    value === undefined ? { value: '—' } : { value: value.toFixed(2), unit: 'ms' };
</script>

<div class="panel">
  <div>
    <StatRow label="Jitter" {...ms(timing?.jitterMs)} />
    <StatRow label="Worst gap" {...ms(timing?.worstGapMs)} />
    <StatRow
      label="Late frames"
      value={timing?.lateFrames ?? '—'}
      tone={timing !== null && timing.lateFrames > 0 ? 'warning' : 'default'}
    />
    <StatRow label="Drift" {...ms(timing?.driftMs)} />
  </div>
  <div class="controls">
    <div class="busy">
      <span id={busyLabel} class="name">Busy UI</span>
      <Switch labelledby={busyLabel} checked={busy} onchange={onbusy} />
    </div>
    <Button variant="outline" disabled={!testing} onclick={oninject}>Inject late frame</Button>
  </div>
</div>

<style>
  @layer components {
    .panel {
      display: flex;
      flex-direction: column;
      gap: var(--space-5);
    }

    .controls {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      padding-inline: var(--space-4);
    }

    .busy {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-4);
    }

    .name {
      font-size: var(--text-body);
    }
  }
</style>
