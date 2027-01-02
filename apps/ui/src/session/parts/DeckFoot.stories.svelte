<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { ComponentProps } from 'svelte';
  import { expect, fn, userEvent, waitFor } from 'storybook/test';
  import type { TuneFacts } from '@live-sid/core';
  import type { ControlState, DeckFace } from '@live-sid/core/session';
  import { DECK_MIN_WIDTH, type DeckControl, type SetClip } from '@live-sid/core/set';
  import { TooltipRegion, type Live } from '@live-sid/design-system';
  import DeckFoot from './DeckFoot.svelte';

  const REPEATS: TuneFacts = { lengthFrames: 9000, repeatFrame: 900, frameMs: 20, bpm: 138 };

  const clip = (name: string): SetClip => ({
    id: name,
    tune: { sidHash: name, subtune: 1 },
    voices: [0, 1, 2],
    ratio: null,
    name,
    color: 14,
  });

  const EMPTY: DeckFace = {
    output: 'ready',
    clips: [],
    status: 'empty',
    next: [],
    bpm: null,
    offBeat: false,
    devices: [
      { id: 'breadbin', name: 'Breadbin', taken: false, missing: false },
      { id: 'c128', name: 'C128', taken: true, missing: false },
      { id: 'sx64', name: 'SX-64', taken: false, missing: false },
    ],
  };
  const PLAYING: DeckFace = { ...EMPTY, clips: [clip('Commando')], status: 'playing', bpm: 138 };

  /** Each control's state, as a deck that plays and leads has it, but for what `changes` says. */
  function states(
    changes: Partial<Record<DeckControl, Partial<ControlState>>> = {},
  ): (control: DeckControl) => ControlState {
    const usual: Record<DeckControl, Partial<ControlState>> = {
      restart: {},
      play: { on: true },
      stop: {},
      mute: { on: false },
      sync: { on: true },
      master: { on: true },
      half: {},
      double: { enabled: false },
      device: { value: 1 },
    };
    return (control) => ({
      enabled: true,
      on: null,
      value: null,
      range: null,
      ...usual[control],
      ...changes[control],
    });
  }

  const OFF = { enabled: false } as const;
  const NOT_LEADING = { master: { on: false } } as const;
  const UNLOADED = {
    restart: OFF,
    play: { enabled: false, on: false },
    stop: OFF,
    master: { enabled: false, on: false },
    half: OFF,
  } as const;

  const painting = <T,>(value: T): Live<T> => {
    return (paint) => {
      paint(value);
      return () => {};
    };
  };
  const moving = (time: string, lap: string, position = 4500) => ({
    position: painting(position),
    time: painting(time),
    lap: painting(lap),
  });

  const LOADED = { face: PLAYING, facts: REPEATS, live: moving('−1:37', '×1') };
  const NOTHING = { face: EMPTY, facts: null, live: null, state: states(UNLOADED) };

  const { Story } = defineMeta({
    title: 'Session/Deck foot',
    component: DeckFoot,
    args: {
      ...LOADED,
      since: null,
      state: states(),
      control: (control: DeckControl) => `deck.${control}`,
      active: null,
      platform: 'windows',
      number: 1,
      onuse: fn(),
    },
  });

  /** Where every line and control lies within the foot. */
  function layoutOf(canvasElement: HTMLElement): number[][] {
    const foot = canvasElement.querySelector('.foot')!.getBoundingClientRect();
    return [...canvasElement.querySelectorAll('.names, .line, [data-stop], [role="progressbar"]')]
      .map((part) => part.getBoundingClientRect())
      .map((box) => [box.x - foot.x, box.y - foot.y, box.width, box.height]);
  }
</script>

<script lang="ts">
  let narrowedAndEmptied = $state(false);
</script>

