import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TuneStoreReply, TuneStoreRequest } from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import type { TuneIndexRecord } from '@sidablist/analysis';
import { MASTER_AND_SERVANT, RSID_12345, sidBytes } from '../__fixtures__/sids.js';
import { createCollection } from '../collection/collection.js';
import { openDatabase } from '../store.js';
import { serveTuneStore } from './serve-tune-store.js';

const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');

let dir: string;
let root: string;
const cleanups: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-tune-store-'));
  root = join(dir, 'music');
  mkdirSync(root);
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const record = (sidHash: string): TuneIndexRecord =>
  ({
    sidHash,
    subtune: 1,
    loopStartFrame: 0,
    loopPeriodFrames: 6700,
    endedAtFrame: null,
    sectionBoundaries: [],
    detectedMoments: [],
    tonic: 0,
    mode: 'minor',
    camelot: '5A',
    tuningReferenceHz: 440,
    tuningCents: 0,
    keyConfidence: 'strong',
    scalePitchClasses: [],
    beatGrid: { beatFrames: 20, beatOneFrame: 0, startFrame: 0, endFrame: null },
    beatConfidence: 'strong',
    callsPerFrame: 1,
    exactCallsPerFrame: 1,
    timingMode: 'exact',
    formatVersion: 7,
    computedAt: '2026-01-01T00:00:00.000Z',
  }) as TuneIndexRecord;

/** A collection over `root` with its one source read, served over a link pair. */
async function connect() {
  const db = openDatabase(':memory:');
  const collection = createCollection(db, {
    log: { warn: () => undefined, error: () => undefined },
    changedIntervalMs: 10,
    progressIntervalMs: 5,
    folderWatch: { debounceMs: 30, rootCheckMs: 100 },
  });
  cleanups.push(() => {
    collection.close();
    db.close();
  });
  const [playbackEnd, storageEnd] = createLinkPair<TuneStoreReply, TuneStoreRequest>();
  serveTuneStore(collection, storageEnd);
  const replies: TuneStoreReply[] = [];
  playbackEnd.onMessage((reply) => replies.push(reply));
  await collection.addFolder(root);
  await vi.waitFor(() => expect(collection.sources()[0]).toMatchObject({ status: 'watching' }), {
    timeout: 8000,
    interval: 15,
  });
  const ask = async (request: TuneStoreRequest): Promise<TuneStoreReply> => {
    playbackEnd.send(request);
    await vi.waitFor(() => expect(replies.some((r) => r.id === request.id)).toBe(true), {
      timeout: 8000,
      interval: 10,
    });
    return replies.find((r) => r.id === request.id)!;
  };
  return { collection, ask, replies, playbackEnd };
}

describe('serveTuneStore', () => {
  it('answers the bytes of a tune that has been read, and null for a hash nothing holds', async () => {
    const bytes = sidBytes(MASTER_AND_SERVANT);
    writeFileSync(join(root, 'master.sid'), bytes);
    const { ask } = await connect();

    const found = await ask({ kind: 'get-bytes', id: 1, sidHash: md5(bytes) });
    expect(found).toMatchObject({ kind: 'bytes', id: 1 });
    expect(Buffer.from((found as { bytes: Uint8Array }).bytes)).toEqual(Buffer.from(bytes));
    expect(await ask({ kind: 'get-bytes', id: 2, sidHash: 'f'.repeat(32) })).toEqual({
      kind: 'bytes',
      id: 2,
      bytes: null,
    });
  });

  it('answers null for a tune whose file changed, and catches the place up', async () => {
    const original = sidBytes(MASTER_AND_SERVANT);
    const replacement = sidBytes(RSID_12345);
    const file = join(root, 'tune.sid');
    writeFileSync(file, original);
    const { ask, collection } = await connect();

    writeFileSync(file, replacement);
    expect(await ask({ kind: 'get-bytes', id: 1, sidHash: md5(original) })).toEqual({
      kind: 'bytes',
      id: 1,
      bytes: null,
    });
    await vi.waitFor(
      async () => {
        expect(await collection.readTune(md5(replacement))).not.toBeNull();
        expect(await collection.readTune(md5(original))).toBeNull();
      },
      { timeout: 8000, interval: 20 },
    );
  });

  it('round-trips a scan record', async () => {
    const hash = md5(sidBytes(MASTER_AND_SERVANT));
    writeFileSync(join(root, 'master.sid'), sidBytes(MASTER_AND_SERVANT));
    const { ask } = await connect();

    expect(await ask({ kind: 'get-index', id: 1, sidHash: hash, subtune: 1 })).toEqual({
      kind: 'index',
      id: 1,
      record: null,
    });
    expect(await ask({ kind: 'put-index', id: 2, record: record(hash) })).toEqual({
      kind: 'stored',
      id: 2,
    });
    expect(await ask({ kind: 'get-index', id: 3, sidHash: hash, subtune: 1 })).toEqual({
      kind: 'index',
      id: 3,
      record: record(hash),
    });
  });

  it('answers failed for a request it cannot serve, and keeps serving', async () => {
    const { ask, playbackEnd, replies } = await connect();

    const failed = await ask({ kind: 'put-index', id: 1, record: {} as TuneIndexRecord });
    expect(failed).toMatchObject({ kind: 'failed', id: 1 });
    const unknown = await ask({ kind: 'nonsense', id: 2 } as unknown as TuneStoreRequest);
    expect(unknown).toMatchObject({ kind: 'failed', id: 2 });
    playbackEnd.send(null as unknown as TuneStoreRequest);
    expect(await ask({ kind: 'get-bytes', id: 3, sidHash: 'a'.repeat(32) })).toMatchObject({
      kind: 'bytes',
      id: 3,
    });
    expect(replies).toHaveLength(3);
  });
});
