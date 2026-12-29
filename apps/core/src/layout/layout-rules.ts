import { clampPanelSize } from '../model/defaults.js';
import { VIEWS, type Layout, type PanelId, type ViewId } from '../model/types.js';

export function browserShowing(layout: Layout): boolean {
  return layout.browser[layout.view];
}

/** The shared strip serves Session and Arrangement; DJ View has its own. */
export function stripShowing(layout: Layout): boolean {
  return layout.view === 'dj' ? layout.strip.dj : layout.strip.shared;
}

export function setView(layout: Layout, view: ViewId): Layout {
  return layout.view === view ? layout : { ...layout, view };
}

/** Steps through the tab order, wrapping at both ends. */
export function stepView(layout: Layout, direction: 1 | -1): Layout {
  const index = VIEWS.indexOf(layout.view);
  const next = VIEWS[(index + direction + VIEWS.length) % VIEWS.length];
  return setView(layout, next);
}

/** Toggles only the current view's Browser flag or the current strip group. */
export function togglePanel(layout: Layout, panel: PanelId): Layout {
  switch (panel) {
    case 'browser':
      return {
        ...layout,
        browser: { ...layout.browser, [layout.view]: !layout.browser[layout.view] },
      };
    case 'browse':
      return { ...layout, browse: !layout.browse };
    case 'strip':
      return layout.view === 'dj'
        ? { ...layout, strip: { ...layout.strip, dj: !layout.strip.dj } }
        : { ...layout, strip: { ...layout.strip, shared: !layout.strip.shared } };
    case 'developer':
      return { ...layout, developer: !layout.developer };
  }
}

/** Clamps to the panel's limits. A non-finite size changes nothing. */
export function resizePanel(layout: Layout, panel: PanelId, px: number): Layout {
  if (!Number.isFinite(px)) return layout;
  const size = clampPanelSize(panel, px);
  return layout.sizes[panel] === size
    ? layout
    : { ...layout, sizes: { ...layout.sizes, [panel]: size } };
}
