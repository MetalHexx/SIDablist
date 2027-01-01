<script lang="ts">
  import { keyLabel, type Platform } from '@live-sid/core';
  import { Button, Icon } from '@live-sid/design-system';
  import WaitingMark from './WaitingMark.svelte';

  interface Props {
    /** From 0. */
    row: number;
    /** There is something to launch. */
    enabled: boolean;
    /** `performance.now()` of the launch being waited on; null when none of the row waits. */
    since: number | null;
    /** The button's permanent name. */
    control: string;
    platform: Platform;
    /** `instant`: Shift was held. */
    onlaunch: (instant: boolean) => void;
    /** The pointer came onto the button, or left it. */
    onpoint: (on: boolean) => void;
  }

  let { row, enabled, since, control, platform, onlaunch, onpoint }: Props = $props();

  const label = $derived(`Launch row ${row + 1}`);
  // The mark is decorative, so the name says what it shows.
  const name = $derived(since === null ? label : `${label}, waiting`);
</script>

<div class="row-launch" data-empty={enabled ? undefined : ''}>
  <!-- `aria-disabled` rather than `disabled`: the keyboard can stand on an empty row. -->
  <Button
    variant={enabled ? 'secondary' : 'plain'}
    size="icon"
    fill="both"
    tabindex={-1}
    aria-label={name}
    aria-disabled={enabled ? undefined : true}
    data-stop=""
    data-control={control}
    data-tip={label}
    data-tip-keys={keyLabel('launch.selected', platform)}
    onclick={(event) => {
      if (enabled) onlaunch(event.shiftKey);
    }}
    onpointerenter={() => onpoint(true)}
    onpointerleave={() => onpoint(false)}
  >
    <span class="face">
      {#if since !== null}
        {#key since}
          <WaitingMark {since} />
        {/key}
      {:else}
        <Icon name="play-fill" />
      {/if}
      <span class="number">{row + 1}</span>
    </span>
  </Button>
</div>

<style>
  @layer components {
    .row-launch {
      /* Leaves the button's transitions invalid, and so off: one would play as a row is reused. */
      --motion-fast: initial;

      display: grid;
      inline-size: 100%;
      block-size: 100%;
    }

    .row-launch[data-empty] {
      color: var(--dimmed-foreground);
    }

    /* The mark at the start, so the marks of every row stand in one line. */
    .face {
      --icon-size: var(--size-icon-sm);

      display: flex;
      align-items: center;
      gap: var(--space-2);
      inline-size: 100%;
      padding-inline-start: calc(var(--space-3) - var(--size-line));
      font-weight: var(--weight-regular);
    }

    .number {
      font-size: var(--text-small);
      font-variant-numeric: tabular-nums;
    }
  }
</style>
