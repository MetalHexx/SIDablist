import { SHOW_DELAY_MS } from './wire.js';

/** What one trigger's tip says. */
export interface RegionTip {
  readonly text: string;
  /** The keys that do the same, drawn after the text. */
  readonly keys?: string | undefined;
}

const isCut = (element: Element): boolean => element.scrollWidth > element.clientWidth;

/**
 * Lets one tooltip popover serve every `data-tip` element inside `region`, by listening on the
 * region alone: hover shows the tip after a delay and keyboard focus at once; pointer leave, press,
 * blur, Escape and any scroll inside hide it. `fill` writes the tip's content before it is shown.
 * Returns the cleanup.
 */
export function wireTooltipRegion(
  region: HTMLElement,
  tip: HTMLElement,
  fill: (content: RegionTip) => void,
): () => void {
  const listeners = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The trigger under the pointer, so that moving about inside it does not start over. */
  let hovered: HTMLElement | null = null;
  let pressing = false;

  const triggerOf = (target: Element): HTMLElement | null => {
    const trigger = target.closest<HTMLElement>('[data-tip]');
    return trigger && region.contains(trigger) ? trigger : null;
  };
  const hide = () => {
    clearTimeout(timer);
    if (tip.matches(':popover-open')) tip.hidePopover();
  };
  const show = (trigger: HTMLElement) => {
    const { tip: text, tipKeys: keys, tipCut } = trigger.dataset;
    // A list may have dropped the trigger since it was offered.
    if (!trigger.isConnected || !text || (tipCut !== undefined && !isCut(trigger))) return;
    fill({ text, keys });
    // The source is the popover's anchor: `position-area` is measured from it.
    if (!tip.matches(':popover-open')) tip.showPopover({ source: trigger });
  };

  const onOver = (event: PointerEvent) => {
    const trigger = triggerOf(event.target as Element);
    if (trigger === hovered) return;
    hovered = trigger;
    hide();
    if (trigger) timer = setTimeout(() => show(trigger), SHOW_DELAY_MS);
  };
  const onLeave = () => {
    hovered = null;
    hide();
  };
  // A click focuses its target right after its pointerdown: only focus that arrives without a press shows a tip.
  const onPress = () => {
    hide();
    pressing = true;
    region.ownerDocument.addEventListener('pointerup', () => (pressing = false), {
      once: true,
      signal: listeners.signal,
    });
  };
  const onFocus = (event: FocusEvent) => {
    const target = event.target as Element;
    if (pressing || !target.matches(':focus-visible')) return;
    const trigger =
      triggerOf(target) ??
      [...target.querySelectorAll<HTMLElement>('[data-tip][data-tip-cut]')].find(isCut);
    hide();
    if (trigger) show(trigger);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') hide();
  };

  const { signal } = listeners;
  region.addEventListener('pointerover', onOver, { signal });
  region.addEventListener('pointerleave', onLeave, { signal });
  region.addEventListener('pointerdown', onPress, { signal });
  region.addEventListener('focusin', onFocus, { signal });
  region.addEventListener('focusout', hide, { signal });
  region.addEventListener('keydown', onKey, { signal });
  region.addEventListener('scroll', hide, { capture: true, signal });

  return () => {
    hide();
    listeners.abort();
  };
}
