import type { Link } from '../messages/link.js';

// Core's tsconfig has no DOM lib and no Node types, so the global is declared here, where it is
// used, and nowhere else.
declare const structuredClone: <T>(value: T) => T;

/**
 * Two linked ends. A message sent on one arrives on the other on a microtask, after a structured
 * clone, so a message that could not cross a real port throws in the sender.
 */
export function createLinkPair<A, B>(): readonly [Link<A, B>, Link<B, A>] {
  const closed = [false, false];
  const listeners: [Set<(message: never) => void>, Set<(message: never) => void>] = [
    new Set(),
    new Set(),
  ];

  const end = <In, Out>(self: 0 | 1): Link<In, Out> => {
    const other = self === 0 ? 1 : 0;
    return {
      send(message) {
        if (closed[self]) return;
        const copy = structuredClone(message);
        void Promise.resolve().then(() => {
          if (closed[other]) return;
          for (const listener of [...listeners[other]]) (listener as (m: Out) => void)(copy);
        });
      },
      onMessage(listener) {
        listeners[self].add(listener as (message: never) => void);
        return () => {
          listeners[self].delete(listener as (message: never) => void);
        };
      },
      close() {
        closed[self] = true;
        listeners[self].clear();
      },
    };
  };

  return [end<A, B>(0), end<B, A>(1)];
}
