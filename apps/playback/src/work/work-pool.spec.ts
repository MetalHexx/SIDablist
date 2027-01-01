import { TUNE_INDEX_FORMAT_VERSION } from '@sidablist/analysis';
import { frames, parseSidFile, replayToFrame, type ReplayRequest } from '@sidablist/core';
import { afterEach, describe, expect, it } from 'vitest';
import { DECLINE_FM, MASTER_AND_SERVANT, sidBytes } from '../__fixtures__/sids.js';
import { createWorkPool, heavyThreads, type WorkPool } from './work-pool.js';

/** Real `worker_threads` workers over the built `dist/analysis.worker.js`: `pnpm test` builds first. */

const WORKER = new URL('../../dist/analysis.worker.js', import.meta.url);
const NO_MUTES = [false, false, false];
const SLOW = 60_000;

const master = sidBytes(MASTER_AND_SERVANT);

const pools: WorkPool[] = [];
function aPool(cores: number, workerUrl = WORKER): WorkPool {
  const pool = createWorkPool({ workerUrl, cores });
  pools.push(pool);
  return pool;
}
afterEach(() => {
  for (const pool of pools.splice(0)) pool.dispose();
});

const tune = (sidHash: string) => ({ sidHash, subtune: 1 });

function replayOf(bytes: Uint8Array, targetFrame: number, subtune = 1): Omit<ReplayRequest, 'id'> {
  return {
    file: parseSidFile(bytes),
    subtune,
    targetFrame: frames(targetFrame),
    mutes: NO_MUTES,
  };
}

/** Names each job as it finishes. */
function finishing() {
  const order: string[] = [];
  const track = (name: string, job: Promise<unknown>) => job.then(() => order.push(name));
  return { order, track };
}

describe('heavyThreads', () => {
  it.each([
    [1, 1],
    [4, 1],
    [8, 2],
    [12, 4],
    [24, 8],
    [64, 8],
  ])('uses for %i cores at most %i threads', (cores, threads) => {
    expect(heavyThreads(cores)).toBe(threads);
  });
});

