<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  interface Props extends Pick<
    HTMLInputAttributes,
    | 'id'
    | 'placeholder'
    | 'disabled'
    | 'oninput'
    | 'onchange'
    | 'aria-label'
    | 'aria-labelledby'
    | 'aria-describedby'
  > {
    value?: string;
    invalid?: boolean;
  }

  let { value = $bindable(''), invalid = false, ...rest }: Props = $props();
</script>

<input {...rest} bind:value class="field" type="text" aria-invalid={invalid ? 'true' : undefined} />

<style>
  @layer components {
    .field {
      inline-size: 100%;
      max-inline-size: var(--size-field-max);
      block-size: var(--size-control);
      padding-inline: var(--space-3);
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
