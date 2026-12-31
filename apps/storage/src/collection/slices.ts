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
 * Who may write the database. SQLite lets one connection write at a time, so while a removal's
 * thread does, nothing on this one may: a write waiting inside SQLite holds up everything storage
 * answers, so writes wait here instead. One object for the process.
 */
export interface WriteTurns {
  /** Awaited by a job before each transaction: at once, or, while an `alone` runs, when it ends. Never inside `during` or `alone`. */
  turn(): Promise<void>;
  /** Work that writes where it cannot wait. It waits to start while an `alone` runs or is waiting to. */
  during<T>(work: () => Promise<T>): Promise<T>;
  /** Runs `work` once no `during` is running, with every job held at its next turn while it runs. One at a time. */
  alone<T>(work: () => Promise<T>): Promise<T>;
  /**
   * One short write from outside the jobs: run at once, synchronously, when nobody is alone.
   * Otherwise kept, in order, and run when `alone` ends, before any turn is given or any `during`
   * starts. Settles with the write.
   */
  write(work: () => void): Promise<void>;
  /** For shutdown, once the removal's thread is ended: runs what `write` still holds. */
  flush(): void;
}

export function createWriteTurns(): WriteTurns {
  let durings = 0;
  let isAlone = false;
  const waitingAlone: (() => void)[] = [];
  const waitingDuring: (() => void)[] = [];
  const waitingTurn: (() => void)[] = [];
  const held: (() => void)[] = [];

  /** An `alone` runs or is waiting to, so no `during` starts: one that did could starve it. */
  const claimed = (): boolean => isAlone || waitingAlone.length > 0;

  function flush(): void {
    for (let next = held.shift(); next !== undefined; next = held.shift()) next();
  }

  /** Lets in whoever may go now: the next `alone` once no `during` runs, else who need not wait. */
  function admit(): void {
    if (isAlone) return;
    if (waitingAlone.length === 0) {
      for (const start of waitingDuring.splice(0)) {
        durings++;
        start();
      }
    } else if (durings === 0) {
      isAlone = true;
      waitingAlone.shift()!();
      return;
    }
    for (const go of waitingTurn.splice(0)) go();
  }

  return {
    turn() {
      if (!isAlone) return Promise.resolve();
      return new Promise((resolve) => waitingTurn.push(resolve));
    },

    async during(work) {
      if (claimed()) await new Promise<void>((resolve) => waitingDuring.push(resolve));
      else durings++;
      try {
        return await work();
      } finally {
        durings--;
        admit();
      }
    },

    async alone(work) {
      if (claimed() || durings > 0) {
        await new Promise<void>((resolve) => waitingAlone.push(resolve));
      } else {
        isAlone = true;
      }
      try {
        return await work();
      } finally {
        // Still alone while these run, so a write one of them makes keeps its place in the line.
        flush();
        isAlone = false;
        admit();
      }
    },

    write(work) {
      return new Promise((resolve, reject) => {
        const run = (): void => {
          try {
            work();
            resolve();
          } catch (error) {
            reject(error);
          }
        };
        if (isAlone) held.push(run);
        else run();
      });
    },

    flush,
  };
}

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
