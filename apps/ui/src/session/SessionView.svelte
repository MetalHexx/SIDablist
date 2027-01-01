<script lang="ts">
  import { keyLabel } from '@live-sid/core';
  import { readControl, type ControlRef } from '@live-sid/core/session';
  import type { TrackId } from '@live-sid/core/set';
  import {
    CellGrid,
    ContextMenu,
    DragLayer,
    IconButton,
    TooltipRegion,
    type CellGridPlace,
  } from '@live-sid/design-system';
  import { tick } from 'svelte';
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

  /** Opens the menu of what is selected, on the place the keyboard is. */
  export function openMenu(): void {
    const at = view.active && grid?.elementOf(view.active);
    if (!at) return;
    // The menu gives the focus back to what has it now.
    focus();
    view.openMenu(at);
  }

  /** Puts a track's header in its renaming state. */
  export async function rename(track: TrackId): Promise<void> {
    // The unfolding that came with the ask is drawn first, or the grid takes focus from the field.
    await tick();
    view.rename(track);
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

  function menu(place: CellGridPlace, event: MouseEvent): void {
    // A name being typed keeps its field: the Menu key and a right-click in it open nothing.
    if (event.target instanceof HTMLInputElement) return;
    view.aim(place);
    focus();
    view.openMenu({ x: event.clientX, y: event.clientY });
  }

  function choose(id: string, color?: number): void {
    view.chooseMenu(id, color);
    // What the menu was opened on may be gone.
    focus();
  }

  /** A name field that goes takes the focus with it, which is then the grid's again. */
  async function takeBackFocus(): Promise<void> {
    await tick();
    // Focus that has gone somewhere else stays there.
    if (document.activeElement === document.body) focus();
  }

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
    if (event.target instanceof HTMLInputElement && event.relatedTarget === null) {
      void takeBackFocus();
    }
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
      control={shown.control}
    />
  {:else}
    <TrackHeader
      name={shown.name}
      color={shown.color}
      renaming={view.renaming === track}
      control={shown.control}
      platform={view.platform}
      onfold={() => use({ of: 'track', track, control: 'fold' })}
      onrenamestart={() => view.rename(track)}
      onrename={view.endRename}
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

<svelte:window onpointerdowncapture={view.newPress} />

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
          onmenu={menu}
          onmove={view.move}
          onfit={view.fit}
          onresizecolumn={view.resizeColumn}
          onrestorecolumn={view.restoreColumn}
          oncancelresize={view.cancelResize}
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
          {#snippet rowEndFoot()}
            <span class="stop-all">
              <IconButton
                variant="secondary"
                size="icon-sm"
                fill="inline"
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
            <span class="add-deck">
              <IconButton
                variant="plain"
                size="icon-sm"
                fill="both"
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
  {#if view.menu}
    <ContextMenu {...view.menu} onselect={choose} onclose={view.closeMenu} />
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

    /* Level with the first line of the controls in a deck's foot. */
    .stop-all {
      --icon-size: var(--size-icon-sm);

      display: flex;
      flex: 1;
      align-self: stretch;
      align-items: flex-start;
      padding: calc(var(--space-8) + var(--space-1)) calc(var(--space-1) + var(--size-line)) 0;
      border-block-start: var(--size-line) solid var(--border);
    }

    /* As wide as the tail, whose inset it takes back. */
    .add-deck {
      display: flex;
      flex: 1;
      block-size: var(--size-fold-bar);
      margin-inline: calc(-1 * var(--space-3));
    }
  }
</style>
