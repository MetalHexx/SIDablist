<script module lang="ts">
  export type LampState = 'off' | 'ok' | 'playing' | 'warning' | 'missing' | 'destructive';
</script>

<script lang="ts">
  interface Props {
    state?: LampState;
    /** The state in words, visually hidden: a lamp's color alone says nothing to a screen reader. */
    label: string;
    /** Breathes while lit, except under reduced motion. */
    pulse?: boolean;
    /** `sm` sits beside a line of text. */
    size?: 'default' | 'sm';
  }

  let { state = 'off', label, pulse = false, size = 'default' }: Props = $props();
</script>

<span class="lamp" data-state={state} data-size={size} data-pulse={pulse ? '' : undefined}>
  <span class="visually-hidden">{label}</span>
</span>

<style>
  @layer components {
    .lamp {
      position: relative;
      display: inline-block;
      flex: none;
      inline-size: var(--size-lamp);
      block-size: var(--size-lamp);
      border-radius: 50%;
      background: var(--input);
    }

    .lamp[data-size='sm'] {
      inline-size: var(--size-lamp-sm);
      block-size: var(--size-lamp-sm);
    }

    .lamp[data-state='ok'] {
      background: var(--ok);
    }

    .lamp[data-state='playing'] {
      background: var(--playing);
      box-shadow: 0 0 var(--space-2) var(--playing);
    }

    .lamp[data-state='warning'] {
      background: var(--warning);
    }

    .lamp[data-state='destructive'] {
      background: var(--destructive);
    }

    .lamp[data-state='missing'] {
      background: transparent;
      box-shadow: inset 0 0 0 var(--size-line) var(--missing);
    }

    .lamp[data-pulse]:not([data-state='off']) {
      animation: breathe var(--motion-pulse) ease-in-out infinite;
    }

    @media (prefers-reduced-motion: reduce) {
      .lamp[data-pulse] {
        animation: none;
      }
    }

    @keyframes breathe {
      50% {
        opacity: 0.4;
      }
    }
  }
</style>
