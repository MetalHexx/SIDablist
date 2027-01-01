<script lang="ts">
  import { keyLabel, turnOf, type Platform } from '@live-sid/core';
  import type { ClipFace } from '@live-sid/core/session';
  import { Button, Icon, IconButton, ProgressBar, type Live } from '@live-sid/design-system';
  import WaitingGlow from './WaitingGlow.svelte';
  import WaitingMark from './WaitingMark.svelte';

  interface Props {
    name: string;
    /** A swatch place. */
    color: number;
    face: ClipFace;
    /** A waiting clip, or one being dragged, would take over from this one. */
    ending: boolean;
    /** A row is being pointed at: whether it starts this clip. */
    light: 'lit' | 'dim' | null;
    /** `performance.now()` of the launch being waited on; null when it does not wait. */
    since: number | null;
    /** The permanent names of its two buttons. */
    controls: { readonly play: string; readonly restart: string };
    platform: Platform;
    /** Where the tune is, in frames, while it is loaded. */
    position?: Live<number> | undefined;
    /** `instant`: Shift was held. */
    onplay: (instant: boolean) => void;
    onrestart: () => void;
  }

  let {
    name,
    color,
    face,
    ending,
    light,
    since,
    controls,
    platform,
    position,
    onplay,
    onrestart,
  }: Props = $props();

  const PRESS_LABELS = {
    launch: 'Launch',
    pause: 'Pause',
    resume: 'Play',
    cancel: 'Cancel launch',
  } as const;

  const pressLabel = $derived(PRESS_LABELS[face.press]);
  const pressKeys = $derived(
    keyLabel(
      face.press === 'launch' || face.press === 'cancel' ? 'launch.selected' : 'deck.play',
      platform,
    ),
  );

  // Each on its own: a face is built anew with every snapshot, and the bar repaints its value, over
  // whatever `position` painted, as soon as one of these changes.
  const facts = $derived(face.scanning ? null : face.facts);
  const turn = $derived(facts === null ? null : turnOf(facts));
  const value = $derived(face.scanning ? null : 0);
  const max = $derived(facts?.lengthFrames ?? 1);
  const mark = $derived(turn === 'repeats' ? facts!.repeatFrame : null);
  const openEnded = $derived(turn === 'unknown');
</script>

<!-- Keeps no state: the grid draws another clip in the same elements as it scrolls. The selected
     ring, the drop target and the empty slot are the grid's. -->
<div
  class="clip"
  data-swatch={color}
  data-loaded={face.loaded ?? undefined}
  data-light={light ?? undefined}