<!-- A deck of the least width. -->
{#snippet stage(args: ComponentProps<typeof DeckFoot>)}
  <TooltipRegion>
    <div class="stage" style:--stage-width="{DECK_MIN_WIDTH}px">
      <DeckFoot {...args} />
    </div>
  </TooltipRegion>
{/snippet}

<Story
  template={stage}
  name="Empty"
  args={NOTHING}
  play={async ({ canvas, canvasElement }) => {
    for (const name of ['Back to start', 'Play', 'Stop', 'Half time', 'Double time']) {
      await expect(canvas.getByRole('button', { name })).toBeDisabled();
    }
    await expect(canvas.getByRole('status', { name: 'Time' })).toHaveTextContent('');
    await expect(canvas.getByRole('status', { name: 'Tempo' })).toHaveTextContent(/–\s*BPM/);
    await expect(canvasElement.querySelector('.names')!.getBoundingClientRect().height).toBe(16);
  }}
/>

<Story
  template={stage}
  name="Playing and leading"
  play={async ({ canvas, canvasElement, args }) => {
    const user = userEvent.setup();
    const press = async (name: string, control: DeckControl) => {
      await user.click(canvas.getByRole('button', { name }));
      await expect(args.onuse).toHaveBeenLastCalledWith(control);
    };
    await press('Back to start', 'restart');
    await press('Pause', 'play');
    await press('Stop', 'stop');
    await press('Mute', 'mute');
    await press('Sync', 'sync');
    await press('Master', 'master');
    await press('Half time', 'half');
    await expect(args.onuse).toHaveBeenCalledTimes(7);
    await expect(canvas.getByRole('button', { name: 'Double time' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'Sync' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    const device = canvas.getByRole('combobox', { name: 'Device' });
    await expect(device).toHaveValue('1');
    await expect(canvas.getByRole('option', { name: 'C128', hidden: true })).toBeDisabled();
    await user.selectOptions(device, 'SX-64');
    await expect(args.onuse).toHaveBeenLastCalledWith('device', 3);

    for (const control of canvasElement.querySelectorAll<HTMLElement>('[data-stop]')) {
      await expect(control).toHaveAttribute('data-control', `deck.${control.dataset.stop}`);
      await expect(control).toHaveAttribute('tabindex', '-1');
    }

    const tooltip = canvasElement.querySelector('[role="tooltip"]')!;
    await user.hover(canvas.getByRole('button', { name: 'Mute' }));
    await waitFor(() => expect(tooltip).toHaveTextContent('Mute F1'), { timeout: 2000 });
  }}
/>

<Story
  template={stage}
  name="Playing a second lap"
  args={{
    face: { ...PLAYING, clips: [clip('Cybernoid')] },
    live: moving('−1:02', '×2'),
    state: states(NOT_LEADING),
    number: 9,
  }}
  play={async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole('status', { name: 'Lap' })).toHaveTextContent('×2');
    // Past the eighth deck there is no function key: the tip names the key that mutes the selected one.
    const tooltip = canvasElement.querySelector('[role="tooltip"]')!;
    await userEvent.hover(canvas.getByRole('button', { name: 'Mute' }));
    await waitFor(() => expect(tooltip).toHaveTextContent('Mute 0'), { timeout: 2000 });
  }}
/>

<Story
  template={stage}
  name="One waiting"
  args={{
    face: { ...PLAYING, clips: [clip('Cybernoid')], next: [clip('R-Type')] },
    since: performance.now(),
    live: moving('−0:21', '×2', 8000),
    state: states(NOT_LEADING),
  }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Waiting' })).toBeInTheDocument();
    await expect(canvas.getByText('R-Type')).toBeVisible();
  }}
/>

<Story
  template={stage}
  name="Paused"
  args={{
    face: { ...PLAYING, status: 'paused' },
    state: states({
      play: { on: false },
      master: { enabled: false, on: false },
      double: { enabled: true },
    }),
  }}
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Play' }));
    await expect(args.onuse).toHaveBeenLastCalledWith('play');
    await userEvent.click(canvas.getByRole('button', { name: 'Double time' }));
    await expect(args.onuse).toHaveBeenLastCalledWith('double');
  }}
/>

<Story
  template={stage}
  name="Stopped"
  args={{
    face: { ...PLAYING, status: 'stopped', bpm: null },
    live: moving('−3:00', '×1', 0),
    state: states({ ...UNLOADED, play: { on: false } }),
  }}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByText('Commando')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Stop' })).toBeDisabled();
    await userEvent.click(canvas.getByRole('button', { name: 'Play' }));
    await expect(args.onuse).toHaveBeenLastCalledWith('play');
  }}
