import type { ElectronApplication } from 'playwright';
import { expect } from 'vitest';

/** The live-sid utility processes: their pids, by name, from Electron's own process list. */
export const utilityPids = (app: ElectronApplication): Promise<Record<string, number>> =>
  app.evaluate(({ app: electronApp }) => {
    const pids: Record<string, number> = {};
    for (const metric of electronApp.getAppMetrics()) {
      const name = metric.name ?? '';
      if (metric.type === 'Utility' && name.startsWith('live-sid-')) pids[name] = metric.pid;
    }
    return pids;
  });

/** Kills the named utility processes and waits until main has forked each of them again. */
export async function killAndAwaitRefork(
  app: ElectronApplication,
  names: readonly string[],
): Promise<void> {
  const before = await utilityPids(app);
  const doomed = names.map((name) => {
    const pid = before[name];
    if (pid === undefined) throw new Error(`no utility process named ${name}`);
    return pid;
  });
  await app.evaluate((_electron, pids) => {
    for (const pid of pids) process.kill(pid);
  }, doomed);
  await expect
    .poll(
      async () => {
        const now = await utilityPids(app);
        return names.every((name) => now[name] !== undefined && now[name] !== before[name]);
      },
      { timeout: 30_000, interval: 500 },
    )
    .toBe(true);
}
