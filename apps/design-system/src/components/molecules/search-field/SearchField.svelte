<script lang="ts">
  import Icon from '../../atoms/icon/Icon.svelte';
  import IconButton from '../../atoms/icon-button/IconButton.svelte';
  import TextField from '../../atoms/text-field/TextField.svelte';

  interface Props {
    value?: string;
    /** The input's accessible name. */
    label: string;
    placeholder?: string | undefined;
    /** A shortcut shown at the end while the field is empty, e.g. 'Ctrl+F'. */
    hint?: string | undefined;
    /** The most characters the field takes. */
    maxlength?: number | undefined;
    /** Each edit, and '' when the field is cleared. */
    onvalue?: ((text: string) => void) | undefined;
    /** Arrow Down: leave for what is below. */
    ondown?: (() => void) | undefined;
  }

  let {
    value = $bindable(''),
    label,
    placeholder,
    hint,
    maxlength,
    onvalue,
    ondown,
  }: Props = $props();

  let field: ReturnType<typeof TextField> | undefined;

  /** Focuses the field and selects its text. */
  export function focus(): void {
    field?.focus();
  }

  function clear() {
    value = '';
    onvalue?.('');
    focus();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Escape' && value !== '') {
      // The key is spent on clearing: nothing around the field acts on it too.
      event.stopPropagation();
      clear();
    } else if (
      event.key === 'ArrowDown' &&
      ondown &&
      !(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    ) {
      ondown();
    } else return;
    event.preventDefault();
  }
</script>

<div class="search" role="search">
  <span class="glyph"><Icon name="search" /></span>
  <div class="input">
    <TextField
      bind:this={field}
      bind:value
      type="search"
      aria-label={label}
      {maxlength}
      {...placeholder === undefined ? {} : { placeholder }}
      oninput={(event) => onvalue?.(event.currentTarget.value)}
      {onkeydown}
    />
  </div>
  {#if value}
    <span class="clear">
      <IconButton label="Clear search" icon="close" onclick={clear} />
    </span>
  {:else if hint}
    <kbd class="hint" aria-hidden="true">{hint}</kbd>
  {/if}
</div>

<style>
  @layer components {
    /* One grid cell: the glyph, the hint and the button lie over the input, which pads for them. */
    .search {
      display: grid;
      grid-template: var(--size-control-sm) / minmax(0, 1fr);
      align-items: center;
      inline-size: var(--size-search);
      max-inline-size: 100%;
      min-inline-size: 0;

      --icon-size: var(--size-icon-sm);
      --field-height: var(--size-control-sm);
      --field-max-inline-size: 100%;
      --field-padding-start: calc(var(--space-3) + var(--size-icon-sm) + var(--space-2));
      --field-padding-end: calc(var(--size-search-clear) + var(--space-2));
    }

    /* Room for the hint, so a long placeholder stops short of it. */
    .search:has(.hint) {
      --field-padding-end: calc(2 * var(--size-control-sm) + var(--space-4));
    }

    .input,
    .glyph,
    .clear,
    .hint {
      grid-area: 1 / 1;
    }

    .input {
      display: grid;
    }

    .glyph,
    .clear,
    .hint {
      z-index: 1;
    }

    .glyph {
      justify-self: start;
      margin-inline-start: var(--space-3);
      color: var(--muted-foreground);
      pointer-events: none;
    }

    .clear {
      display: flex;
      justify-self: end;
      margin-inline-end: var(--space-0);

      /* The button is sized to sit inside the field's border. */
      --size-control: var(--size-search-clear);
    }

    .hint {
      justify-self: end;
      margin-inline-end: var(--space-2);
      padding-inline: var(--space-1);
      border: var(--size-line) solid var(--border);
      border-radius: var(--radius-sm);
      color: var(--muted-foreground);
      font-family: var(--font-mono);
      font-size: var(--text-caption);
      pointer-events: none;
    }
  }
</style>
