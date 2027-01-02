import { describe, expect, it } from 'vitest';
import { createEngineClient } from './engine-client.js';
import { ALL_VOICES, IDLE_ENGINE } from './rules.js';
import type {
  EngineCommand,
  EngineDeck,
  EngineDeckState,
  EngineProgress,
  EngineState,
  EngineTune,
  HeldTune,
} from './types.js';

const DECK: EngineDeck = { id: 'd1', device: 'out-1', sync: true, muted: false };
const PLAYER: EngineDeck = {
  id: 'player',
  device: 'out-1',
  sync: false,
  muted: false,
  borrows: true,
};

const ONE: HeldTune = { sidHash: 'one', bytes: new Uint8Array([1]), subtunes: [2, 1] };
const TWO: HeldTune = { sidHash: 'two', bytes: new Uint8Array([2]), subtunes: [1] };

function linked() {
  const client = createEngineClient();
  const sent: EngineCommand[] = [];
  client.attach((command) => sent.push(command));
  return { client, sent };
}

function given(commands: readonly EngineCommand[]): string[] {
  return commands.flatMap((command) => (command.kind === 'give-tune' ? [command.sidHash] : []));
}

function deckState(id: string, bpm: number): EngineDeckState {
  return {
    id,
    device: null,
    borrows: false,
    output: 'none',
    clips: [
      {
        id: `clip-${id}`,
        tune: { sidHash: 'one', subtune: 1 },
        voices: ALL_VOICES,
        ratio: null,
        status: 'playing',
        playsAt: 'normal',
      },
    ],
    waiting: [],
    bpm,
    onBeat: true,
    can: { sync: true, lead: true, halve: false, double: false },
    failure: null,
    held: null,
  };
}

/** An equal tune that shares no object, as it would arrive over the link. */
function copy(entry: EngineTune): EngineTune {
  return { ...entry, tune: { ...entry.tune } };
}

function engine(...decks: EngineDeckState[]): EngineState {
  return { ...IDLE_ENGINE, bpm: 130, decks };
}

