<script lang="ts">
  import { Icon } from '@live-sid/design-system';
  import WaitingGlow from './WaitingGlow.svelte';
  import WaitingMark from './WaitingMark.svelte';

  interface Props {
    name: string;
    /** A swatch place. */
    color: number;
    /** Whether a clip of the track is loaded, and how. */
    loaded: 'playing' | 'paused' | null;
    /** `performance.now()` of the launch being waited on; null when none of the track waits. */
    since: number | null;
    /** A waiting clip, or one being dragged, would take over from the track's. */
    ending: boolean;
    /** A row is being pointed at: whether it starts a clip of the track. */
    light: 'lit' | 'dim' | null;
    /** The fold button's permanent name, which the whole strip goes by. */
    control: string;
  }

  let { name, color, loaded, since, ending, light, control }: Props = $props();
</script>

<!-- A folded track's strip. It is no button: the grid reports a press on it. -->
<div
  class="strip"
  data-control={control}
  data-swatch={color}
  data-loaded={loaded ?? undefined}
  data-light={light ?? undefined}
>
  {#if since !== null}
    <!-- Keyed, as the flash takes `since` only when it starts. -->
    {#key since}
      <WaitingGlow {since} outline={loaded === 'playing'} />
    {/key}
  {/if}
  <!-- Keeps its place when empty, so the name does not move. -->
  <span class="state">
    {#if since !== null}
      <span class="waiting" role="img" aria-label="Waiting">
        {#key since}
          <WaitingMark {since} />
        {/key}
      </span>
    {:else if ending}
      <Icon name="stop" label="About to stop" />
    {:else if loaded === 'playing'}
      <Icon name="play-fill" label="Playing" />
    {:else if loaded === 'paused'}
      <Icon name="pause-fill" label="Paused" />
    {/if}
  </span>
  <span class="name">{name}</span>
</div>

<style>
  @layer components {
    .strip {
      position: relative;
      isolation: isolate;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-3);
      inline-size: var(--size-panel-head);
      block-size: 100%;
      min-block-size: 0;
      overflow: clip;
      padding-block: var(--space-3);
      border-block-start: var(--space-1) solid var(--swatch);
      background: var(--swatch-tint);
      color: var(--foreground);
      cursor: grab;
    }

    .strip[data-loaded='paused'] {
      background: var(--swatch-tint-strong);
    }

    .strip[data-loaded='playing'] {
      background: var(--swatch);
      color: var(--swatch-foreground);
    }

    .strip[data-light='lit'] {
      box-shadow: inset 0 0 0 var(--size-accent-line) var(--swatch);
    }

    .strip[data-light='lit']:not([data-loaded='playing']) {
      background: var(--swatch-tint-strong);
    }

    .strip[data-light='lit'][data-loaded='playing'] {
      box-shadow: inset 0 0 0 var(--size-accent-line) var(--swatch-foreground);
    }

    .strip[data-light='dim'] {
      opacity: 0.28;
    }

    .state {
      display: flex;
      flex: none;
      justify-content: center;
      block-size: var(--size-icon);
    }

    .waiting {
      display: flex;
    }

    /* Vertical, so its inline size is its height. */
    .name {
      min-inline-size: 0;
      overflow: hidden;
      font-size: var(--text-label);
      font-weight: var(--weight-strong);
      text-overflow: ellipsis;
      white-space: nowrap;
      writing-mode: vertical-rl;
    }
  }
</style>
