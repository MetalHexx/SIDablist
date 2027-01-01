import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_NODE,
  type SourceInfo,
  type StorageInbound,
  type StorageOutbound,
} from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import { MASTER_AND_SERVANT, RSID_12345, sidBytes, withTitle } from '../__fixtures__/sids.js';
import { serveStorage } from '../handler.js';
import { createStore, openDatabase } from '../store.js';
import { createCollection } from './collection.js';
import type { AsyncQueries } from './query-protocol.js';
import { serveCollection } from './serve-collection.js';

let dir: string;
let root: string;
const cleanups: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-serve-collection-'));
  root = join(dir, 'music');
  mkdirSync(root);
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function connect(queries?: AsyncQueries) {
  const db = openDatabase(':memory:');
  const store = createStore(db);
  const collection = createCollection(db, {
    log: { warn: () => undefined, error: () => undefined },
    changedIntervalMs: 10,
    progressIntervalMs: 5,
    folderWatch: { debounceMs: 30, rootCheckMs: 100 },
  });
  cleanups.push(() => {
    collection.close();
    store.close();
  });
  const [coreEnd, storageEnd] = createLinkPair<StorageOutbound, StorageInbound>();
  serveStorage(store, storageEnd);
  serveCollection(collection, storageEnd, queries);
  const received: StorageOutbound[] = [];
  coreEnd.onMessage((message) => received.push(message));
  const of = <K extends StorageOutbound['kind']>(kind: K) =>
    received.filter((m): m is Extract<StorageOutbound, { kind: K }> => m.kind === kind);
  return { coreEnd, received, of, collection };
}

const waitFor = (check: () => void): Promise<void> =>
  vi.waitFor(check, { timeout: 8000, interval: 15 });

describe('serveCollection', () => {
  it('sends the sources on connect', async () => {
    const { of } = connect();
    await waitFor(() => expect(of('sources')).toEqual([{ kind: 'sources', sources: [] }]));
  });

  it('answers add-folder with source-added, then broadcasts progress up to everything read', async () => {
    for (let i = 0; i < 80; i++) {
      writeFileSync(join(root, `t${i}.sid`), withTitle(sidBytes(RSID_12345), `tune ${i}`));
    }
    writeFileSync(join(root, 'master.sid'), sidBytes(MASTER_AND_SERVANT));
    const { coreEnd, of } = connect();
    coreEnd.send({ kind: 'add-folder', id: 7, path: root });

    await waitFor(() => expect(of('source-added')).toHaveLength(1));
    const [added] = of('source-added');
    expect(added).toMatchObject({
      id: 7,
      source: { kind: 'folder', path: root, status: 'reading' },
    });

    await waitFor(() => {
      const last = of('sources').at(-1)?.sources[0];
      expect(last).toMatchObject({ status: 'watching', read: 81, total: 81, tunes: 81 });
    });
    const sources = of('sources').flatMap((m) => m.sources);
    expect(sources.every((s: SourceInfo) => s.id === added!.source.id)).toBe(true);
    expect(of('collection-changed').length).toBeGreaterThan(0);
    expect(of('failed')).toEqual([]);
  });

  it('fails an add-folder for something that is not a folder', async () => {
    writeFileSync(join(root, 'a.sid'), sidBytes(RSID_12345));
    const { coreEnd, of } = connect();
    coreEnd.send({ kind: 'add-folder', id: 1, path: join(root, 'a.sid') });
    coreEnd.send({ kind: 'add-folder', id: 2, path: join(root, 'missing') });
    await waitFor(() => expect(of('failed')).toHaveLength(2));
    // The two paths are looked at concurrently, so either reply may come first.
    expect(of('failed').sort((a, b) => a.id - b.id)).toEqual([
      { kind: 'failed', id: 1, reason: expect.stringContaining('not an existing folder') },
      { kind: 'failed', id: 2, reason: expect.stringContaining('not an existing folder') },
    ]);
    expect(of('source-added')).toEqual([]);
  });

  it('answers remove-source with source-removed, and fails for one that is not there', async () => {
    writeFileSync(join(root, 'a.sid'), sidBytes(RSID_12345));
    const { coreEnd, of, collection } = connect();
    coreEnd.send({ kind: 'add-folder', id: 1, path: root });
    await waitFor(() => expect(of('source-added')).toHaveLength(1));
    const id = of('source-added')[0]!.source.id;
    coreEnd.send({ kind: 'remove-source', id: 2, source: id });
    await waitFor(() => expect(of('source-removed')).toEqual([{ kind: 'source-removed', id: 2 }]));
    expect(collection.sources()).toEqual([]);
    await waitFor(() => expect(of('sources').at(-1)?.sources).toEqual([]));

    coreEnd.send({ kind: 'remove-source', id: 3, source: id });
    await waitFor(() => expect(of('failed')).toHaveLength(1));
    expect(of('failed')[0]).toMatchObject({ id: 3 });
  });

  it('answers tune-bytes with the file, and with null for a hash no place holds', async () => {
    const bytes = sidBytes(RSID_12345);
    writeFileSync(join(root, 'a.sid'), bytes);
    const { coreEnd, of } = connect();
    coreEnd.send({ kind: 'add-folder', id: 1, path: root });
    await waitFor(() => expect(of('sources').at(-1)?.sources[0]).toMatchObject({ tunes: 1 }));

    const sidHash = createHash('md5').update(bytes).digest('hex');
    coreEnd.send({ kind: 'tune-bytes', id: 2, sidHash });
    coreEnd.send({ kind: 'tune-bytes', id: 3, sidHash: '0'.repeat(32) });
    await waitFor(() => expect(of('tune-bytes-result')).toHaveLength(2));
    const replies = of('tune-bytes-result').sort((a, b) => a.id - b.id);
    expect(Array.from(replies[0]!.bytes!)).toEqual(Array.from(bytes));
    expect(replies[1]!.bytes).toBeNull();
    expect(of('failed')).toEqual([]);
  });

  it('hands the queries each search as it was sent', async () => {
    const searches: (string | null)[] = [];
    const { coreEnd, of } = connect({
      tree: async (_node, search) => {
        searches.push(search);
        return [];
      },
      rows: async (query) => {
        searches.push(query.search);
        return { total: 0, rows: [], partial: false };
      },
      subtunes: async () => [],
    });
    coreEnd.send({ kind: 'tree', id: 1, node: null, search: ' "Delta" -demo ' });
    coreEnd.send({
      kind: 'rows',
      id: 2,
      query: { node: ALL_NODE, search: 'hubb', sort: null, offset: 0, limit: 5 },
    });
    await waitFor(() => expect(of('rows-result')).toHaveLength(1));
    expect(searches).toEqual([' "Delta" -demo ', 'hubb']);
  });

  it('leaves load and save to the settings handler on the same link, and ignores kinds it does not own', async () => {
    const { coreEnd, of, received } = connect();
    coreEnd.send({ kind: 'load', id: 1 });
    coreEnd.send({ kind: 'not-a-kind', id: 2 } as unknown as StorageInbound);
    await waitFor(() => expect(of('loaded')).toHaveLength(1));
    expect(received.map((m) => m.kind).filter((kind) => kind !== 'sources')).toEqual(['loaded']);
  });
});
