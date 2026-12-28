import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  type Link,
  type StorageInbound,
  type StorageOutbound,
} from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import { createStorageClient } from './storage-client.js';

type Server = Link<StorageInbound, StorageOutbound>;

/** Opens a fresh link pair on each call and gives the test the storage end of it. */
function setup(): {
  client: ReturnType<typeof createStorageClient>;
  servers: Server[];
  logs: string[];
} {
  const servers: Server[] = [];
  const logs: string[] = [];
  const client = createStorageClient({
    open: () => {
      const [main, storage] = createLinkPair<StorageOutbound, StorageInbound>();
      servers.push(storage as unknown as Server);
      return main;
    },
    log: (message) => logs.push(message),
  });
  return { client, servers, logs };
}

describe('createStorageClient', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('loads the snapshot, normalized', async () => {
    const { client, servers } = setup();
    client.connect();
    servers[0]!.onMessage((message) => {
      if (message.kind === 'load') {
        servers[0]!.send({
          kind: 'loaded',
          id: message.id,
          snapshot: { settings: { theme: 'light', zoom: 123, developerMode: true } },
        });
      }
    });
    const result = await client.load(2000);
    expect(result.loaded).toBe(true);
    expect(result.snapshot.settings).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'light',
      zoom: 125,
      developerMode: true,
    });
    expect(result.snapshot.window).toBeNull();
  });

  it('loads through the collection broadcasts that carry no id', async () => {
    const { client, servers } = setup();
    client.connect();
    servers[0]!.onMessage((message) => {
      if (message.kind === 'load') {
        servers[0]!.send({ kind: 'sources', sources: [] });
        servers[0]!.send({ kind: 'collection-changed', revision: 1 });
        servers[0]!.send({
          kind: 'loaded',
          id: message.id,
          snapshot: { settings: { theme: 'light' } },
        });
      }
    });
    const result = await client.load(2000);
    expect(result.loaded).toBe(true);
    expect(result.snapshot.settings.theme).toBe('light');
  });

  it('falls back to the defaults when storage does not answer in time', async () => {
    const { client, logs } = setup();
    client.connect();
    const pending = client.load(2000);
    await vi.advanceTimersByTimeAsync(2000);
    const result = await pending;
    expect(result.loaded).toBe(false);
    expect(result.snapshot.settings.theme).toBe('dark');
    expect(logs).toHaveLength(1);
  });

  it('falls back to the defaults when storage says the load failed', async () => {
    const { client, servers } = setup();
    client.connect();
    servers[0]!.onMessage((message) => {
      if (message.kind === 'load') {
        servers[0]!.send({ kind: 'failed', id: message.id, reason: 'disk' });
      }
    });
    const result = await client.load(2000);
    expect(result.loaded).toBe(false);
  });

  it('resolves a save only on the answer with its own id', async () => {
    const { client, servers } = setup();
    client.connect();
    const answers: StorageOutbound[] = [];
    servers[0]!.onMessage((message) => {
      if (message.kind === 'save') {
        servers[0]!.send({ kind: 'saved', id: message.id + 100 });
        answers.push({ kind: 'saved', id: message.id });
      }
    });
    let settled: boolean | null = null;
    void client
      .save({ window: { x: 0, y: 0, width: 1, height: 1, maximized: false } }, 1000)
      .then((ok) => (settled = ok));
    await vi.advanceTimersByTimeAsync(10);
    expect(settled).toBeNull();
    servers[0]!.send(answers[0]!);
    await vi.advanceTimersByTimeAsync(10);
    expect(settled).toBe(true);
  });

  it('answers a save false when storage never answers', async () => {
    const { client } = setup();
    client.connect();
    const pending = client.save({}, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toBe(false);
  });

  it('sends on the newest link after connecting again, as after a storage re-fork', async () => {
    const { client, servers } = setup();
    client.connect();
    client.connect();
    expect(servers).toHaveLength(2);
    const received: string[][] = [[], []];
    servers.forEach((server, i) => server.onMessage((m) => received[i]!.push(m.kind)));
    void client.save({}, 1000);
    await vi.advanceTimersByTimeAsync(10);
    expect(received).toEqual([[], ['save']]);
  });

  it('settles a request still waiting on the old link when it connects again', async () => {
    const { client } = setup();
    client.connect();
    const pending = client.save({}, 60_000);
    client.connect();
    expect(await pending).toBe(false);
  });

  it('answers false at once when there is no link to send on', async () => {
    const client = createStorageClient({ open: () => null, log: () => undefined });
    client.connect();
    expect(await client.save({}, 1000)).toBe(false);
  });
});
