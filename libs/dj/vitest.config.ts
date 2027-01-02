import { configDefaults, defineConfig } from 'vitest/config';

/** Specs timed on the real clock, which the CPU the other specs take would make late. */
const REALTIME = 'src/**/*.realtime.spec.ts';

export default defineConfig({
  test: {
    environment: 'node',
    // Specs that play a deck through many positions run for seconds, and longer on a loaded CI
    // runner than vitest's 5 s default allows.
    testTimeout: 30_000,
    // Forked workers, started with --expose-gc so a spec can force a collection and read the heap.
    // The worker_threads pool cannot take V8 flags per worker.
    pool: 'forks',
    execArgv: ['--expose-gc'],
    projects: [
      {
        extends: true,
        test: {
          name: 'dj',
          include: ['src/**/*.spec.ts'],
          exclude: [...configDefaults.exclude, REALTIME],
        },
      },
      // A later group starts once the earlier one has finished, so these run with the machine free.
      {
        extends: true,
        test: { name: 'dj-realtime', include: [REALTIME], sequence: { groupOrder: 1 } },
      },
    ],
  },
});
