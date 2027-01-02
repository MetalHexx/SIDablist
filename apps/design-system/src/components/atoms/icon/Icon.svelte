<script module lang="ts">
  export type IconName =
    | 'gear'
    | 'chevron-left'
    | 'chevron-right'
    | 'chevron-up'
    | 'chevron-down'
    | 'plus'
    | 'minus'
    | 'close'
    | 'play'
    | 'stop'
    | 'trash'
    | 'folder'
    | 'folder-off'
    | 'user'
    | 'users'
    | 'calendar'
    | 'disc'
    | 'note'
    | 'pulse'
    | 'key'
    | 'ruler'
    | 'chip'
    | 'library'
    | 'contrast'
    | 'code'
    | 'wave'
    | 'arrow-up'
    | 'arrow-down'
    | 'search'
    | 'list'
    | 'play-fill'
    | 'pause-fill'
    | 'stop-fill'
    | 'to-start-fill'
    | 'speaker'
    | 'speaker-off'
    | 'metronome-off'
    | 'warning';

  /** SVG path data on a 16 by 16 grid, drawn as strokes unless named in `FILLED_ICONS`. */
  export const ICON_PATHS: Readonly<Record<IconName, string>> = {
    gear: 'M8 6.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5ZM8 3.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4',
    'chevron-left': 'M10 3.5 5.5 8l4.5 4.5',
    'chevron-right': 'M6 3.5 10.5 8 6 12.5',
    'chevron-up': 'M3.5 10 8 5.5l4.5 4.5',
    'chevron-down': 'M3.5 6 8 10.5 12.5 6',
    plus: 'M8 3v10M3 8h10',
    minus: 'M3 8h10',
    close: 'M4 4l8 8M12 4l-8 8',
    play: 'M5 3.5v9l7.5-4.5Z',
    stop: 'M4.5 4.5h7v7h-7Z',
    trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v3.5M9 7v3.5',
    folder: 'M2 4a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z',
    'folder-off':
      'M2 4a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1ZM2.5 2.5l11 11',
    user: 'M8 2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM3 13.5c0-2.5 2.2-4 5-4s5 1.5 5 4',
    users:
      'M6 3a2.25 2.25 0 1 0 0 4.5A2.25 2.25 0 0 0 6 3ZM2 13c0-2.2 1.8-3.5 4-3.5s4 1.3 4 3.5M10.5 3.2a2.25 2.25 0 0 1 0 4.2M11.5 9.7c1.6.3 2.5 1.5 2.5 3.3',
    calendar:
      'M3 4.5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM3 7h10M5.5 2v3M10.5 2v3',
    disc: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2ZM8 6.75a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z',
    note: 'M6 12.25V3l6-1.25V11M6 12.25a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0ZM12 11a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0Z',
    pulse: 'M1.5 8h3l2-4.5 3 9 2-4.5h3',
    key: 'M4.75 5.25a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5ZM7.5 8H14M11.5 8v2.5',
    ruler: 'M2 5.5h12v5H2ZM4.5 5.5v2M7 5.5v3M9.5 5.5v2M12 5.5v3',
    chip: 'M4.5 4.5h7v7h-7ZM6.5 2v2.5M9.5 2v2.5M6.5 11.5V14M9.5 11.5V14M2 6.5h2.5M2 9.5h2.5M11.5 6.5H14M11.5 9.5H14',
    library: 'M2 2.5h2.75v11H2ZM6.25 2.5H9v11H6.25ZM10.5 3.4l2.6-.7 1.9 10.2-2.6.7Z',
    contrast: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2ZM8 2v12',
    wave: 'M2.7 10.5c1.3-4 2.7-4 4 0s2.7 4 4 0 2-3.3 2.7-2',
    code: 'M5.5 5.5 3 8l2.5 2.5M10.5 5.5 13 8l-2.5 2.5',
    'arrow-up': 'M8 13V3M4 7l4-4 4 4',
    'arrow-down': 'M8 3v10M4 9l4 4 4-4',
    search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM10.25 10.25l3.25 3.25',
    list: 'M2.5 4h.01M6 4h7.5M2.5 8h.01M6 8h7.5M2.5 12h.01M6 12h7.5',
    'play-fill': 'M4.5 3v10l8.5-5Z',
    'pause-fill': 'M4 3.5h3v9H4ZM9 3.5h3v9H9Z',
    'stop-fill': 'M4 4h8v8H4Z',
    'to-start-fill': 'M3.5 3.5h2v9h-2ZM12.5 3.5v9l-6-4.5Z',
    speaker: 'M2.5 6.25h2.4L8.25 3.5v9L4.9 9.75H2.5ZM10.75 5.75a3.2 3.2 0 0 1 0 4.5',
    'speaker-off': 'M2.5 6.25h2.4L8.25 3.5v9L4.9 9.75H2.5ZM10.75 6.25l3.5 3.5M14.25 6.25l-3.5 3.5',
    'metronome-off': 'M4.25 13.5 6.5 3h3l2.25 10.5ZM2.5 2.5l11 11',
    warning: 'M8 2.75l6 10.5H2ZM8 6.75v3M8 11.5h.01',
  };

  /** The icons drawn as solid shapes, without a stroke. */
  export const FILLED_ICONS: ReadonlySet<IconName> = new Set<IconName>([
    'play-fill',
    'pause-fill',
    'stop-fill',
    'to-start-fill',
  ]);
</script>

<script lang="ts">
  interface Props {
    name: IconName;
    /** Names the icon for assistive technology; without it the icon is decorative and hidden. */
    label?: string;
  }

  let { name, label }: Props = $props();

  const filled = $derived(FILLED_ICONS.has(name));
</script>

<svg
  class="icon"
  viewBox="0 0 16 16"
  fill={filled ? 'currentColor' : 'none'}
  stroke={filled ? 'none' : 'currentColor'}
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
    /* A component that draws a smaller or larger icon sets --icon-size on what holds it. */
    .icon {
      flex: none;
      inline-size: var(--icon-size, var(--size-icon));
      block-size: var(--icon-size, var(--size-icon));
    }
  }
</style>
