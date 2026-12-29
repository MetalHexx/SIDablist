import type { NodeRef } from './types.js';

/** A string that is equal for two refs exactly when they name the same node. */
export function nodeKey(ref: NodeRef): string {
  return JSON.stringify([ref.grouping, ...ref.path]);
}

export function sameNode(a: NodeRef, b: NodeRef): boolean {
  return (
    a.grouping === b.grouping &&
    a.path.length === b.path.length &&
    a.path.every((part, i) => part === b.path[i])
  );
}
