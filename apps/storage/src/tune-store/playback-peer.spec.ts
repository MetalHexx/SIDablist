import { describe, expect, it } from 'vitest';
import type { EmitterPortLike } from '@live-sid/core';
import type { Collection } from '../collection/collection.js';
import { createPlaybackPeer } from './playback-peer.js';

type Listener = (event: { readonly data: unknown }) => void;

function fakePort() {
  const listeners = new Set<Listener>();
  const sent: unknown[] = [];
  let closed = false;
  const port: EmitterPortLike = {
    postMessage: (message) => void sent.push(message),
    on: (_event, listener) => void listeners.add(listener),
    off: (_event, listener) => void listeners.delete(listener),
    start: () => undefined,
    close: () => {
      closed = true;
    },
  };
  return {
    port,
    sent,
    isClosed: () => closed,
    receive: (data: unknown) => listeners.forEach((l) => l({ data })),
  };
}

const collection = {
  getScanRecord: () => null,
} as unknown as Collection;

describe('createPlaybackPeer', () => {
  it('serves the tune store on the port it is given', () => {
    const first = fakePort();
    createPlaybackPeer(collection)(first.port);
    first.receive({ kind: 'get-index', id: 1, sidHash: 'a', subtune: 1 });
    expect(first.sent).toEqual([{ kind: 'index', id: 1, record: null }]);
  });

  it('closes and stops serving the previous port when a new one arrives', () => {
    const serve = createPlaybackPeer(collection);
    const old = fakePort();
    const fresh = fakePort();
    serve(old.port);
    serve(fresh.port);

    expect(old.isClosed()).toBe(true);
    expect(fresh.isClosed()).toBe(false);
    fresh.receive({ kind: 'get-index', id: 2, sidHash: 'a', subtune: 1 });
    expect(fresh.sent).toHaveLength(1);
  });
});
