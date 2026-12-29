<script lang="ts">
  interface Props {
    value: number;
    max: number;
    /** The accessible name. */
    label: string;
    size?: 'default' | 'sm';
  }

  let { value, max, label, size = 'default' }: Props = $props();
</script>

<!-- Screen readers do not reliably announce a changing <progress>; a composition announces progress
     through its own polite status text, so the bar carries no aria-live. -->
<progress class="bar" {value} {max} aria-label={label} data-size={size}></progress>

<style>
  @layer components {
    .bar {
      appearance: none;
      flex: none;
      inline-size: var(--size-progress-w);
      block-size: var(--size-progress);
      overflow: hidden;
      border: 0;
      border-radius: var(--radius-pill);
      background: var(--switch-off);
      color: var(--foreground);
    }

    .bar[data-size='sm'] {
      inline-size: var(--size-progress-w-sm);
    }

    .bar::-webkit-progress-bar {
      background: var(--switch-off);
    }

    .bar::-webkit-progress-value {
      border-radius: var(--radius-pill);
      background: var(--foreground);
    }

    .bar::-moz-progress-bar {
      border-radius: var(--radius-pill);
      background: var(--foreground);
    }
  }
</style>