/>

<Story
  template={stage}
  name="Muted"
  args={{ state: states({ ...NOT_LEADING, mute: { on: true } }) }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Mute' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }}
/>

<Story
  template={stage}
  name="Sync off"
  args={{
    face: { ...PLAYING, bpm: 142 },
    live: moving('−1:34', '×1'),
    state: states({ sync: { on: false }, master: { on: false }, half: OFF }),
  }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Sync' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  }}
/>

<Story
  template={stage}
  name="Sync dimmed"
  args={{ face: { ...PLAYING, offBeat: true }, state: states(NOT_LEADING) }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Sync' })).toHaveAttribute('data-dimmed');
  }}
/>

<Story
  template={stage}
  name="No beat"
  args={{
    face: { ...PLAYING, clips: [clip('Driller')], bpm: null },
    facts: { ...REPEATS, bpm: null },
    live: moving('−7:48', '×1', 1200),
    state: states({
      sync: { enabled: false, on: false },
      master: { enabled: false, on: false },
      half: OFF,
    }),
  }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Sync' })).toBeDisabled();
    await expect(canvas.getByRole('status', { name: 'Tempo' })).toHaveTextContent(/–\s*BPM/);
  }}
/>

<Story
  template={stage}
  name="No known end"
  args={{
    face: { ...PLAYING, clips: [clip('Knucklebusters')] },
    facts: { ...REPEATS, lengthFrames: null, repeatFrame: null },
    live: moving('1:36', ''),
    state: states(NOT_LEADING),
  }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Progress' })).not.toHaveAttribute(
      'aria-valuenow',
    );
    await expect(canvas.getByRole('status', { name: 'Time' })).toHaveTextContent('1:36');
  }}
/>

<Story
  template={stage}
  name="No device"
  args={{
    ...NOTHING,
    face: { ...EMPTY, output: 'none' },
    state: states({ ...UNLOADED, device: { value: 0 } }),
  }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('combobox', { name: 'Device' })).toHaveValue('0');
  }}
/>

<Story
  template={stage}
  name="Device missing"
  args={{
    ...NOTHING,
    face: {
      ...EMPTY,
      output: 'missing',
      devices: [{ id: 'breadbin', name: 'Breadbin', taken: false, missing: true }],
    },
  }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('combobox', { name: 'Device' })).toHaveValue('1');
  }}
/>

<Story
  template={stage}
  name="Keyboard on a disabled control"
  args={{ state: states({ master: { enabled: false, on: false } }), active: 'master' }}
  play={async ({ canvas }) => {
    const master = canvas.getByRole('button', { name: 'Master' });
    await expect(master).toBeDisabled();
    const ring = (button: HTMLElement) =>
      getComputedStyle(button.parentElement!, '::after').borderTopStyle;
    await expect(ring(master)).toBe('solid');
    await expect(ring(canvas.getByRole('button', { name: 'Sync' }))).toBe('none');
  }}
/>

<!-- Drawn three tracks wide; the button narrows and empties the deck, and nothing may move. -->
<Story
  name="Three tracks wide"
  play={async ({ canvas, canvasElement }) => {
    const wide = layoutOf(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Narrow and empty' }));
    await expect(layoutOf(canvasElement)).toEqual(wide);
  }}
>
  {#snippet template(args)}
    <div
      class="stage"
      style:--stage-width="{narrowedAndEmptied ? DECK_MIN_WIDTH : 3 * DECK_MIN_WIDTH}px"
    >
      <DeckFoot
        {...args as ComponentProps<typeof DeckFoot>}
        {...narrowedAndEmptied ? NOTHING : {}}
      />
    </div>
    <button type="button" onclick={() => (narrowedAndEmptied = true)}>Narrow and empty</button>
  {/snippet}
</Story>

<style>
  @layer components {
    .stage {
      inline-size: var(--stage-width);
    }
  }
</style>
