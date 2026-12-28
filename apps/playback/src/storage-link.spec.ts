import { describe, expect, it } from 'vitest';
import type { EmitterPortLike } from '@live-sid/core';
import { createStorageLink } from './storage-link.js';

function port(onClose: () => void): EmitterPortLike {
  return {
    postMessage: () => undefined,
    on: () => undefined,
    off: () => undefined,
    start: () => undefined,
    close: onClose,
  };
}

describe('createStorageLink', () => {
  it('has no link until storage connects', () => {
    expect(createStorageLink().current()).toBeNull();
  });

  it('keeps the latest port and closes the one it replaces', () => {
    const link = createStorageLink();
    const closed: string[] = [];
    const first = port(() => closed.push('first'));
    const second = port(() => closed.push('second'));
    link.replace(first);
    expect(link.current()).toBe(first);
    link.replace(second);
    expect(link.current()).toBe(second);
    expect(closed).toEqual(['first']);
  });
});
