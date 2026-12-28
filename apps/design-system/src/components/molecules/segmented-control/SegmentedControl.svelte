<script module lang="ts">
  export interface SegmentedOption {
    value: string;
    label: string;
  }
  export type SegmentedSize = 'default' | 'sm';
</script>

<script lang="ts">
  interface Props {
    options: readonly SegmentedOption[];
    value: string;
    /** The group's accessible name. */
    label: string;
    size?: SegmentedSize;
    onchange?: (value: string) => void;
  }

  let { options, value = $bindable(), label, size = 'default', onchange }: Props = $props();

  const checkedIndex = $derived(options.findIndex((option) => option.value === value));
  // With nothing checked the group is still one tab stop: the first option.
  const tabStop = $derived(checkedIndex === -1 ? 0 : checkedIndex);

  function select(index: number) {
    const option = options[index];
    if (!option) return;
    if (option.value === value) return;
    value = option.value;
    onchange?.(option.value);
  }

  function onkeydown(event: KeyboardEvent & { currentTarget: HTMLElement }, index: number) {
    const last = options.length - 1;
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = index === last ? 0 : index + 1;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        next = index === 0 ? last : index - 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    const radios =
      event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]');
    radios?.[next]?.focus();
    select(next);
  }
</script>

<div class="group" role="radiogroup" aria-label={label} data-size={size}>
  {#each options as option, index (option.value)}
    <button
      class="option"
      type="button"
      role="radio"
      aria-checked={index === checkedIndex}
      tabindex={index === tabStop ? 0 : -1}
      onclick={() => select(index)}
      onkeydown={(event) => onkeydown(event, index)}
    >
      {option.label}
    </button>
  {/each}
</div>

<style>
  @layer components {
    .group {
      display: inline-flex;
      gap: var(--space-0);
      padding: var(--space-tabs-pad);
      border: var(--size-line) solid var(--input);
      border-radius: var(--radius-md);
    }

    .option {
      min-inline-size: var(--size-seg-min);
      block-size: calc(var(--size-control) - var(--space-tabs-pad) * 2 - var(--size-line) * 2);
      padding-inline: var(--space-3);
      border-radius: var(--radius-sm);
      color: var(--muted-foreground);
      font-size: var(--text-control);
      font-weight: var(--weight-medium);
      white-space: nowrap;
      transition:
        background-color var(--motion-fast),
        color var(--motion-fast);
    }

    .option:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }

    .option[aria-checked='true'] {
      background: var(--accent);
      color: var(--accent-foreground);
      box-shadow: var(--shadow-xs);
    }

    .group[data-size='sm'] .option {
      block-size: calc(var(--size-control-sm) - var(--space-tabs-pad) * 2 - var(--size-line) * 2);
      padding-inline: var(--space-2);
      font-size: var(--text-small);
    }
  }
</style>
