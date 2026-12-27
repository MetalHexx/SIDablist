import type { AppCore, ShellBridge } from '@live-sid/core';
import { TOP_BAR_HEIGHT_PX } from '@live-sid/design-system';
import { applyTheme, themeById, windowColors } from '@live-sid/design-system/theming';

/**
 * Keeps the document's theme, the app zoom and the window's chrome in step with the settings.
 * Under a shell nothing is applied until storage has answered: until then the window shows the
 * background main read from the same stored theme, so the first paint is one color, not two.
 */
export function syncChrome(core: AppCore, bridge: ShellBridge | undefined): () => void {
  let applied = '';
  const apply = (): void => {
    const { loaded, settings } = core.getSnapshot();
    if (bridge !== undefined && !loaded) return;
    const key = `${settings.theme}:${settings.zoom}`;
    if (key === applied) return;
    applied = key;
    const theme = themeById(settings.theme);
    applyTheme(theme);
    if (bridge === undefined) return;
    bridge.setZoomFactor(settings.zoom / 100);
    bridge.setChrome({
      ...windowColors(theme),
      barHeight: Math.round((TOP_BAR_HEIGHT_PX * settings.zoom) / 100),
    });
  };
  apply();
  return core.subscribe(apply);
}
