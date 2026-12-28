/** How long synchronous work runs before it lets the event loop go. */
export const SLICE_MS = 8;
/**
 * Rows written per transaction by the batched jobs. A row costs about 0.2 ms on a database file, so
 * a chunk is a couple of milliseconds and the slice budget, not the chunk, sets how long a run is.
 */
export const ROW_CHUNK = 8;

export const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * Returns a function to await after each chunk of synchronous work: it yields to the event loop once
 * `SLICE_MS` has passed since the last yield (or since this was created), and otherwise returns at
 * once. Create it where the synchronous run starts, not before waiting on I/O.
 */
export function createYielder(): () => Promise<void> {
  let started = performance.now();
  return async () => {
    if (performance.now() - started < SLICE_MS) return;
    await yieldToLoop();
    started = performance.now();
  };
}
