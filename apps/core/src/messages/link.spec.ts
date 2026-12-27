import { describe, expect, it } from 'vitest';
import { createLinkPair } from '../testing/index.js';
import { linkFromEmitterPort, linkFromWebPort } from './link.js';

describe('createLinkPair', () => {
  it('delivers on a microtask, as a clone', async () => {
    const [a, b] = createLinkPair<string, { n: number[] }>();
    const received: { n: number[] }[] = [];
    b.onMessage((m) => received.push(m));
    const sent = { n: [1] };
    a.send(sent);
    expect(received).toHaveLength(0);
    await Promise.resolve();
    expect(received).toEqual([sent]);
    expect(received[0]).not.toBe(sent);
  });

  it('throws on a message that could not cross a real port', () => {
    const [a] = createLinkPair<unknown, unknown>();
    expect(() => a.send({ f: () => 1 })).toThrow();
  });

  it('stops delivering after unsubscribe or close', async () => {
    const [a, b] = createLinkPair<number, number>();
    const seen: number[] = [];
    const off = b.onMessage((m) => seen.push(m));
    a.send(1);
    await Promise.resolve();
    off();
    a.send(2);
    await Promise.resolve();
    b.onMessage((m) => seen.push(m * 10));
    b.close();
    a.send(3);
    await Promise.resolve();
    expect(seen).toEqual([1]);
  });
});

describe('port adapters', () => {
  it('adapts a web port and unsubscribes', () => {
    const handlers = new Set<(e: { data: unknown }) => void>();
    const posted: unknown[] = [];
    let started = 0;
    const link = linkFromWebPort<string, number>({
      postMessage: (m) => posted.push(m),
      addEventListener: (_t, l) => handlers.add(l),
      removeEventListener: (_t, l) => handlers.delete(l),
      start: () => started++,
      close: () => undefined,
    });
    const got: string[] = [];
    const off = link.onMessage((m) => got.push(m));
    for (const h of handlers) h({ data: 'hi' });
    link.send(7);
    off();
    expect(got).toEqual(['hi']);
    expect(posted).toEqual([7]);
    expect(started).toBe(1);
    expect(handlers.size).toBe(0);
  });

  it('adapts an emitter port and unsubscribes', () => {
    const handlers = new Set<(e: { data: unknown }) => void>();
    const link = linkFromEmitterPort<string, number>({
      postMessage: () => undefined,
      on: (_e, l) => handlers.add(l),
      off: (_e, l) => handlers.delete(l),
      start: () => undefined,
      close: () => undefined,
    });
    const got: string[] = [];
    const off = link.onMessage((m) => got.push(m));
    for (const h of handlers) h({ data: 'yo' });
    off();
    expect(got).toEqual(['yo']);
    expect(handlers.size).toBe(0);
  });
});
