export interface BusyUiOptions {
  /** How long each hold keeps the renderer's thread busy. */
  readonly holdMs?: number;
  /** How often a hold starts. */
  readonly everyMs?: number;
}

/**
 * Holds the renderer's thread busy for `holdMs` every `everyMs`, so the timing proof can show that
 * playback does not depend on it. Runtime-only: nothing remembers it was on. Returns the stop.
 */
export function startBusyUi({ holdMs = 250, everyMs = 700 }: BusyUiOptions = {}): () => void {
  const handle = setInterval(() => {
    const until = performance.now() + holdMs;
    while (performance.now() < until) {
      // Spin: the point is to occupy the thread.
    }
  }, everyMs);
  return () => clearInterval(handle);
}
