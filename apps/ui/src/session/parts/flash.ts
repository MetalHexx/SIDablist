/**
 * Makes the CSS animations of `element` count from `since`, a `performance.now()` moment, so that
 * everything showing one launch flashes together. To be called on `animationstart`: hiding a view
 * cancels its animations, and showing it starts new ones, which count from that moment.
 */
export function countFrom(element: Element, since: number): void {
  for (const animation of element.getAnimations()) animation.startTime = since;
}
