import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    passWithNoTests: true,
    // Specs that run the emulator over long stretches take seconds, and longer on a loaded CI
    // runner than vitest's 5 s default allows.
    testTimeout: 30_000,
    // Forked workers, started with --expose-gc so a spec can force a collection and read the heap
    // (testing/measure-allocation.ts). The worker_threads pool cannot take V8 flags per worker.
    pool: 'forks',
    execArgv: ['--expose-gc'],
  },
});
