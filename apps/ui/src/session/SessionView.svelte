<script lang="ts">
  import { keyLabel } from '@live-sid/core';
  import { readControl, type ControlRef } from '@live-sid/core/session';
  import {
    CellGrid,
    DragLayer,
    IconButton,
    TooltipRegion,
    type CellGridPlace,
  } from '@live-sid/design-system';
  import type { Attachment } from 'svelte/attachments';
  import DeckFoot from './parts/DeckFoot.svelte';
  import DeckHeader from './parts/DeckHeader.svelte';
  import FoldedTrack from './parts/FoldedTrack.svelte';
  import RowLaunch from './parts/RowLaunch.svelte';
  import TrackHeader from './parts/TrackHeader.svelte';
  import SlotCell from './SlotCell.svelte';
  import type { SessionView, ShownDeck, ShownRow, ShownTrack } from './session-view.svelte.js';

  interface Props {
    view: SessionView;
    /** Whether this view is the one on screen. */
    active: boolean;
  }

  let { view, active }: Props = $props();

  let grid = $state<ReturnType<typeof CellGrid>>();

  /** No frames are asked for while the view is off screen. */
  const show: Attachment = () => view.motion.show(active);

  /** A drag aims at the grid, and gives it the focus after a drop. */
  const aim: Attachment = () => (grid ? view.mount(grid) : undefined);

  /** Focuses the grid, where the cursor is. */
  export function focus(): void {
    grid?.focus();
  }

  /** Opens a deck's device list. */
  export function pickDevice(deck: string): void {
    const list = grid?.elementOf({ kind: 'foot', group: deck, stop: 'device' });
    if (!(list instanceof HTMLSelectElement)) return;
    list.focus();
    try {
      list.showPicker();
    } catch (error) {
      // The browser opens a picker only for a press or a key of the user's; the list keeps focus.
      console.warn('The device list could not be opened', error);
    }
  }

  function press(place: CellGridPlace, event: PointerEvent): void {
    // The focus follows the cursor, not what was pressed.
    event.preventDefault();
    view.press(place, event);
    focus();
  }

  /** A button in the grid takes no focus itself, so the grid takes it after every use. */
  function use(control: ControlRef, value?: number): void {
    view.use(control, value);
    focus();
  }

  /** Renaming is not wired: the header's double-click does nothing. */
  function rename(): void {}

  function onfocusin(event: FocusEvent): void {
    view.focusWithin(true);
    // A dropdown does take focus itself, and the cursor goes with it.
    if (!(event.target instanceof HTMLSelectElement)) return;
    const control = readControl(event.target.dataset['control'] ?? '');
    if (control?.of === 'deck') {
      view.goTo({ kind: 'foot', group: control.deck, stop: control.control });
    }
  }

  function onfocusout(event: FocusEvent): void {
    const area = event.currentTarget as Element;
    if (!area.contains(event.relatedTarget as Node | null)) view.focusWithin(false);
  }
</script>

{#snippet deckHeader(shown: ShownDeck, deck: string)}
  <DeckHeader
    number={shown.number}
    control={shown.addTrack}
    platform={view.platform}
    onaddtrack={() => use({ of: 'deck', deck, control: 'add-track' })}
  />
{/snippet}

{#snippet trackHeader(shown: ShownTrack, track: string)}
  {#if shown.folded}
    <FoldedTrack
      name={shown.name}
      color={shown.color}
      loaded={shown.loaded}
      since={shown.since}
      ending={shown.ending}
      light={shown.light}
    />
  {:else}
    <TrackHeader
      name={shown.name}
      color={shown.color}
      renaming={false}
      control={shown.control}
      platform={view.platform}
      onfold={() => use({ of: 'track', track, control: 'fold' })}
      onrenamestart={rename}
      onrename={rename}
    />
  {/if}
{/snippet}

{#snippet deckFoot(shown: ShownDeck, deck: string)}
  <DeckFoot
    face={shown.face}
    facts={shown.facts}
    since={shown.since}
    state={(control) => shown.states[control]}
    control={(control) => shown.controls[control]}
    active={shown.active}
    live={shown.live}
    platform={view.platform}
    number={shown.number}
    onuse={(control, value) => {
      // The list keeps the focus it took.
      if (control === 'device') view.use({ of: 'deck', deck, control }, value);
      else use({ of: 'deck', deck, control }, value);
    }}
  />
{/snippet}

{#snippet rowLaunch(shown: ShownRow, row: number)}
  <RowLaunch
    {row}
    enabled={shown.enabled}
    since={shown.since}
    control={shown.control}
    platform={view.platform}
    onlaunch={(instant) => use({ of: 'row', row, control: instant ? 'launch-now' : 'launch' })}
    onpoint={(on) => view.point(on ? row : null)}
  />
{/snippet}

<div class="host" {@attach show}>
  {#if view.ready}
    <div class="session" data-area="grid" {@attach aim} {onfocusin} {onfocusout}>
      <TooltipRegion>
        <CellGrid
          bind:this={grid}
          label="Session"
          groups={view.groups}
          rowCount={view.rowCount}
          rowEndWidth={54}
          tailWidth={28}
          active={view.active}
          isSelected={view.isSelected}
          isTarget={view.isTarget}
          insertion={view.insertion}
          cellLabel={view.cellLabel}
          onpress={press}
          onmove={view.move}
          onfit={view.fit}
        >
          {#snippet groupHeader(group: string)}
            {@render deckHeader(view.deck(group), group)}
          {/snippet}
          {#snippet columnHeader(column: string)}
            {@render trackHeader(view.track(column), column)}
          {/snippet}
          {#snippet cell(column: string, row: number)}
            <SlotCell {view} {column} {row} onused={focus} />
          {/snippet}
          {#snippet groupFooter(group: string)}
            {@render deckFoot(view.deck(group), group)}
          {/snippet}
          {#snippet rowEnd(row: number)}
            {@render rowLaunch(view.row(row), row)}
          {/snippet}
          {#snippet corner()}
            <span class="one">
              <IconButton
                variant="plain"
                size="icon-sm"
                tabindex={-1}
                label="Stop all"
                icon="stop-fill"
                disabled={!view.canStop}
                data-control="app/stop"
                data-tip="Stop all"
                data-tip-keys={keyLabel('transport.toggle', view.platform)}
                onclick={() => use({ of: 'app', control: 'stop' })}
              />
            </span>
          {/snippet}
          {#snippet tail()}
            <span class="one">
              <IconButton
                variant="plain"
                size="icon-sm"
                tabindex={-1}
                label="Add deck"
                icon="plus"
                data-stop=""
                data-control="app/add-deck"
                data-tip="Add deck"
                onclick={() => use({ of: 'app', control: 'add-deck' })}
              />
            </span>
          {/snippet}
        </CellGrid>
      </TooltipRegion>
    </div>
  {/if}
  {#if view.ghost}
    <DragLayer {...view.ghost} />
  {/if}
  <span class="visually-hidden" role="status">{view.announcement}</span>
</div>

<style>
  @layer components {
    .host {
      position: relative;
      block-size: 100%;
      min-block-size: 0;
    }

    .session {
      block-size: 100%;
    }

    /* The corner and the tail are one button wide: it takes back the inset the grid gives. */
    .one {
      display: flex;
      flex: 1;
      justify-content: center;
      margin-inline: calc(-1 * var(--space-3));
    }
  }
</style>
