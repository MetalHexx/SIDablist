<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import type { TimingSnapshot } from '@live-sid/core';
  import { Button, FormRow, SectionHeading, StatRow, Switch } from '@live-sid/design-system';
  import PlayerCard from './PlayerCard.svelte';

  interface Props {
    /** The throwaway player: the Browser's selection, played through the device in settings. */
    player: ComponentProps<typeof PlayerCard>;
    /** The latest timing playback reported, or null before any arrives. */
    timing: TimingSnapshot | null;
    /** Busy UI is on: the renderer's thread is being held on purpose. */
    busy: boolean;
    /** A test or a library tune is playing, so a late frame can be injected. */
    playing: boolean;
    onbusy: (on: boolean) => void;
    oninject: () => void;
  }

  let { player, timing, busy, playing, onbusy, oninject }: Props = $props();

  const uid = $props.id();
  const busySwitch = `${uid}-busy`;

  /** A millisecond figure as a value and its unit; "—" and no unit before any timing arrives. */
  const ms = (value: number | undefined): { value: string; unit?: string } =>
    value === undefined ? { value: '—' } : { value: value.toFixed(2), unit: 'ms' };
</script>

<div class="panel">
  <div class="group">
    <SectionHeading>Player</SectionHeading>
    <PlayerCard {...player} />
  </div>
  <div class="group">
    <SectionHeading>Timing</SectionHeading>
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
  </div>
  <div class="group">
    <SectionHeading>Stress</SectionHeading>
    <div>
      <FormRow layout="inline" label="Busy UI" for={busySwitch}>
        {#snippet control()}
          <Switch id={busySwitch} checked={busy} onchange={onbusy} />
        {/snippet}
      </FormRow>
      <FormRow layout="inline" label="Late frame">
        {#snippet control()}
          <Button
            size="sm"
            variant="outline"
            disabled={!playing}
            aria-label="Inject late frame"
            onclick={oninject}
          >
            Inject
          </Button>
        {/snippet}
      </FormRow>
    </div>
  </div>
</div>

<style>
  @layer components {
    .panel {
      display: flex;
      flex-direction: column;
      gap: var(--space-7);
      padding: var(--space-4) var(--space-5);
    }

    .group {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
    }
  }
</style>
