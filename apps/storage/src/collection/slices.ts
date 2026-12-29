/** How long synchronous work runs before it lets the event loop go. */
export const SLICE_MS = 8;
/**
 * Rows written per transaction by the batched jobs. On a database file a tune row costs about 2.5 ms
 * (it updates the 26 sort indexes) and each commit a sync of its own, so a chunk is some 20 ms of
 * the thread: whatever waits behind it, a query from the page included, waits that long.
 */
export const ROW_CHUNK = 4;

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
