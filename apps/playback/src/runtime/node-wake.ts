import type { Wake } from '@sidablist/dj';

/**
 * The deck's wake as a self-correcting `setTimeout` loop: each timer is set against the next slot
 * on the grid started at `start`, so a late one does not push every later one back. A timer that
 * fires late calls `onWake` once and skips the slots it missed, because the deck catches up itself.
 */
export function createNodeWake(): Wake {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;

  const stop = (): void => {
    generation++;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  return {
    start(periodUs, onWake) {
      stop();
      const mine = generation;
      const periodMs = periodUs / 1000;
      let slot = performance.now() + periodMs;

      const fire = (): void => {
        if (mine !== generation) return;
        timer = null;
        onWake();
        if (mine !== generation) return;
        slot += periodMs;
        const now = performance.now();
        if (slot < now) slot += Math.ceil((now - slot) / periodMs) * periodMs;
        timer = setTimeout(fire, Math.max(0, slot - now));
      };
      timer = setTimeout(fire, periodMs);
    },
    stop,
  };
}
