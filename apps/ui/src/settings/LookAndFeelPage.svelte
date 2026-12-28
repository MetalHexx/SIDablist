<script lang="ts">
  import { ZOOM_LEVELS, type ZoomLevel } from '@live-sid/core';
  import { THEMES } from '@live-sid/design-system/theming';
  import { FormRow, Select } from '@live-sid/design-system';

  interface Props {
    theme: string;
    zoom: ZoomLevel;
    ontheme: (id: string) => void;
    onzoom: (level: ZoomLevel) => void;
  }

  let { theme, zoom, ontheme, onzoom }: Props = $props();

  const THEME_OPTIONS = THEMES.map((item) => ({ value: item.id, label: item.label }));
  const ZOOM_OPTIONS = ZOOM_LEVELS.map((level) => ({ value: String(level), label: `${level}%` }));

  function chooseZoom(value: string) {
    const level = ZOOM_LEVELS.find((candidate) => String(candidate) === value);
    if (level !== undefined) onzoom(level);
  }
</script>

<div class="rows">
  <FormRow label="Theme" for="settings-theme">
    {#snippet control()}
      <Select id="settings-theme" options={THEME_OPTIONS} value={theme} onchange={ontheme} />
    {/snippet}
  </FormRow>
  <FormRow label="Zoom" for="settings-zoom">
    {#snippet control()}
      <Select
        id="settings-zoom"
        options={ZOOM_OPTIONS}
        value={String(zoom)}
        onchange={chooseZoom}
      />
    {/snippet}
  </FormRow>
</div>

<style>
  @layer components {
    .rows {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      padding-block-start: var(--space-5);
    }
  }
</style>
