<script module lang="ts">
  export type IconName =
    | 'gear'
    | 'chevron-left'
    | 'chevron-right'
    | 'chevron-up'
    | 'chevron-down'
    | 'plus'
    | 'minus'
    | 'close';

  /** SVG path data on a 16 by 16 grid, drawn as strokes. */
  export const ICON_PATHS: Readonly<Record<IconName, string>> = {
    gear: 'M8 6.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5ZM8 3.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4',
    'chevron-left': 'M10 3.5 5.5 8l4.5 4.5',
    'chevron-right': 'M6 3.5 10.5 8 6 12.5',
    'chevron-up': 'M3.5 10 8 5.5l4.5 4.5',
    'chevron-down': 'M3.5 6 8 10.5 12.5 6',
    plus: 'M8 3v10M3 8h10',
    minus: 'M3 8h10',
    close: 'M4 4l8 8M12 4l-8 8',
  };
</script>

<script lang="ts">
  interface Props {
    name: IconName;
    /** Names the icon for assistive technology; without it the icon is decorative and hidden. */
    label?: string;
  }

  let { name, label }: Props = $props();
</script>

<svg
  class="icon"
  viewBox="0 0 16 16"
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
  role={label ? 'img' : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : 'true'}
>
  <path d={ICON_PATHS[name]} />
</svg>

<style>
  @layer components {
    .icon {
      inline-size: var(--size-icon);
      block-size: var(--size-icon);
    }
  }
</style>
