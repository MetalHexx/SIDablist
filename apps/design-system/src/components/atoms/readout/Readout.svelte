<script lang="ts">
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { Live } from '../../../utils/live.js';

  interface Props {
    value: string | number;
    unit?: string | undefined;
    /** Names the value for assistive technology. */
    label?: string;
    /** Lets a `Label` name the value instead. */
    id?: string;
    size?: 'sm' | 'default' | 'lg';
    tone?: 'default' | 'muted';
    /** `ui` takes the surrounding font, with tabular figures. */
    font?: 'mono' | 'ui';
    /** Rewrites the value without a render. */
    live?: Live<string> | undefined;
  }

  let {
    value,
    unit,
    label,
    id,
    size = 'default',
    tone = 'default',
    font = 'mono',
    live,
  }: Props = $props();

  // Derived, so the subscription is redone only when the source itself changes.
  const source = $derived(live);

  /** Writes `value` into the painted span, again whenever it changes. */
  const show: Attachment<HTMLElement> = (text) => {
    text.textContent = String(value);
  };

  /** Follows `live`, writing `value` first so that nothing of an earlier source stays. */
  const follow: Attachment<HTMLElement> = (text) => {
    const subscribe = source;
    if (!subscribe) return;
    return untrack(() => {
      text.textContent = String(value);
      return subscribe((next) => {
        text.textContent = next;
      });
    });
  };
</script>

<output
  {id}
  class="readout"
  data-size={size}
  data-tone={tone}
  data-font={font}
  aria-live="off"
  aria-label={label}
>
  <!-- A painted span stays empty here: writing over text that Svelte renders would lose its updates. -->
  {#if live}<span {@attach show} {@attach follow}></span>{:else}{value}{/if}{#if unit}<span
      class="unit"
    >
      {unit}
    </span>{/if}
</output>

<style>
  @layer components {
    .readout {
      font-family: var(--font-mono);
      font-size: var(--text-body);
      line-height: 1;
      font-variant-numeric: tabular-nums;
      color: var(--foreground);
    }

    .readout[data-size='sm'] {
      font-size: var(--text-small);
    }

    .readout[data-size='lg'] {
      font-size: var(--text-label);
      font-weight: var(--weight-strong);
    }

    .readout[data-tone='muted'] {
      color: var(--muted-foreground);
    }

    .readout[data-font='ui'] {
      font-family: inherit;
    }

    .unit {
      margin-inline-start: var(--space-1);
      color: var(--muted-foreground);
    }

    /* A large figure's unit stays a caption beside it. */
    .readout[data-size='lg'] > .unit {
      font-size: var(--text-caption);
      font-weight: var(--weight-regular);
    }
  }
</style>