>
  {#if since !== null}
    <!-- Keyed, as the flash takes `since` only when it starts. -->
    {#key since}
      <WaitingGlow {since} outline={face.loaded === 'playing'} />
    {/key}
  {/if}
  <span class="play">
    <!-- Not an IconButton, which has no room for the waiting mark. -->
    <Button
      variant="plain"
      size="icon"
      fill="both"
      tabindex={-1}
      aria-label={pressLabel}
      disabled={!face.enabled}
      data-control={controls.play}
      data-tip={pressLabel}
      data-tip-keys={pressKeys}
      onclick={(event) => onplay(event.shiftKey)}
    >
      <span class="glyph">
        {#if since !== null}
          {#key since}
            <WaitingMark {since} />
          {/key}
        {:else}
          <Icon name={face.loaded === 'playing' ? 'pause-fill' : 'play-fill'} />
        {/if}
      </span>
    </Button>
  </span>
  <span class="name" data-tip={name} data-tip-cut>{name}</span>
  <span class="marks">
    {#if ending}
      <span class="mark"><Icon name="stop" label="About to stop" /></span>
    {/if}
    {#if face.noBeat}
      <span class="mark" data-tip="No beat"><Icon name="metronome-off" label="No beat" /></span>
    {/if}
    {#if face.problem !== null}
      <span class="mark" data-tip={face.problem}>
        <Icon name="warning" label={face.problem} />
      </span>
    {/if}
  </span>
  <div class="transport">
    {#if face.loaded !== null}
      <span class="restart">
        <IconButton
          variant="plain"
          fill="both"
          tabindex={-1}
          label="Back to start"
          icon="to-start-fill"
          data-control={controls.restart}
          data-tip="Back to start"
          data-tip-keys={keyLabel('deck.restart', platform)}
          onclick={() => onrestart()}
        />
      </span>
    {/if}
    <!-- Keyed, so that a bar no longer loaded keeps nothing its position last painted. -->
    {#key face.loaded === null}
      <ProgressBar
        size="fill"
        tone="inherit"
        label="{name} progress"
        {value}
        {max}
        {mark}
        {openEnded}
        live={face.loaded === null ? undefined : position}
      />
    {/key}
  </div>
</div>

<style>
  @layer components {
    .clip {
      /* Leaves the buttons' transitions invalid, and so off: one would play as a cell is reused. */
      --motion-fast: initial;

      position: relative;
      isolation: isolate;
      display: grid;

      /* With the padding above and below, rows of 25 and 19 in a clip of 44. */
      grid-template:
        minmax(0, 23fr) minmax(0, 17fr) /
        calc(var(--size-control) + var(--space-1)) minmax(0, 1fr) auto;
      inline-size: 100%;
      block-size: 100%;
      min-inline-size: 0;
      overflow: clip;

      /* Clear of the ring the grid draws over the edge. */
      padding: var(--size-accent-line) var(--space-3) var(--size-accent-line) var(--space-1);
      border-radius: var(--radius-sm);
      background: var(--swatch-tint);
      color: var(--foreground);
      cursor: grab;
    }

    /* The stripe, over the waiting glow. */
    .clip:not([data-loaded='playing'])::after {
      content: '';
      position: absolute;
      z-index: -1;
      inset-block: 0;
      inset-inline-start: 0;
      inline-size: var(--space-1);
      background: var(--swatch);
      pointer-events: none;
    }

    .clip[data-loaded='paused'] {
      background: var(--swatch-tint-strong);
      box-shadow: inset 0 0 0 var(--size-line) var(--swatch);
    }

    .clip[data-loaded='playing'] {
      background: var(--swatch);
      color: var(--swatch-foreground);
    }

    .clip[data-light='lit'] {
      box-shadow: inset 0 0 0 var(--size-accent-line) var(--swatch);
    }

    .clip[data-light='lit']:not([data-loaded='playing']) {
      background: var(--swatch-tint-strong);
    }

    .clip[data-light='lit'][data-loaded='playing'] {
      box-shadow: inset 0 0 0 var(--size-accent-line) var(--swatch-foreground);
    }

    .clip[data-light='dim'] {
      opacity: 0.28;
    }

    /* Out to the clip's own edges, over its padding. */
    .play {
      display: grid;
      grid-column: 1;
      grid-row: 1 / -1;
      min-inline-size: 0;
      min-block-size: 0;
      margin-block: calc(-1 * var(--size-accent-line));
      margin-inline-start: calc(-1 * var(--space-1));
    }

    /* Clear of the stripe. */
    .glyph {
      display: flex;
      padding-inline-start: var(--space-1);
    }

    .name {
      grid-column: 2;
      grid-row: 1;
      align-self: end;
      min-inline-size: 0;
      overflow: hidden;
      font-size: var(--text-label);
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .clip[data-loaded='playing'] > .name {
      font-weight: var(--weight-strong);
    }

    .marks {
      display: flex;
      grid-column: 3;
      grid-row: 1;
      align-self: end;
      margin-block-end: var(--space-0);
    }

    .mark {
      display: inline-flex;
      margin-inline-start: var(--space-1);
    }

    .transport {
      display: flex;
      grid-column: 2 / -1;
      grid-row: 2;
      align-items: center;
      gap: var(--space-0);
      min-inline-size: 0;
      min-block-size: 0;
    }

    .restart {
      display: grid;
      flex: none;
      align-self: stretch;
      inline-size: var(--space-7);
      min-block-size: 0;
      margin-inline: calc(-1 * (var(--space-0) + var(--size-line)))
        calc(var(--space-0) + var(--size-line));
    }
  }
</style>
