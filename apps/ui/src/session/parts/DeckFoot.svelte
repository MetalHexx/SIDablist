<script lang="ts">
  import { keyLabel, turnOf, type Platform, type TuneFacts } from '@live-sid/core';
  import { NO_DEVICE_LABEL, type ControlState, type DeckFace } from '@live-sid/core/session';
  import { DECK_MIN_WIDTH, type DeckControl } from '@live-sid/core/set';
  import {
    Button,
    IconButton,
    ProgressRing,
    Readout,
    Select,
    type Live,
  } from '@live-sid/design-system';
  import { tempoText } from '../format.js';
  import WaitingMark from './WaitingMark.svelte';

  interface Props {
    face: DeckFace;
    /** Of what the deck has loaded. */
    facts: TuneFacts | null;
    /** `performance.now()` of when the first of `face.next` began to wait. */
    since: number | null;
    state: (control: DeckControl) => ControlState;
    /** A control's permanent name. */
    control: (control: DeckControl) => string;
    /** Where the keyboard is. */
    active: DeckControl | null;
    /** Where the loaded tune is, as it moves; null with nothing loaded. */
    live: {
      readonly position: Live<number>;
      readonly time: Live<string>;
      readonly lap: Live<string>;
    } | null;
    platform: Platform;
    /** The deck's own, for F1 to F8. */
    number: number;
    /** `value` is the device's place among the choices, 0 for none. */
    onuse: (control: DeckControl, value?: number) => void;
  }

  let {
    face,
    facts,
    since,
    state: stateOf,
    control: nameOf,
    active,
    live,
    platform,
    number,
    onuse,
  }: Props = $props();

  const loaded = $derived(face.clips[0]);
  const next = $derived(face.next[0]);
  const playing = $derived(face.status === 'playing');
  const playLabel = $derived(playing ? 'Pause' : 'Play');

  // Each on its own: the ring repaints its value, over whatever `position` painted, as soon as one
  // of these changes, and the facts are built anew with every snapshot.
  const turn = $derived(facts === null ? null : turnOf(facts));
  const max = $derived(facts?.lengthFrames ?? 1);
  const mark = $derived(turn === 'repeats' ? facts!.repeatFrame : null);
  const openEnded = $derived(turn === 'unknown');

  const muteKeys = $derived(number <= 8 ? `F${number}` : keyLabel('deck.mute', platform));
  const devices = $derived([
    { value: '0', label: NO_DEVICE_LABEL },
    ...face.devices.map((device, index) => ({
      value: String(index + 1),
      label: device.name,
      disabled: device.taken,
    })),
  ]);
  const tone = $derived(
    face.output === 'none' ? 'unset' : face.output === 'missing' ? 'missing' : 'default',
  );

  /** What every control carries. */
  function carried(control: DeckControl) {
    return {
      'data-stop': control,
      'data-control': nameOf(control),
      disabled: !stateOf(control).enabled,
      tabindex: -1,
    };
  }

  const pressed = (control: DeckControl): boolean => stateOf(control).on ?? false;

  /** Rings the control the keyboard is on, which may be disabled and so unable to hold focus. */
  const ringed = (control: DeckControl): '' | undefined => (active === control ? '' : undefined);
</script>

