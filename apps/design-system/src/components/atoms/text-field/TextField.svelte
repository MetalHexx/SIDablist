<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import type { HTMLInputAttributes } from 'svelte/elements';

  interface Props extends Pick<
    HTMLInputAttributes,
    | 'id'
    | 'placeholder'
    | 'disabled'
    | 'oninput'
    | 'onchange'
    | 'onkeydown'
    | 'maxlength'
    | 'aria-label'
    | 'aria-labelledby'
    | 'aria-describedby'
  > {
    value?: string;
    invalid?: boolean;
    type?: 'text' | 'search';
  }

  let { value = $bindable(''), invalid = false, type = 'text', ...rest }: Props = $props();

  let input: HTMLInputElement | undefined;

  const mount: Attachment<HTMLInputElement> = (node) => {
    input = node;
    return () => (input = undefined);
  };

  /** Focuses the field and selects its text. */
  export function focus(): void {
    input?.focus();
    input?.select();
  }
</script>

<!-- The type goes in by spread: beside `bind:value`, a `type` attribute must be a literal. -->
<input
  {...rest}
  {...{ type }}
  {@attach mount}
  bind:value
  class="field"
  aria-invalid={invalid ? 'true' : undefined}
/>

<style>
  @layer components {
    .field {
      inline-size: 100%;
      max-inline-size: var(--field-max-inline-size, var(--size-field-max));
      block-size: var(--field-height, var(--size-control));
      padding-inline: var(--field-padding-start, var(--space-3))
        var(--field-padding-end, var(--space-3));
      background: var(--field);
      color: var(--foreground);
      border: var(--size-line) solid var(--input);
      border-radius: var(--radius-md);
      box-shadow: var(--shadow-xs);
      font-size: var(--text-control);
      transition:
        border-color var(--motion-fast),
        box-shadow var(--motion-fast);
    }

    /* The design system draws its own clear button where one is wanted. */
    .field::-webkit-search-cancel-button {
      appearance: none;
    }

    .field::placeholder {
      color: var(--muted-foreground);
    }

    .field:focus-visible {
      border-color: var(--ring);
    }

    .field[aria-invalid='true'] {
      border-color: var(--destructive);
    }

    .field:disabled {
      opacity: 0.5;
    }
  }
</style>
