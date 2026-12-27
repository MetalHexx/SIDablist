import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAppCore,
  type Layout,
  type StorageInbound,
  type StorageOutbound,
} from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import { serveStorage } from './handler.js';
import { openStore, type Store } from './store.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-handler-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function drain(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

function fakeTimers() {
  const pending = new Map<number, () => void>();
  let next = 1;
  return {
    setTimeout(fn: () => void): unknown {
      pending.set(next, fn);
      return next++;
    },
    clearTimeout(handle: unknown): void {
      pending.delete(handle as number);
    },
  };
}

function serve(store: Store) {
  const [coreEnd, storageEnd] = createLinkPair<StorageOutbound, StorageInbound>();
  serveStorage(store, storageEnd);
  const received: StorageOutbound[] = [];
  coreEnd.onMessage((m) => received.push(m));
  return { coreEnd, received };
}

describe('serveStorage', () => {
  it('answers load with the raw snapshot and save with saved', async () => {
    const store = openStore(':memory:');
    const { coreEnd, received } = serve(store);
    coreEnd.send({ kind: 'save', id: 1, patch: { layout: { view: 'x' } as unknown as Layout } });
    coreEnd.send({ kind: 'load', id: 2 });
    await drain();
    expect(received).toEqual([
      { kind: 'saved', id: 1 },
      {
        kind: 'loaded',
        id: 2,
        snapshot: { settings: null, devices: [], layout: { view: 'x' }, window: null },
      },
    ]);
    store.close();
  });

  it('answers a failing save with failed and its message, and ignores unknown kinds', async () => {
    const store = openStore(':memory:');
    const { coreEnd, received } = serve(store);
    const bad = { n: 1n } as unknown as Layout;
    coreEnd.send({ kind: 'save', id: 1, patch: { layout: bad } });
    (coreEnd as { send(m: unknown): void }).send({ kind: 'mystery', id: 2 });
    await drain();
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ kind: 'failed', id: 1 });
    expect((received[0] as { reason: string }).reason).not.toBe('');
    store.close();
  });

  it('serves several links over one store', async () => {
    const store = openStore(':memory:');
    const a = serve(store);
    const b = serve(store);
    a.coreEnd.send({ kind: 'save', id: 1, patch: { layout: { view: 'x' } as unknown as Layout } });
    await drain();
    b.coreEnd.send({ kind: 'load', id: 1 });
    await drain();
    expect(b.received[0]).toMatchObject({ kind: 'loaded', snapshot: { layout: { view: 'x' } } });
    store.close();
  });
});

describe('app core over storage', () => {
  it('loads defaults from an empty store and keeps a saved theme across a reopen', async () => {
    const path = join(dir, 'live.db');
    let ids = 0;
    const open = async () => {
      const store = openStore(path);
      const core = createAppCore({
        platform: 'windows',
        newId: () => `d${++ids}`,
        timers: fakeTimers(),
      });
      const [coreEnd, storageEnd] = createLinkPair<StorageOutbound, StorageInbound>();
      serveStorage(store, storageEnd);
      const attached = core.attachStorage(coreEnd);
      await drain();
      await attached;
      return { core, store };
    };

    const first = await open();
    expect(first.core.getSnapshot().loaded).toBe(true);
    expect(first.core.getSnapshot().settings.theme).not.toBe('light');
    first.core.setTheme('light');
    const flushed = first.core.flush();
    await drain();
    await flushed;
    first.store.close();

    const second = await open();
    expect(second.core.getSnapshot().settings.theme).toBe('light');
    second.store.close();
  });
});
