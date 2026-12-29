import { parseSidFile } from '@sidablist/core';
import { TUNE_INDEX_FORMAT_VERSION } from '@sidablist/analysis';
import { afterEach, describe, expect, it } from 'vitest';
import { FOERKLAEDD_GUD_7SID, MASTER_AND_SERVANT, sidBytes } from '../__fixtures__/sids.js';
import { aWorkerAnalysis } from '../testing/doubles.js';
import { createWorkerAnalysis, type WorkerAnalysis } from './worker-analysis.js';

/** Real `worker_threads` workers over the built `dist/analysis.worker.js`: `pnpm test` builds first. */

let analysis: WorkerAnalysis;
afterEach(() => analysis.dispose());

describe('the analysis worker', () => {
  it('answers a ping', async () => {
    analysis = aWorkerAnalysis();
    await expect(analysis.ping()).resolves.toBe(true);
  });

  it('indexes a tune on the worker and returns its record', async () => {
    analysis = aWorkerAnalysis();
    const record = await analysis.indexer.index(sidBytes(MASTER_AND_SERVANT), {
      sidHash: 'master',
      subtune: 1,
    });
    expect(record).toMatchObject({
      sidHash: 'master',
      subtune: 1,
      formatVersion: TUNE_INDEX_FORMAT_VERSION,
    });
  }, 30_000);

  it('rejects an index of bytes that are no tune', async () => {
    analysis = aWorkerAnalysis();
    await expect(
      analysis.indexer.index(new Uint8Array(8), { sidHash: 'junk', subtune: 1 }),
    ).rejects.toThrow();
  });

  it('answers a deck scan, and keeps a deck session apart from the index run before it', async () => {
    analysis = aWorkerAnalysis();
    await analysis.indexer.index(sidBytes(MASTER_AND_SERVANT), { sidHash: 'master', subtune: 1 });
    // The index run's session is 1 on the worker, and so is this deck's first on the main thread: a
    // scan that deepened the held one would answer for the other tune and its far longer run.
    const frames = 40;
    const result = await analysis.scanner.scan({
      id: 1,
      session: 1,
      file: parseSidFile(sidBytes(FOERKLAEDD_GUD_7SID)),
      subtune: 1,
      maxFrames: frames,
      keep: false,
    });
    expect(result.kind).toBe('done');
    expect(result.kind === 'done' && result.output.frames).toBe(frames);
  }, 30_000);

  it('reports a worker that cannot start, and starts none after dispose', async () => {
    analysis = createWorkerAnalysis({
      workerUrl: new URL('../../dist/not-there.worker.js', import.meta.url),
    });
    await expect(analysis.ping()).resolves.toBe(false);
    await expect(
      analysis.indexer.index(sidBytes(MASTER_AND_SERVANT), { sidHash: 'master', subtune: 1 }),
    ).rejects.toThrow();
    const scan = await analysis.scanner.scan({
      id: 2,
      session: 2,
      file: parseSidFile(sidBytes(MASTER_AND_SERVANT)),
      subtune: 1,
      maxFrames: 0,
    });
    expect(scan.kind).toBe('failed');

    analysis.dispose();
    await expect(analysis.ping()).resolves.toBe(false);
  });
});
