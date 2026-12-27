import { startBusyUi } from './busy-ui.js';

/**
 * Keeps Busy UI running while `active()` is true. Call it while a component initializes: the hold
 * ends with that owner.
 */
export function busyUiWhile(active: () => boolean): void {
  $effect(() => {
    if (!active()) return;
    return startBusyUi();
  });
}