describe('createEngineClient', () => {
  it('says nothing to a new playback when nothing was declared', () => {
    expect(linked().sent).toEqual([]);
  });

  it('tells a restarted playback everything declared, in order, and reads stopped', () => {
    const { client, sent } = linked();
    client.readyTunes([ONE, TWO]);
    client.send({ kind: 'tempo', bpm: 100 });
    client.mix({ auto: false, hold: 'tempo' });
    client.borrow({ id: 'player', device: 'out-1' });
    client.arrange([DECK], [{ clip: 'c1', to: 'd1' }], ['c2']);
    client.send({ kind: 'pause', deck: 'd1' });
    client.receiveState({ ...engine(deckState('d1', 140)), bpm: 140 });
    client.receiveTunes([{ tune: { sidHash: 'one', subtune: 1 }, status: 'scanning' }], true);

    expect(sent).toContainEqual({
      kind: 'arrange',
      decks: [DECK, PLAYER],
      moves: [{ clip: 'c1', to: 'd1' }],
      gone: ['c2'],
    });

    let told = 0;
    client.subscribe(() => (told += 1));
    const again: EngineCommand[] = [];
    client.attach((command) => again.push(command));

    expect(told).toBe(1);
    expect(client.state).toEqual({ ...IDLE_ENGINE, bpm: 140 });
    expect(client.tunes).toEqual({});
    expect(again).toEqual([
      { kind: 'arrange', decks: [DECK, PLAYER], moves: [], gone: [] },
      { kind: 'mix', auto: false, hold: 'tempo' },
      { kind: 'tempo', bpm: 140 },
      { kind: 'give-tune', sidHash: 'one', bytes: ONE.bytes },
      { kind: 'give-tune', sidHash: 'two', bytes: TWO.bytes },
      {
        kind: 'ready-tunes',
        tunes: [
          { sidHash: 'one', subtune: 2 },
          { sidHash: 'one', subtune: 1 },
          { sidHash: 'two', subtune: 1 },
        ],
      },
    ]);
  });

  it('remembers what was declared with no playback linked, and loses the live commands', () => {
    const client = createEngineClient();
    client.arrange([DECK]);
    client.send({ kind: 'play', from: 'top' });
    client.send({ kind: 'tempo', bpm: 90 });

    const sent: EngineCommand[] = [];
    client.attach((command) => sent.push(command));

    expect(client.state.bpm).toBe(90);
    expect(sent).toEqual([
      { kind: 'arrange', decks: [DECK], moves: [], gone: [] },
      { kind: 'tempo', bpm: 90 },
    ]);
  });

  it('takes the borrowing deck away without losing the others', () => {
    const { client, sent } = linked();
    client.arrange([DECK]);
    client.borrow({ id: 'player', device: 'out-1' });
    client.borrow(null);

    expect(sent.at(-1)).toEqual({ kind: 'arrange', decks: [DECK], moves: [], gone: [] });
  });

  it('gives a file once, and again after a time out of the list', () => {
    const { client, sent } = linked();

    client.readyTunes([ONE]);
    client.readyTunes([TWO, ONE]);
    expect(given(sent)).toEqual(['one', 'two']);

    client.readyTunes([TWO]);
    client.readyTunes([ONE, TWO]);
    expect(given(sent)).toEqual(['one', 'two', 'one']);
  });

  it('keeps the identity of what did not change in the state', () => {
    const { client } = linked();
    client.receiveState(engine(deckState('d1', 130), deckState('d2', 130)));
    const before = client.state;
    let told = 0;
    client.subscribe(() => (told += 1));

    client.receiveState(engine(deckState('d1', 130), deckState('d2', 130)));
    expect(client.state).toBe(before);
    expect(told).toBe(0);

    client.receiveState(engine(deckState('d2', 65), deckState('d1', 130)));
    expect(told).toBe(1);
    expect(client.state.decks[1]).toBe(before.decks[0]);
    expect(client.state.decks[0]).not.toBe(before.decks[1]);
    expect(client.state.decks[0]?.clips).toBe(before.decks[1]?.clips);
    expect(client.state.decks[0]?.bpm).toBe(65);
    expect(client.state.bpmReach).toBe(before.bpmReach);
    expect(before.decks[1]?.bpm).toBe(130);
  });

  it('merges tunes by key, keeping the ones that did not change', () => {
    const { client } = linked();
    const first: EngineTune = { tune: { sidHash: 'one', subtune: 1 }, status: 'scanning' };
    const second: EngineTune = { tune: { sidHash: 'two', subtune: 1 }, status: 'scanning' };
    client.receiveTunes([first], true);
    const kept = client.tunes['one:1'];
    let told = 0;
    client.subscribe(() => (told += 1));

    client.receiveTunes([copy(first)], false);
    client.receiveTunes([copy(first)], true);
    expect(told).toBe(0);

    client.receiveTunes([second], false);
    expect(told).toBe(1);
    expect(client.tunes['one:1']).toBe(kept);
    expect(client.tunes['two:1']).toEqual(second);

    client.receiveTunes([copy(second)], true);
    expect(Object.keys(client.tunes)).toEqual(['two:1']);
  });

  it('passes progress to its listeners and leaves the state alone', () => {
    const { client } = linked();
    const heard: EngineProgress[] = [];
    let told = 0;
    client.subscribe(() => (told += 1));
    const unsubscribe = client.onProgress((progress) => heard.push(progress));
    const progress: EngineProgress = {
      clips: [{ deck: 'd1', clip: 'c1', position: 1.5, lap: 0, framesPerMs: 0.05 }],
    };

    client.receiveProgress(progress);
    unsubscribe();
    client.receiveProgress(progress);

    expect(heard).toEqual([progress]);
    expect(told).toBe(0);
    expect(client.state).toBe(IDLE_ENGINE);
  });
});
