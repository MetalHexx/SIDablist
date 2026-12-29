import type { Link, TuneStoreReply, TuneStoreRequest } from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import type { TuneIndexRecord } from '@sidablist/analysis';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTuneStoreClient, TUNE_STORE_TIMEOUT_MS } from './tune-store-client.js';

/** The microtask hops of a link pair; the timers are faked, so `settle` would never return. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

const record = { sidHash: 'abc', subtune: 1 } as TuneIndexRecord;

interface Rig {
  readonly client: ReturnType<typeof createTuneStoreClient>;
  /** Storage's end of the link. */
  readonly storage: Link<TuneStoreRequest, TuneStoreReply>;
  readonly requests: TuneStoreRequest[];
}

function link(client: Rig['client']): Pick<Rig, 'storage' | 'requests'> {
  const [clientEnd, storage] = createLinkPair<TuneStoreReply, TuneStoreRequest>();
  const requests: TuneStoreRequest[] = [];
  storage.onMessage((request) => requests.push(request));
  client.connect(clientEnd);
  return { storage, requests };
}

function rig(): Rig {
  const client = createTuneStoreClient();
  return { client, ...link(client) };
}

describe('the tune store client', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads bytes and scan records, and stores one, by the replies to its requests', async () => {
    const { client, storage, requests } = rig();
    const bytes = new Uint8Array([1, 2, 3]);

    const gotBytes = client.getBytes('abc');
    const gotIndex = client.getIndex('abc', 2);
    const stored = client.putIndex(record);
    await settle();
    expect(requests).toEqual([
      { kind: 'get-bytes', id: 1, sidHash: 'abc' },
      { kind: 'get-index', id: 2, sidHash: 'abc', subtune: 2 },
      { kind: 'put-index', id: 3, record },
    ]);

    storage.send({ kind: 'stored', id: 3 });
    storage.send({ kind: 'index', id: 2, record });
    storage.send({ kind: 'bytes', id: 1, bytes });
    await expect(gotBytes).resolves.toEqual(bytes);
    await expect(gotIndex).resolves.toEqual(record);
    await expect(stored).resolves.toBeUndefined();
  });

  it('settles with null when storage holds no bytes or no record', async () => {
    const { client, storage } = rig();
    const bytes = client.getBytes('abc');
    const index = client.getIndex('abc', 1);
    await settle();
    storage.send({ kind: 'bytes', id: 1, bytes: null });
    storage.send({ kind: 'index', id: 2, record: null });
    await expect(bytes).resolves.toBeNull();
    await expect(index).resolves.toBeNull();
  });

  it('rejects with storage reason, and on a reply of the wrong kind', async () => {
    const { client, storage } = rig();
    const failing = client.getBytes('abc');
    const confused = client.getIndex('abc', 1);
    await settle();
    storage.send({ kind: 'failed', id: 1, reason: 'disk' });
    storage.send({ kind: 'stored', id: 2 });
    await expect(failing).rejects.toThrow('disk');
    await expect(confused).rejects.toThrow('unexpected storage reply: stored');
  });

  it('rejects a request storage does not answer in 10 s, and no other', async () => {
    const { client, storage } = rig();
    const silent = client.getBytes('quiet');
    const answered = client.getBytes('quick');
    const outcome = expect(silent).rejects.toThrow('storage did not answer');
    await settle();
    storage.send({ kind: 'bytes', id: 2, bytes: null });
    await expect(answered).resolves.toBeNull();
    await vi.advanceTimersByTimeAsync(TUNE_STORE_TIMEOUT_MS);
    await outcome;
  });

  it('rejects what waits when the link is replaced, and serves the new link', async () => {
    const client = createTuneStoreClient();
    const first = link(client);
    const waiting = client.getBytes('abc');
    const outcome = expect(waiting).rejects.toThrow('the storage link was replaced');
    await settle();

    const second = link(client);
    await outcome;
    first.storage.send({ kind: 'bytes', id: 1, bytes: new Uint8Array() });

    const next = client.getBytes('abc');
    await settle();
    expect(second.requests).toHaveLength(1);
    second.storage.send({ kind: 'bytes', id: second.requests[0].id, bytes: null });
    await expect(next).resolves.toBeNull();
  });

  it('rejects with no link, and never stores bytes', async () => {
    const client = createTuneStoreClient();
    await expect(client.getBytes('abc')).rejects.toThrow('storage is not connected');
    await expect(client.putBytes('abc', new Uint8Array())).rejects.toThrow('putBytes');
  });
});
