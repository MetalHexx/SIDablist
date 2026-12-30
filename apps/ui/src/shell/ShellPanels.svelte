<script lang="ts">
  import type { Snippet } from 'svelte';
  import { PANEL_LIMITS, type PanelId } from '@live-sid/core';
  import { AppShell, Panel } from '@live-sid/design-system';

  interface Props {
    browserOpen: boolean;
    stripOpen: boolean;
    developerOpen: boolean;
    /** Developer mode: the Developer panel exists only while it is on. */
    developerMode: boolean;
    sizes: Readonly<Record<PanelId, number>>;
    ontoggle: (panel: PanelId) => void;
    onresize: (panel: PanelId, size: number, final: boolean) => void;
    top: Snippet;
    main: Snippet;
    /** The Browser's content. */
    browser?: Snippet;
    /** Controls in the Browser's header, beside its title. */
    browserTools?: Snippet;
    /** Controls in the Browser's header, beside its fold button. */
    browserActions?: Snippet;
    /** The Developer panel's content. */
    developer?: Snippet;
  }

  let {
    browserOpen,
    stripOpen,
    developerOpen,
    developerMode,
    sizes,
    ontoggle,
    onresize,
    top,
    main,
    browser,
    browserTools,
    browserActions,
    developer,
  }: Props = $props();
</script>

{#snippet dock(
  panel: PanelId,
  edge: 'left' | 'bottom' | 'right',
  title: string,
  open: boolean,
  content?: Snippet,
  tools?: Snippet,
  actions?: Snippet,
)}
  <Panel
    {edge}
    {title}
    {open}
    size={sizes[panel]}
    min={PANEL_LIMITS[panel].min}
    max={PANEL_LIMITS[panel].max}
    ontoggle={() => ontoggle(panel)}
    onresize={(size, final) => onresize(panel, size, final)}
    {tools}
    {actions}
  >
    {@render content?.()}
  </Panel>
{/snippet}

<AppShell {top} {main}>
  {#snippet left()}
    {@render dock('strip', 'left', 'Track Strip', stripOpen)}
  {/snippet}
  {#snippet bottom()}
    {@render dock(
      'browser',
      'bottom',
      'Library',
      browserOpen,
      browser,
      browserTools,
      browserActions,
    )}
  {/snippet}
  {#snippet right()}
    {#if developerMode}
      {@render dock('developer', 'right', 'Developer', developerOpen, developer)}
    {/if}
  {/snippet}
</AppShell>
