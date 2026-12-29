import { describe, expect, it } from 'vitest';
import { nodeKey, sameNode } from './node-key.js';

describe('node identity', () => {
  it('names a node by grouping and path', () => {
    const a = { grouping: 'covers', path: ['Rob Hubbard', 'Delta'] } as const;
    expect(sameNode(a, { grouping: 'covers', path: ['Rob Hubbard', 'Delta'] })).toBe(true);
    expect(nodeKey(a)).toBe(nodeKey({ grouping: 'covers', path: ['Rob Hubbard', 'Delta'] }));
  });

  it('tells apart nodes that differ in grouping, depth or any part', () => {
    const root = { grouping: 'composers', path: [] } as const;
    const other = [
      { grouping: 'groups', path: [] },
      { grouping: 'composers', path: ['x'] },
      { grouping: 'composers', path: ['x', 'y'] },
    ] as const;
    for (const ref of other) {
      expect(sameNode(root, ref)).toBe(false);
      expect(nodeKey(root)).not.toBe(nodeKey(ref));
    }
    expect(nodeKey({ grouping: 'covers', path: ['a/b', 'c'] })).not.toBe(
      nodeKey({ grouping: 'covers', path: ['a', 'b/c'] }),
    );
  });
});