<div class="foot" style:--deck-foot-min="{DECK_MIN_WIDTH}px">
  <!-- One width however wide the deck, so no control moves. -->
  <div class="controls">
    <div class="names">
      {#if loaded !== undefined}
        <span class="bar" data-swatch={loaded.color}></span>
        <span class="name" data-tip={loaded.name} data-tip-cut>{loaded.name}</span>
      {/if}
      {#if next !== undefined}
        <span class="next">
          {#if since !== null}
            <span class="waiting" role="img" aria-label="Waiting">
              {#key since}
                <WaitingMark {since} />
              {/key}
            </span>
          {/if}
          <span class="name" data-tip={next.name} data-tip-cut>{next.name}</span>
        </span>
      {/if}
    </div>

    <div class="line">
      <span class="control" data-active={ringed('restart')}>
        <IconButton
          {...carried('restart')}
          variant="secondary"
          size="icon-sm"
          label="Back to start"
          icon="to-start-fill"
          data-tip="Back to start"
          data-tip-keys={keyLabel('deck.restart', platform)}
          onclick={() => onuse('restart')}
        />
      </span>
      <span class="control" data-active={ringed('play')}>
        <IconButton
          {...carried('play')}
          variant="secondary"
          size="icon-sm"
          label={playLabel}
          icon={playing ? 'pause-fill' : 'play-fill'}
          data-tip={playLabel}
          data-tip-keys={keyLabel('deck.play', platform)}
          onclick={() => onuse('play')}
        />
      </span>
      <span class="control" data-active={ringed('stop')}>
        <IconButton
          {...carried('stop')}
          variant="secondary"
          size="icon-sm"
          label="Stop"
          icon="stop-fill"
          data-tip="Stop"
          data-tip-keys={keyLabel('deck.stop', platform)}
          onclick={() => onuse('stop')}
        />
      </span>
      <!-- Keyed, so that a ring no longer loaded keeps nothing its position last painted. -->
      <span class="ring">
        {#key live === null}
          <ProgressRing label="Progress" value={0} {max} {mark} {openEnded} live={live?.position} />
        {/key}
      </span>
      <span class="time">
        <Readout font="ui" label="Time" value="" live={live?.time} />
      </span>
      <span class="lap">
        <Readout font="ui" size="sm" tone="muted" label="Lap" value="" live={live?.lap} />
      </span>
    </div>

    <div class="line">
      <span class="control mute" data-active={ringed('mute')}>
        <IconButton
          {...carried('mute')}
          variant="toggle"
          size="icon-sm"
          label="Mute"
          icon={pressed('mute') ? 'speaker-off' : 'speaker'}
          pressed={pressed('mute')}
          data-tip="Mute"
          data-tip-keys={muteKeys}
          onclick={() => onuse('mute')}
        />
      </span>
      <span class="control wide" data-active={ringed('sync')}>
        <Button
          {...carried('sync')}
          variant="toggle"
          size="sm"
          fill="inline"
          caps
          pressed={pressed('sync')}
          dimmed={face.offBeat}
          onclick={() => onuse('sync')}
        >
          Sync
        </Button>
      </span>
      <span class="control wide" data-active={ringed('master')}>
        <Button
          {...carried('master')}
          variant="toggle"
          size="sm"
          fill="inline"
          caps
          pressed={pressed('master')}
          onclick={() => onuse('master')}
        >
          Master
        </Button>
      </span>
    </div>

    <div class="line">
      <span class="tempo">
        <Readout size="lg" font="ui" unit="BPM" label="Tempo" value={tempoText(face.bpm)} />
      </span>
      <!-- Named by hidden words, not `aria-label`, which would have to hold the drawn sign. -->
      <span class="control factor" data-active={ringed('half')}>
        <Button
          {...carried('half')}
          variant="secondary"
          size="sm"
          fill="inline"
          onclick={() => onuse('half')}
        >
          <span aria-hidden="true">½</span>
          <span class="visually-hidden">Half time</span>
        </Button>
      </span>
      <span class="control factor" data-active={ringed('double')}>
        <Button
          {...carried('double')}
          variant="secondary"
          size="sm"
          fill="inline"
          onclick={() => onuse('double')}
        >
          <span aria-hidden="true">2×</span>
          <span class="visually-hidden">Double time</span>
        </Button>
      </span>
    </div>

    <div class="line">
      <span class="control wide" data-active={ringed('device')}>
        <Select
          {...carried('device')}
          size="sm"
          aria-label="Device"
          options={devices}
          value={String(stateOf('device').value ?? 0)}
          {tone}
          onchange={(value) => onuse('device', Number(value))}
        />
      </span>
    </div>
  </div>
</div>

<style>
  @layer components {
    .foot {
      inline-size: 100%;
      min-inline-size: 0;
      padding: calc(var(--space-2) + var(--size-line)) var(--space-3) var(--space-3);
      border-block-start: var(--size-line) solid var(--border);
      background: var(--card);
      color: var(--card-foreground);
    }

    .controls {
      --icon-size: var(--size-icon-sm);

      display: flex;
      flex-direction: column;
      gap: calc(var(--space-1) + var(--size-line));
      inline-size: calc(var(--deck-foot-min) - 2 * var(--space-3) - var(--size-line));
    }

    .names {
      display: flex;
      align-items: center;
      block-size: var(--space-6);
      min-inline-size: 0;
      font-size: var(--text-body);
    }

    .bar {
      flex: none;
      inline-size: var(--space-1);
      block-size: var(--space-5);
      margin-inline-end: calc(var(--space-2) + var(--size-line));
      border-radius: var(--radius-pill);
      background: var(--swatch);
    }

    .name {
      min-inline-size: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .next {
      display: flex;
      align-items: center;
      gap: var(--space-1);
      min-inline-size: 0;
      color: var(--muted-foreground);
    }

    .name + .next {
      margin-inline-start: calc(var(--space-2) + var(--size-line));
    }

    .waiting {
      display: flex;
    }

    .line {
      display: flex;
      align-items: center;
      gap: calc(var(--space-0) + var(--size-line));
      block-size: var(--size-control-sm);
    }

    .control {
      /* Leaves the focus outline of the control inside invalid, and so off: the ring is `active`'s. */
      --size-ring: initial;

      position: relative;
      display: flex;
      flex: none;
      border-radius: var(--radius-md);
    }

    .control[data-active]::after {
      content: '';
      position: absolute;
      inset: 0;
      border: var(--size-accent-line) solid var(--foreground);
      border-radius: inherit;
      box-shadow: inset 0 0 0 var(--size-line) var(--background);
      pointer-events: none;
    }

    /* A size up: the speaker is drawn smaller within its square than the marks above it. */
    .mute {
      --icon-size: var(--size-icon);
    }

    .wide {
      flex: 1;
      min-inline-size: 0;
    }

    .factor {
      inline-size: calc(var(--size-control-sm) + var(--space-4));
    }

    .ring {
      display: flex;
      margin-inline-start: var(--space-3);
    }

    .time {
      margin-inline-start: auto;
    }

    /* Keeps its place when empty, so the time does not move. */
    .lap {
      display: flex;
      justify-content: flex-end;
      min-inline-size: var(--size-control-sm);
    }

    .tempo {
      margin-inline-end: auto;
      padding-inline-start: calc(var(--space-0) + var(--size-line));
    }
  }
</style>
