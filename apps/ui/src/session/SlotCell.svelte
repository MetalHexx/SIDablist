<script lang="ts">
  import type { SlotControl } from '@live-sid/core/session';
  import Clip from './parts/Clip.svelte';
  import type { SessionView } from './session-view.svelte.js';

  interface Props {
    view: SessionView;
    column: string;
    row: number;
    /** A button of the clip was pressed. */
    onused: () => void;
  }

  let { view, column, row, onused }: Props = $props();

  const shown = $derived(view.clip(column, row));
  const position = $derived(
    shown === null || shown.face.loaded === null ? undefined : view.motion.position(shown.id),
  );

  function use(control: SlotControl): void {
    view.useSlot(column, row, control);
    onused();
  }
</script>

<!-- One cell: its clip, or nothing. -->
{#if shown !== null}
  <Clip
    name={shown.name}
    color={shown.color}
    face={shown.face}
    ending={shown.ending}
    light={shown.light}
    since={shown.since}
    controls={shown.controls}
    platform={view.platform}
    {position}
    onplay={(instant) => use(instant ? 'launch-now' : 'play')}
    onrestart={() => use('restart')}
  />
{/if}
