import { describe, expect, it } from 'vitest';
import type { PlaybackInbound, PlaybackOutbound } from '../messages/messages.js';
import { createLinkPair } from '../testing/index.js';
import { connectEngineClient } from './connect-client.js';
import { createEngineClient } from './engine-client.js';
import { IDLE_ENGINE } from './rules.js';
import type { EngineProgress } from './types.js';

async function drain(): Promise<void> {
  for (let i = 0; i < 4; i++) await Promise.resolve();
}

function setup() {
  const [coreEnd, playback] = createLinkPair<PlaybackOutbound, PlaybackInbound>();
  const received: PlaybackInbound[] = [];
  playback.onMessage((message) => received.push(message));
  const client = createEngineClient();
  const disconnect = connectEngineClient(client, coreEnd);
  return { client, playback, received, disconnect };
}

describe('connectEngineClient', () => {
  it('sends what the client says as engine messages', async () => {
    const { client, received } = setup();
    client.send({ kind: 'stop', deck: null });
    await drain();
    expect(received).toEqual([{ kind: 'engine', command: { kind: 'stop', deck: null } }]);
  });

  it('says again what the client declared before it was linked', async () => {
    const [coreEnd, playback] = createLinkPair<PlaybackOutbound, PlaybackInbound>();
    const received: PlaybackInbound[] = [];
    playback.onMessage((message) => received.push(message));
    const client = createEngineClient();
    client.borrow({ id: 'player', device: 'dev-1' });
    connectEngineClient(client, coreEnd);
    await drain();
    expect(received).toMatchObject([
      { kind: 'engine', command: { kind: 'arrange', decks: [{ id: 'player', borrows: true }] } },
    ]);
  });

  it('hands the client the state, the tunes and the progress that arrive', async () => {
    const { client, playback } = setup();
    const progress: EngineProgress[] = [];
    client.onProgress((next) => progress.push(next));
    const tune = { sidHash: 'abc', subtune: 1 };
    playback.send({ kind: 'engine-state', state: { ...IDLE_ENGINE, bpm: 133 } });
    playback.send({ kind: 'engine-tunes', tunes: [{ tune, status: 'scanning' }], all: true });
    playback.send({ kind: 'engine-progress', progress: { clips: [] } });
    playback.send({ kind: 'activity', frames: 1 });
    await drain();
    expect(client.state.bpm).toBe(133);
    expect(client.tunes).toEqual({ 'abc:1': { tune, status: 'scanning' } });
    expect(progress).toEqual([{ clips: [] }]);
  });

  it('passes nothing either way once disconnected', async () => {
    const { client, playback, received, disconnect } = setup();
    disconnect();
    client.send({ kind: 'stop', deck: null });
    playback.send({ kind: 'engine-state', state: { ...IDLE_ENGINE, bpm: 133 } });
    await drain();
    expect(received).toEqual([]);
    expect(client.state.bpm).toBe(IDLE_ENGINE.bpm);
  });
});
