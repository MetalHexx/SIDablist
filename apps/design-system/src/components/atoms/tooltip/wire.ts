/** How long a pointer rests on a trigger before its tip shows. */
export const SHOW_DELAY_MS = 450;

/**
 * Connects a trigger to its tooltip popover: anchors the tip to the trigger and shows it after a
 * hover delay or at once on focus, hiding it on pointer leave, press, blur and Escape. With
 * `describe` the trigger also gets `aria-describedby` pointing at the tip. Returns the cleanup.
 */
export function wireTooltip(
  tip: HTMLElement,
  trigger: HTMLElement,
  { describe }: { describe: boolean },
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pressing = false;

  const show = () => {
    clearTimeout(timer);
    // The source is the popover's anchor: `position-area` is measured from it.
    if (!tip.matches(':popover-open')) tip.showPopover({ source: trigger });
  };
  const hide = () => {
    clearTimeout(timer);
    if (tip.matches(':popover-open')) tip.hidePopover();
  };
  const onEnter = () => {
    clearTimeout(timer);
    timer = setTimeout(show, SHOW_DELAY_MS);
  };
  // A click focuses the trigger right after its pointerdown: only focus that arrives without a press shows the tip.
  const onPress = () => {
    hide();
    pressing = true;
    trigger.ownerDocument.addEventListener('pointerup', () => (pressing = false), { once: true });
  };
  const onFocus = () => {
    if (!pressing) show();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') hide();
  };

  if (describe) trigger.setAttribute('aria-describedby', tip.id);
  trigger.addEventListener('pointerenter', onEnter);
  trigger.addEventListener('pointerleave', hide);
  trigger.addEventListener('pointerdown', onPress);
  trigger.addEventListener('focusin', onFocus);
  trigger.addEventListener('focusout', hide);
  trigger.addEventListener('keydown', onKey);

  return () => {
    hide();
    if (describe) trigger.removeAttribute('aria-describedby');
    trigger.removeEventListener('pointerenter', onEnter);
    trigger.removeEventListener('pointerleave', hide);
    trigger.removeEventListener('pointerdown', onPress);
    trigger.removeEventListener('focusin', onFocus);
    trigger.removeEventListener('focusout', hide);
    trigger.removeEventListener('keydown', onKey);
  };
}
