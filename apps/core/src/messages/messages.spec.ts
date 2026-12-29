import { describe, expect, it } from 'vitest';
import { connectPeerOf } from './messages.js';

describe('connectPeerOf', () => {
  it('names the peer a connect message carries', () => {
    expect(connectPeerOf({ kind: 'connect', peer: 'ui' })).toBe('ui');
    expect(connectPeerOf({ kind: 'connect', peer: 'storage' })).toBe('storage');
    expect(connectPeerOf({ kind: 'connect', peer: 'playback' })).toBe('playback');
  });

  it('is null for anything that is not a connect naming a known peer', () => {
    expect(connectPeerOf({ kind: 'connect' })).toBeNull();
    expect(connectPeerOf({ kind: 'connect', peer: 'main' })).toBeNull();
    expect(connectPeerOf({ kind: 'shutdown', peer: 'ui' })).toBeNull();
    expect(connectPeerOf(null)).toBeNull();
  });
});
