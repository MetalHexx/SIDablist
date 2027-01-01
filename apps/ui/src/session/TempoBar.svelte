<script lang="ts">
  import { keyLabel, type Platform } from '@live-sid/core';
  import type { AppControl, ControlState, MixerControl } from '@live-sid/core/session';
  import { LAUNCH_WAITS } from '@live-sid/core/set';
  import { Button, IconButton, NumberField, Select, Toolbar } from '@live-sid/design-system';

  interface Props {
    state: (control: AppControl | MixerControl) => ControlState;
    /** A control's permanent name. */
    control: (control: AppControl | MixerControl) => string;
    platform: Platform;
    /** `value` is the tempo, or the launch wait's place in `LAUNCH_WAITS`. */
    onuse: (control: AppControl | MixerControl, value?: number) => void;
  }

  let { state: stateOf, control: nameOf, platform, onuse }: Props = $props();

  const bpm = $derived(stateOf('bpm'));
  const master = $derived(stateOf('master'));
  const auto = $derived(stateOf('auto'));
  const wait = $derived(stateOf('launch-wait'));
  const play = $derived(stateOf('play'));
  const stop = $derived(stateOf('stop'));

  const waits = LAUNCH_WAITS.map(({ label }, place) => ({ value: String(place), label }));
  const keys = $derived(keyLabel('transport.toggle', platform));

  let field = $state<ReturnType<typeof NumberField>>();

  /** Focuses the BPM field. */
  export function focus(): void {
    field?.focus();
  }
</script>

<!-- As wide as its controls, so that a narrow bar clips it rather than squeezing them. -->
<div class="group">
  <Toolbar label="Tempo and transport">
    <div class="cluster">
      <span class="tempo">
        <NumberField
          bind:this={field}
          data-control={nameOf('bpm')}
          label="Tempo"
          unit="BPM"
          value={bpm.value!}
          min={bpm.range!.min}
          max={bpm.range!.max}
          disabled={!bpm.enabled}
          onchange={(value) => onuse('bpm', value)}
        />
      </span>
      <span class="master">
        <Button
          data-control={nameOf('master')}
          variant="toggle"
          fill="inline"
          caps
          pressed={master.on ?? false}
          disabled={!master.enabled}
          onclick={() => onuse('master')}
        >
          Master
        </Button>
      </span>
      <span class="auto">
        <Button
          data-control={nameOf('auto')}
          variant="toggle"
          fill="inline"
          caps
          pressed={auto.on ?? false}
          disabled={!auto.enabled}
          onclick={() => onuse('auto')}
        >
          Auto
        </Button>
      </span>
    </div>
    <span class="separator" role="separator" aria-orientation="vertical"></span>
    <span class="wait">
      <Select
        data-control={nameOf('launch-wait')}
        aria-label="Launch wait"
        options={waits}
        value={String(wait.value)}
        disabled={!wait.enabled}
        onchange={(value) => onuse('launch-wait', Number(value))}
      />
    </span>
    <span class="separator" role="separator" aria-orientation="vertical"></span>
    <div class="cluster">
      <span class="transport">
        <IconButton
          data-control={nameOf('play')}
          variant="toggle"
          fill="inline"
          label="Play"
          icon="play-fill"
          tooltip={`Play ${keys}`}
          pressed={play.on ?? false}
          disabled={!play.enabled}
          onclick={(event) => onuse(event.shiftKey ? 'play-on' : 'play')}
        />
      </span>
      <span class="transport">
        <!-- A toggle never pressed, for its quiet mark. -->
        <IconButton
          data-control={nameOf('stop')}
          variant="toggle"
          fill="inline"
          label="Stop"
          icon="stop-fill"
          tooltip={`Stop ${keys}`}
          disabled={!stop.enabled}
          onclick={() => onuse('stop')}
        />
      </span>
    </div>
  </Toolbar>
</div>

<style>
  @layer components {
    .group {
      inline-size: max-content;
    }

    .separator {
      inline-size: var(--size-line);
      block-size: var(--space-6);
      margin-inline: var(--space-2);
      background: var(--border);
    }

    .cluster {
      display: flex;
      align-items: center;
      gap: var(--space-1);
    }

    /* Widths of their own: nothing beside them moves with what they show. */
    .tempo {
      display: grid;
      inline-size: calc(var(--size-control) * 3 + var(--space-4) + var(--size-line));
    }

    .master {
      display: flex;
      inline-size: calc(var(--size-control) * 2 + var(--space-5));
    }

    .auto {
      display: flex;
      inline-size: calc(var(--size-control) * 2 - var(--space-0));
    }

    .transport {
      --icon-size: var(--size-icon-sm);

      display: flex;
      inline-size: calc(var(--size-control) + var(--space-2));
    }

    /* One width whatever is chosen, so Play and Stop never move. */
    .wait {
      display: flex;
      inline-size: calc(var(--size-control) * 3 - var(--space-3) - var(--size-line));
    }
  }
</style>