describe('the work pool', () => {
  it(
    'answers a ping, an open, a replay and a scan from its threads',
    async () => {
      const pool = aPool(8);
      await expect(pool.ping()).resolves.toBe(true);

      const opened = await pool.open(master, 1, {}, 'now');
      expect(opened.subtune).toBe(1);
      expect(opened.images[0].frame).toBe(0);

      const replayed = await pool.replay(replayOf(master, 50), 'now');
      expect(replayed).toEqual(replayToFrame(parseSidFile(master), 1, frames(50), NO_MUTES));

      await expect(pool.scan(tune('master'), master, 'now')).resolves.toMatchObject({
        sidHash: 'master',
        subtune: 1,
        formatVersion: TUNE_INDEX_FORMAT_VERSION,
      });
    },
    SLOW,
  );

  it('rejects with the reason when a job fails', async () => {
    const pool = aPool(8);
    await expect(pool.open(new Uint8Array(8), 1, {}, 'now')).rejects.toThrow(/\S/);
    await expect(pool.scan(tune('junk'), new Uint8Array(8), 'now')).rejects.toThrow(/\S/);
    await expect(pool.replay(replayOf(master, 10, 99), 'now')).rejects.toThrow(/frame 10/);
  });

  it(
    'takes the only thread for a scan that is waited for, and finishes what it took later',
    async () => {
      const pool = aPool(3);
      const { order, track } = finishing();
      const jobs = [
        track('a', pool.scan(tune('a'), master, 'ahead')),
        track('b', pool.scan(tune('b'), master, 'ahead')),
        track('c', pool.scan(tune('c'), master, 'ahead')),
        track('now', pool.scan(tune('d'), master, 'now')),
      ];
      await Promise.all(jobs);
      expect(order).toEqual(['now', 'a', 'b', 'c']);
    },
    SLOW,
  );

  it(
    'brings a queued job forward when its tune is hurried',
    async () => {
      const pool = aPool(3);
      const { order, track } = finishing();
      const jobs = ['a', 'b', 'c'].map((name) =>
        track(name, pool.scan(tune(name), master, 'ahead')),
      );
      pool.hurry(tune('c'));
      await Promise.all(jobs);
      expect(order).toEqual(['c', 'a', 'b']);
    },
    SLOW,
  );

  it(
    'leaves a running job its thread once its tune is hurried',
    async () => {
      const pool = aPool(3);
      const { order, track } = finishing();
      const first = track('a', pool.scan(tune('a'), master, 'ahead'));
      pool.hurry(tune('a'));
      const second = track('b', pool.scan(tune('b'), master, 'now'));
      await Promise.all([first, second]);
      expect(order).toEqual(['a', 'b']);
    },
    SLOW,
  );

  it(
    'works ahead one job at a time, and still starts at once what is waited for',
    async () => {
      const pool = aPool(24);
      const { order, track } = finishing();
      await Promise.all([
        track('scan ahead', pool.scan(tune('a'), master, 'ahead')),
        track('replay ahead', pool.replay(replayOf(master, 0), 'ahead')),
        track('replay now', pool.replay(replayOf(master, 0), 'now')),
      ]);
      expect(order).toEqual(['replay now', 'scan ahead', 'replay ahead']);
    },
    SLOW,
  );

  it('answers two runners that use one request id, each with its own tune', async () => {
    const pool = aPool(8);
    const other = sidBytes(DECLINE_FM);
    const [first, second] = await Promise.all(
      [master, other].map((bytes) => pool.replayRunner().run({ id: 1, ...replayOf(bytes, 100) })),
    );
    expect(first).toEqual({
      id: 1,
      ok: true,
      result: replayToFrame(parseSidFile(master), 1, frames(100), NO_MUTES),
    });
    expect(second).toEqual({
      id: 1,
      ok: true,
      result: replayToFrame(parseSidFile(other), 1, frames(100), NO_MUTES),
    });
  });

  it(
    'answers a failed replay without rejecting, and drops only a disposed runner’s jobs',
    async () => {
      const pool = aPool(3);
      const scan = pool.scan(tune('a'), master, 'now');
      const dropped = pool.replayRunner();
      const kept = pool.replayRunner();
      const droppedRun = dropped.run({ id: 1, ...replayOf(master, 10) });
      const keptRun = kept.run({ id: 1, ...replayOf(master, 10) });
      const failedRun = kept.run({ id: 2, ...replayOf(master, 10, 99) });
      dropped.dispose();

      await expect(droppedRun).resolves.toMatchObject({ id: 1, ok: false });
      await expect(keptRun).resolves.toMatchObject({ id: 1, ok: true });
      await expect(failedRun).resolves.toMatchObject({ id: 2, ok: false });
      await expect(scan).resolves.toMatchObject({ sidHash: 'a' });
    },
    SLOW,
  );

  it('rejects everything when the worker file cannot start', async () => {
    const pool = aPool(8, new URL('../../dist/not-there.worker.js', import.meta.url));
    await expect(pool.ping()).resolves.toBe(false);
    await expect(pool.open(master, 1, {}, 'now')).rejects.toThrow(/worker/);
    await expect(pool.scan(tune('a'), master, 'ahead')).rejects.toThrow(/worker/);
    await expect(pool.replay(replayOf(master, 1), 'now')).rejects.toThrow(/worker/);
  });

  it('rejects the job of a thread that stops by itself, and tries another for the next', async () => {
    const stopping = new URL(
      `data:text/javascript,import { parentPort } from 'node:worker_threads';` +
        `parentPort.on('message', () => process.exit(0));`,
    );
    const pool = aPool(3, stopping);
    await expect(pool.scan(tune('a'), master, 'now')).rejects.toThrow('stopped');
    await expect(pool.scan(tune('b'), master, 'now')).rejects.toThrow('stopped');
    await expect(pool.open(master, 1, {}, 'now')).rejects.toThrow('stopped');
  });

  it('rejects what waits when disposed, and what is asked for after', async () => {
    const pool = aPool(3);
    const waiting = [
      pool.open(master, 1, {}, 'ahead'),
      pool.scan(tune('a'), master, 'ahead'),
      pool.scan(tune('b'), master, 'ahead'),
      pool.replay(replayOf(master, 1), 'now'),
    ];
    const settled = Promise.allSettled(waiting);
    pool.dispose();
    expect((await settled).map((result) => result.status)).toEqual(waiting.map(() => 'rejected'));
    await expect(pool.scan(tune('c'), master, 'now')).rejects.toThrow('disposed');
    await expect(pool.ping()).resolves.toBe(false);
  });
});
