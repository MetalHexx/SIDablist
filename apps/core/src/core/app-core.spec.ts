import { describe, expect, it } from 'vitest';
import { createLinkPair, createScriptedPlayback } from '../testing/index.js';
import { device, drain as drainAll, tuneSelection } from '../testing/session-harness.js';
import {
  ALL_VOICES,
  IDLE_ENGINE,
  TUNE_NOT_FOUND,
  type EngineDeckState,
  type EngineState,
} from '../engine/index.js';
import type {
  PlaybackInbound,
  PlaybackOutbound,
  StorageInbound,
  StorageOutbound,
} from '../messages/index.js';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, ZOOM_LEVELS } from '../model/index.js';
import { createAppCore } from './app-core.js';
import type { ViewAsk } from '../session/index.js';
import { STOPPED_PLAYER } from '../player/index.js';

interface Timer {
  readonly at: number;
  readonly fn: () => void;
}

function fakeTimers() {
  let now = 0;
  const pending = new Map<number, Timer>();
  let next = 1;
  return {
    timers: {
      setTimeout(fn: () => void, ms: number): unknown {
        const handle = next++;
        pending.set(handle, { at: now + ms, fn });
        return handle;
      },
      clearTimeout(handle: unknown): void {
        pending.delete(handle as number);
      },
    },
    advance(ms: number): void {
      now += ms;
      for (const [handle, timer] of [...pending]) {
        if (timer.at <= now && pending.delete(handle)) timer.fn();
      }
    },
    get count(): number {
      return pending.size;
    },
  };
}

async function drain(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

function setup() {
  const clock = fakeTimers();
  let ids = 0;
  const warnings: string[] = [];
  const errors: string[] = [];
  const core = createAppCore({
    newId: () => `d${++ids}`,
    timers: clock.timers,
    log: { warn: (m) => warnings.push(m), error: (m) => errors.push(m) },
  });
  /** The set made on load takes ids of its own; a device's are counted from after it. */
  const restartIds = (): void => {
    ids = 0;
  };
  return { core, clock, warnings, errors, restartIds };
}

function storageEnd() {
  const [coreEnd, end] = createLinkPair<StorageOutbound, StorageInbound>();
  const received: StorageInbound[] = [];
  end.onMessage((m) => received.push(m));
  return { coreEnd, end, received, saves: () => received.filter((m) => m.kind === 'save') };
}

function playbackEnd() {
  const [coreEnd, end] = createLinkPair<PlaybackOutbound, PlaybackInbound>();
  const received: PlaybackInbound[] = [];
  end.onMessage((m) => received.push(m));
  return { coreEnd, end, received };
}

type Storage = ReturnType<typeof storageEnd>;

async function loaded(snapshot: unknown = {}) {
  const ctx = setup();
  const storage = storageEnd();
  const attached = ctx.core.attachStorage(storage.coreEnd);
  await drain();
  const load = storage.received[0];
  if (load?.kind !== 'load') throw new Error('no load sent');
  storage.end.send({ kind: 'loaded', id: load.id, snapshot });
  await attached;
  ctx.restartIds();
  storage.received.length = 0;
  return { ...ctx, storage };
}

function answerSaves(storage: Storage): void {
  for (const save of storage.saves()) storage.end.send({ kind: 'saved', id: save.id });
}

describe('storage', () => {
  it('loads on the first attach, normalizing what storage answers', async () => {
    const { core } = await loaded({
      settings: { theme: 'amber', zoom: 118 },
      layout: { view: 'dj' },
    });
    const s = core.getSnapshot();
    expect(s.loaded).toBe(true);
    expect(s.settings).toEqual({ ...DEFAULT_SETTINGS, theme: 'amber', zoom: 125 });
    expect(s.layout.view).toBe('dj');
  });

  it('falls back to defaults, with a warning, when storage fails', async () => {
    const { core, warnings } = setup();
    const storage = storageEnd();
    const attached = core.attachStorage(storage.coreEnd);
    await drain();
    const load = storage.received[0];
    if (load?.kind !== 'load') throw new Error('no load sent');
    storage.end.send({ kind: 'failed', id: load.id, reason: 'disk' });
    await attached;
    expect(core.getSnapshot().loaded).toBe(true);
    expect(core.getSnapshot().layout).toEqual(DEFAULT_LAYOUT);
    expect(warnings).toHaveLength(1);
  });

  it('falls back to defaults after 2 s of silence', async () => {
    const { core, clock, warnings } = setup();
    const attached = core.attachStorage(storageEnd().coreEnd);
    clock.advance(1999);
    expect(core.getSnapshot().loaded).toBe(false);
    clock.advance(1);
    await attached;
    expect(core.getSnapshot().loaded).toBe(true);
    expect(warnings).toHaveLength(1);
  });

  it('only replaces the link on a later attach, keeping the model', async () => {
    const { core, storage } = await loaded();
    core.setTheme('amber');
    const second = storageEnd();
    await core.attachStorage(second.coreEnd);
    await drain();
    expect(second.received).toEqual([]);
    expect(core.getSnapshot().settings.theme).toBe('amber');
    core.setTheme('blue');
    await drain();
    expect(second.saves()).toHaveLength(1);
    expect(storage.saves()).toHaveLength(1);
  });

  it('saves settings and devices at once, each patch carrying only what changed', async () => {
    const { core, storage } = await loaded();
    core.setTheme('amber');
    core.switchOutput('Out A', true);
    await drain();
    const patches = storage.saves().map((s) => (s.kind === 'save' ? Object.keys(s.patch) : []));
    expect(patches).toEqual([['settings'], ['devices']]);
  });

  it('saves the layout after the delay of quiet, once, and at once on a final resize', async () => {
    const { core, clock, storage } = await loaded();
    core.setView('dj');
    clock.advance(200);
    core.togglePanel('browser');
    clock.advance(200);
    await drain();
    expect(storage.saves()).toHaveLength(0);
    clock.advance(50);
    await drain();
    const [save] = storage.saves();
    expect(storage.saves()).toHaveLength(1);
    expect(save?.kind === 'save' && Object.keys(save.patch)).toEqual(['layout']);
    expect(save?.kind === 'save' && save.patch.layout?.view).toBe('dj');

    core.resizePanel('browser', 300);
    core.resizePanel('browser', 320, true);
    await drain();
    expect(storage.saves()).toHaveLength(2);
    clock.advance(1000);
    await drain();
    expect(storage.saves()).toHaveLength(2);
  });

  it('flush sends a pending layout save at once and resolves only after storage answers', async () => {
    const { core, storage } = await loaded();
    core.setView('arrangement');
    let done = false;
    const flushed = core.flush().then(() => (done = true));
    await drain();
    expect(storage.saves()).toHaveLength(1);
    expect(done).toBe(false);
    answerSaves(storage);
    await flushed;
    expect(done).toBe(true);
  });

  it('flush gives up after 1 s, and resolves at once with nothing outstanding', async () => {
    const { core, clock } = await loaded();
    await core.flush();
    core.setTheme('amber');
    let done = false;
    void core.flush().then(() => (done = true));
    clock.advance(999);
    await drain();
    expect(done).toBe(false);
    clock.advance(1);
    await drain();
    expect(done).toBe(true);
  });

  it('does not wait on saves that went out on a replaced link', async () => {
    const { core } = await loaded();
    core.setTheme('amber');
    const flushed = core.flush();
    await core.attachStorage(storageEnd().coreEnd);
    await flushed;
  });

  it('does not save before the load has finished', async () => {
    const { core } = setup();
    const storage = storageEnd();
    void core.attachStorage(storage.coreEnd);
    core.setTheme('amber');
    await drain();
    expect(storage.saves()).toHaveLength(0);
  });
});

describe('playback', () => {
  it('hands playback the switched-on devices on attach and on every change', async () => {
    const { core } = await loaded();
    core.switchOutput('Out A', true);
    core.switchOutput('Out B', true);
    core.switchOutput('Out B', false);
    const playback = playbackEnd();
    core.attachPlayback(playback.coreEnd);
    await drain();
    const sent = () => playback.received.filter((m) => m.kind === 'devices');
    const first = sent().at(-1);
    expect(first?.kind === 'devices' && first.devices.map((d) => d.output)).toEqual(['Out A']);

    core.updateDevice('d1', { name: 'Renamed' });
    core.switchOutput('Out B', true);
    await drain();
    expect(sent()).toHaveLength(3);
    const last = sent().at(-1);
    expect(last?.kind === 'devices' && last.devices.map((d) => d.name)).toEqual([
      'Renamed',
      'Out B',
    ]);
    expect(core.getSnapshot().playbackConnected).toBe(true);
  });

  it('sends no devices until storage has answered, so a running playback keeps its own', async () => {
    const { core } = setup();
    const playback = playbackEnd();
    const storage = storageEnd();
    core.attachPlayback(playback.coreEnd);
    const attached = core.attachStorage(storage.coreEnd);
    await drain();
    expect(playback.received).toEqual([]);

    const load = storage.received[0];
    if (load?.kind !== 'load') throw new Error('no load sent');
    storage.end.send({ kind: 'loaded', id: load.id, snapshot: {} });
    await attached;
    await drain();
    expect(playback.received.filter((m) => m.kind === 'devices')).toEqual([
      { kind: 'devices', devices: [] },
    ]);
  });

  it('takes outputs, device types and test state from playback', async () => {
    const { core } = await loaded();
    core.switchOutput('Out A', true);
    const playback = playbackEnd();
    core.attachPlayback(playback.coreEnd);
    playback.end.send({ kind: 'device-types', types: [{ id: 't', label: 'T' }] });
    playback.end.send({
      kind: 'outputs',
      outputs: ['Out B', 'Out A'],
      states: [{ device: 'd1', state: 'available' }],
    });
    playback.end.send({ kind: 'test-state', device: 'd1', step: 2 });
    await drain();
    const s = core.getSnapshot();
    expect(s.deviceTypes).toEqual([{ id: 't', label: 'T' }]);
    expect(s.entries.map((e) => [e.output, e.present])).toEqual([
      ['Out B', true],
      ['Out A', true],
    ]);
    expect(s.states).toEqual({ d1: 'available' });
    expect(s.test).toEqual({ device: 'd1', step: 2 });
  });

  it('starts a test only on an available device', async () => {
    const { core } = await loaded();
    core.switchOutput('Out A', true);
    core.switchOutput('Out B', true);
    core.switchOutput('Out C', true);
    const playback = playbackEnd();
    core.attachPlayback(playback.coreEnd);
    playback.end.send({
      kind: 'outputs',
      outputs: ['Out A', 'Out B'],
      states: [
        { device: 'd1', state: 'available' },
        { device: 'd2', state: 'in-use' },
        { device: 'd3', state: 'missing' },
      ],
    });
    await drain();
    playback.received.length = 0;
    core.startTest('d2');
    core.startTest('d3');
    core.startTest('unknown');
    core.startTest('d1');
    await drain();
    expect(playback.received).toEqual([{ kind: 'test', device: 'd1', on: true }]);
  });

  it('stops the test, and clears the selection, when the device is switched off', async () => {
    const { core } = await loaded();
    core.switchOutput('Out A', true);
    const playback = playbackEnd();
    core.attachPlayback(playback.coreEnd);
    playback.end.send({ kind: 'test-state', device: 'd1', step: 0 });
    await drain();
    core.selectDevice('d1');
    playback.received.length = 0;
    core.switchOutput('Out A', false);
    await drain();
    expect(core.getSnapshot().selectedDevice).toBeNull();
    expect(playback.received).toContainEqual({ kind: 'test', device: 'd1', on: false });
  });

  it('holds the late-frame warning until acknowledged', async () => {
    const { core } = await loaded();
    const playback = playbackEnd();
    core.attachPlayback(playback.coreEnd);
    playback.end.send({ kind: 'late-frame', latenessMs: 9 });
    await drain();
    expect(core.getSnapshot().lateWarning).toBe(true);
    core.acknowledgeLateFrame();
    expect(core.getSnapshot().lateWarning).toBe(false);
  });

  it('streams activity and timing without touching the snapshot', async () => {
    const { core } = await loaded();
    const playback = playbackEnd();
    core.attachPlayback(playback.coreEnd);
    const before = core.getSnapshot();
    let notified = 0;
    core.subscribe(() => notified++);
    const frames: number[] = [];
    const timings: number[] = [];
    core.onActivity((f) => frames.push(f));
    core.onTiming((t) => timings.push(t.lateFrames));
    playback.end.send({ kind: 'activity', frames: 4 });
    playback.end.send({
      kind: 'timing',
      timing: {
        jitterMs: 0,
        worstGapMs: 0,
        lateFrames: 3,
        driftMs: 0,
        released: 0,
        launches: 0,
        worstLaunchMs: 0,
        worstLaunchFrames: 0,
        cores: 0,
      },
    });
    await drain();
    expect(frames).toEqual([4]);
    expect(timings).toEqual([3]);
    expect(notified).toBe(0);
    expect(core.getSnapshot()).toBe(before);
  });

  it('injects a late frame only in Developer mode', async () => {
    const { core } = await loaded();
    const playback = playbackEnd();
    core.attachPlayback(playback.coreEnd);
    await drain();
    playback.received.length = 0;
    core.injectLateFrame();
    core.setDeveloperMode(true);
    core.injectLateFrame();
    await drain();
    expect(playback.received).toEqual([{ kind: 'inject-late-frame' }]);
    expect(core.getSnapshot().layout.developer).toBe(true);
  });
});

describe('the player', () => {
  const selection = {
    sidHash: 'abc',
    subtune: 2,
    startSubtune: 3,
    title: 'Delta',
    fileTitle: 'Delta',
    fileName: 'Delta.sid',
    subtunes: 3,
    sids: 1,
    fm: false,
    readable: true,
  };

  async function withDevice(chips: readonly ('6581' | '8580')[] = ['6581']) {
    const ctx = await loaded();
    ctx.core.switchOutput('Out A', true);
    ctx.core.updateDevice('d1', { chips });
    const playback = playbackEnd();
    ctx.core.attachPlayback(playback.coreEnd);
    playback.end.send({
      kind: 'outputs',
      outputs: ['Out A'],
      states: [{ device: 'd1', state: 'available' }],
    });
    await drain();
    playback.received.length = 0;
    return { ...ctx, playback };
  }

  /** The engine's state with these decks, as playback would report it. */
  async function report(
    playback: ReturnType<typeof playbackEnd>,
    ...decks: EngineDeckState[]
  ): Promise<void> {
    const state: EngineState = { ...IDLE_ENGINE, decks };
    playback.end.send({ kind: 'engine-state', state });
    await drain();
  }

  function aDeckState(overrides: Partial<EngineDeckState> = {}): EngineDeckState {
    return {
      id: 'player',
      device: 'd1',
      borrows: true,
      output: 'ready',
      clips: [],
      waiting: [],
      bpm: null,
      onBeat: true,
      can: { sync: true, lead: false, halve: false, double: false },
      failure: null,
      held: null,
      ...overrides,
    };
  }

  const clip = {
    id: 'player',
    tune: { sidHash: 'abc', subtune: 2 },
    voices: ALL_VOICES,
    ratio: null,
  };
  const waiting = aDeckState({ waiting: [{ ...clip, until: 'ready' }] });
  const playing = aDeckState({ clips: [{ ...clip, status: 'playing', playsAt: 'normal' }] });
  const engineCommands = (received: readonly PlaybackInbound[]) =>
    received.flatMap((message) => (message.kind === 'engine' ? [message.command] : []));

  it('borrows the first free device and launches the selection there at once, and stops', async () => {
    const { core, playback } = await withDevice();
    core.select(selection);
    core.play();
    core.stopPlayer();
    await drain();
    expect(engineCommands(playback.received)).toEqual([
      {
        kind: 'arrange',
        decks: [
          // The set's own, made on load before there was a device.
          expect.objectContaining({ device: null }),
          { id: 'player', device: 'd1', sync: false, muted: false, borrows: true },
        ],
        moves: [],
        gone: [],
      },
      { kind: 'launch', wait: 0, starts: [{ deck: 'player', clip }] },
      { kind: 'stop', deck: 'player' },
    ]);
  });

  it('plays the start subtune of a file selected whole', async () => {
    const { core, playback } = await withDevice();
    core.select({ ...selection, subtune: null });
    core.play();
    await drain();
    expect(engineCommands(playback.received).at(-1)).toMatchObject({
      kind: 'launch',
      starts: [{ clip: { tune: { sidHash: 'abc', subtune: 3 } } }],
    });
  });

  it('refuses with nothing selected, with no available device, and for a tune the device cannot play', async () => {
    const { core, playback } = await withDevice();
    core.play();
    core.select({ ...selection, sids: 2 });
    core.play();
    core.select({ ...selection, fm: true });
    core.play();
    core.select({ ...selection, readable: false });
    core.play();
    await drain();
    expect(playback.received).toEqual([]);

    const none = await loaded();
    const idle = playbackEnd();
    none.core.attachPlayback(idle.coreEnd);
    await drain();
    idle.received.length = 0;
    none.core.select(selection);
    none.core.play();
    await drain();
    expect(engineCommands(idle.received)).toEqual([]);
  });

  it('neither plays nor tests on a device a deck is using', async () => {
    const { core, playback } = await withDevice();
    await report(playback, { ...playing, id: 'deck-1', borrows: false });
    expect(core.getSnapshot().busyDevices).toEqual(['d1']);
    core.select(selection);
    core.play();
    core.startTest('d1');
    await drain();
    expect(playback.received).toEqual([]);

    await report(playback, aDeckState({ id: 'deck-1', borrows: false }));
    expect(core.getSnapshot().busyDevices).toEqual([]);
    core.startTest('d1');
    await drain();
    expect(playback.received).toEqual([{ kind: 'test', device: 'd1', on: true }]);
  });

  it('takes the player through starting, playing, stopped and failed, and forgets it on stop', async () => {
    const { core, playback } = await withDevice();
    const tune = { sidHash: 'abc', subtune: 2, device: 'd1', reason: null };
    expect(core.getSnapshot().player).toEqual(STOPPED_PLAYER);
    core.select(selection);
    core.play();
    await report(playback, waiting);
    expect(core.getSnapshot().player).toEqual({ status: 'starting', ...tune });
    await report(playback, playing);
    expect(core.getSnapshot().player).toEqual({ status: 'playing', ...tune });
    await report(playback, aDeckState());
    expect(core.getSnapshot().player).toEqual({ status: 'stopped', ...tune });
    await report(playback, aDeckState({ failure: { clip: 'player', reason: TUNE_NOT_FOUND } }));
    expect(core.getSnapshot().player).toEqual({
      status: 'failed',
      ...tune,
      reason: TUNE_NOT_FOUND,
    });

    core.stopPlayer();
    expect(core.getSnapshot().player).toEqual(STOPPED_PLAYER);
  });

  it('shows a second tune that failed as the first did, though the engine says the same', async () => {
    const { core, playback } = await withDevice();
    const failed = aDeckState({ failure: { clip: 'player', reason: TUNE_NOT_FOUND } });
    core.select(selection);
    core.play();
    await report(playback, failed);
    core.select({ ...selection, sidHash: 'def' });
    core.play();
    await report(playback, failed);
    expect(core.getSnapshot().player).toMatchObject({ status: 'failed', sidHash: 'def' });
  });

  it('goes back to stopped when playback is linked again', async () => {
    const { core, playback } = await withDevice();
    core.select(selection);
    core.play();
    await report(playback, playing);
    core.attachPlayback(playbackEnd().coreEnd);
    expect(core.getSnapshot().player).toMatchObject({ status: 'stopped', sidHash: 'abc' });
  });

  it('leaves the snapshot alone for a state that moves neither the player nor a busy device', async () => {
    const { core, playback } = await withDevice();
    core.select(selection);
    core.play();
    await report(playback, playing);
    const before = core.getSnapshot();
    let notified = 0;
    core.subscribe(() => notified++);
    playback.end.send({
      kind: 'engine-state',
      state: { ...IDLE_ENGINE, bpm: 141, decks: [{ ...playing, bpm: 141, onBeat: false }] },
    });
    await drain();
    expect(notified).toBe(0);
    expect(core.getSnapshot()).toBe(before);
  });

  it('hands on the position once each whole second, past the snapshot', async () => {
    const { core, playback } = await withDevice();
    core.select(selection);
    core.play();
    await report(playback, playing);
    const before = core.getSnapshot();
    const positions: number[] = [];
    const off = core.onPlayerPosition((ms) => positions.push(ms));
    const progress = async (position: number) => {
      playback.end.send({
        kind: 'engine-progress',
        progress: {
          clips: [
            { deck: 'deck-1', clip: 'x', position: 900, lap: 0, framesPerMs: 0.05 },
            { deck: 'player', clip: 'player', position, lap: 0, framesPerMs: 0.05 },
          ],
        },
      });
      await drain();
    };
    for (const position of [5, 30, 60, 90, 110]) await progress(position);
    expect(positions).toEqual([100, 1200, 2200]);
    expect(core.getSnapshot()).toBe(before);

    off();
    await progress(200);
    expect(positions).toHaveLength(3);
  });

  it('asks playback to start its timing figures again', async () => {
    const { core, playback } = await withDevice();
    core.resetTiming();
    await drain();
    expect(playback.received).toEqual([{ kind: 'reset-timing' }]);
  });
});

describe('actions', () => {
  it('maps view and panel actions onto the layout', async () => {
    const { core } = await loaded();
    core.dispatch('view.next');
    expect(core.getSnapshot().layout.view).toBe('arrangement');
    core.dispatch('view.previous');
    core.dispatch('view.previous');
    expect(core.getSnapshot().layout.view).toBe('dj');
    core.dispatch('panel.browser.toggle');
    expect(core.getSnapshot().layout.browser.dj).toBe(true);
    core.dispatch('panel.strip.toggle');
    expect(core.getSnapshot().layout.strip.dj).toBe(true);
  });

  it('toggles and closes settings, remembering the page', async () => {
    const { core } = await loaded();
    core.openSettings('look');
    core.dispatch('settings.toggle');
    expect(core.getSnapshot().settingsOpen).toBe(false);
    core.dispatch('settings.toggle');
    expect(core.getSnapshot()).toMatchObject({ settingsOpen: true, settingsPage: 'look' });
    core.dispatch('settings.close');
    expect(core.getSnapshot().settingsOpen).toBe(false);
  });

  it('steps zoom through the levels, stopping at the ends, and resets to 100', async () => {
    const { core } = await loaded();
    core.dispatch('zoom.in');
    expect(core.getSnapshot().settings.zoom).toBe(110);
    core.dispatch('zoom.reset');
    expect(core.getSnapshot().settings.zoom).toBe(100);
    for (let i = 0; i < ZOOM_LEVELS.length + 2; i++) core.dispatch('zoom.out');
    expect(core.getSnapshot().settings.zoom).toBe(80);
    for (let i = 0; i < ZOOM_LEVELS.length + 2; i++) core.dispatch('zoom.in');
    expect(core.getSnapshot().settings.zoom).toBe(200);
  });

  it('replaces the snapshot on a change and tells listeners synchronously', async () => {
    const { core } = await loaded();
    const before = core.getSnapshot();
    const seen: string[] = [];
    core.subscribe(() => seen.push(core.getSnapshot().settings.theme));
    core.setTheme('amber');
    expect(seen).toEqual(['amber']);
    expect(core.getSnapshot()).not.toBe(before);
    expect(before.settings.theme).toBe('dark');
    core.setTheme('amber');
    expect(seen).toHaveLength(1);
  });
});

const SOURCE = {
  id: 's1',
  kind: 'folder',
  name: 'HVSC',
  path: '/hvsc',
  status: 'watching',
  read: 3,
  total: 3,
  tunes: 3,
} as const;

const ROOT = { grouping: 'composers', path: [] } as const;
const QUERY = {
  node: ROOT,
  search: null,
  sort: { column: 'title', direction: 'ascending' },
  offset: 0,
  limit: 50,
} as const;

async function lastRequest(storage: Storage) {
  await drain();
  const message = storage.received.at(-1);
  if (message === undefined || !('id' in message)) throw new Error('no request sent');
  return message;
}

describe('collection queries', () => {
  it('resolves each query from the reply carrying its id', async () => {
    const { core, storage } = await loaded();
    const nodes = [{ ref: ROOT, label: 'Composers', count: 2, hasChildren: true, offline: false }];
    const tree = core.tree(null, 'delta');
    const asked = await lastRequest(storage);
    expect(asked).toMatchObject({ kind: 'tree', node: null, search: 'delta' });
    storage.end.send({ kind: 'tree-result', id: asked.id, nodes });
    await expect(tree).resolves.toEqual(nodes);

    const page = { total: 0, rows: [], partial: false };
    const rows = core.rows(QUERY);
    const request = await lastRequest(storage);
    expect(request).toMatchObject({ kind: 'rows', query: QUERY });
    storage.end.send({ kind: 'rows-result', id: request.id, page });
    await expect(rows).resolves.toEqual(page);

    const subtunes = core.subtunes('abc');
    storage.end.send({
      kind: 'subtunes-result',
      id: (await lastRequest(storage)).id,
      subtunes: [],
    });
    await expect(subtunes).resolves.toEqual([]);

    const added = core.addFolder('/hvsc');
    const add = await lastRequest(storage);
    expect(add).toMatchObject({ kind: 'add-folder', path: '/hvsc' });
    storage.end.send({ kind: 'source-added', id: add.id, source: SOURCE });
    await expect(added).resolves.toBeUndefined();

    const removed = core.removeSource('s1');
    storage.end.send({ kind: 'source-removed', id: (await lastRequest(storage)).id });
    await expect(removed).resolves.toBeUndefined();
  });

  it('keeps concurrent queries apart by id', async () => {
    const { core, storage } = await loaded();
    const first = core.rows(QUERY);
    const second = core.rows({ ...QUERY, offset: 50 });
    await drain();
    const [a, b] = storage.received;
    if (a?.kind !== 'rows' || b?.kind !== 'rows') throw new Error('expected two rows requests');
    storage.end.send({
      kind: 'rows-result',
      id: b.id,
      page: { total: 2, rows: [], partial: false },
    });
    storage.end.send({
      kind: 'rows-result',
      id: a.id,
      page: { total: 1, rows: [], partial: false },
    });
    expect((await first).total).toBe(1);
    expect((await second).total).toBe(2);
  });

  it('rejects with storage reason on a failed reply', async () => {
    const { core, storage, errors } = await loaded();
    const added = core.addFolder('/nope');
    storage.end.send({
      kind: 'failed',
      id: (await lastRequest(storage)).id,
      reason: 'not a folder',
    });
    await expect(added).rejects.toThrow('not a folder');
    expect(errors).toEqual([]);
  });

  it('rejects on a reply of the wrong kind', async () => {
    const { core, storage } = await loaded();
    const rows = core.rows(QUERY);
    storage.end.send({ kind: 'tree-result', id: (await lastRequest(storage)).id, nodes: [] });
    await expect(rows).rejects.toThrow('unexpected');
  });

  it('rejects after 5 s without an answer', async () => {
    const { core, clock } = await loaded();
    const rows = core.rows(QUERY);
    const settled = expect(rows).rejects.toThrow('did not answer');
    clock.advance(4999);
    await drain();
    clock.advance(1);
    await settled;
    expect(clock.count).toBe(0);
  });

  it('rejects at once with no storage link', async () => {
    const { core } = setup();
    await expect(core.tree(null, null)).rejects.toThrow('not connected');
    await expect(core.addFolder('/x')).rejects.toThrow('not connected');
  });

  it('rejects every pending query when storage re-attaches', async () => {
    const { core, storage } = await loaded();
    const rows = core.rows(QUERY);
    const tree = core.tree(null, null);
    await drain();
    const settled = Promise.all([
      expect(rows).rejects.toThrow('re-attached'),
      expect(tree).rejects.toThrow('re-attached'),
    ]);
    const next = storageEnd();
    void core.attachStorage(next.coreEnd);
    await settled;
    // A late reply on the old link finds nothing waiting.
    storage.end.send({ kind: 'rows-result', id: 1, page: { total: 0, rows: [], partial: false } });
    await drain();
  });
});

describe('collection broadcasts', () => {
  it('puts sources and the revision in the snapshot, replacing rather than mutating', async () => {
    const { core, storage } = await loaded();
    const before = core.getSnapshot();
    expect(before).toMatchObject({ sources: [], collectionRevision: 0, selection: null });
    storage.end.send({ kind: 'sources', sources: [SOURCE] });
    storage.end.send({ kind: 'collection-changed', revision: 4 });
    await drain();
    expect(core.getSnapshot()).toMatchObject({ sources: [SOURCE], collectionRevision: 4 });
    expect(before.sources).toEqual([]);
  });

  it('still ignores malformed broadcasts and replies without a numeric id', async () => {
    const { core, storage } = await loaded();
    const before = core.getSnapshot();
    storage.end.send({ kind: 'saved' } as unknown as StorageOutbound);
    storage.end.send({ kind: 'collection-changed', revision: 'x' } as unknown as StorageOutbound);
    storage.end.send({ kind: 'sources', sources: null } as unknown as StorageOutbound);
    await drain();
    expect(core.getSnapshot()).toBe(before);
  });
});

describe('search focus', () => {
  async function withSource() {
    const ctx = await loaded();
    ctx.storage.end.send({ kind: 'sources', sources: [SOURCE] });
    await drain();
    return ctx;
  }

  it('opens a folded Browser of the current view and asks for the box', async () => {
    const { core } = await withSource();
    core.dispatch('view.next');
    core.togglePanel('browser');
    const { browser } = core.getSnapshot().layout;
    core.dispatch('search.focus');
    expect(core.getSnapshot().layout.browser).toEqual({ ...browser, arrangement: true });
    expect(core.getSnapshot().searchFocus).toBe(1);
  });

  it('leaves an open Browser as it is, and asks again each time', async () => {
    const { core } = await withSource();
    if (!core.getSnapshot().layout.browser.session) core.togglePanel('browser');
    const { layout } = core.getSnapshot();
    core.dispatch('search.focus');
    core.dispatch('search.focus');
    expect(core.getSnapshot().layout).toBe(layout);
    expect(core.getSnapshot().searchFocus).toBe(2);
  });

  it('does nothing without a source', async () => {
    const { core } = await loaded();
    const before = core.getSnapshot();
    core.dispatch('search.focus');
    expect(core.getSnapshot()).toBe(before);
  });
});

describe('library settings and selection', () => {
  it('saves a grouping or column change at once and never switches title off', async () => {
    const { core, storage } = await loaded();
    core.setGrouping('bpm', false);
    core.setColumn('folder', true);
    core.setColumn('title', false);
    core.setGrouping('bpm', false);
    const { library } = core.getSnapshot().settings;
    expect(library.groupings.bpm).toBe(false);
    expect(library.columns.folder).toBe(true);
    expect(library.columns.title).toBe(true);
    await drain();
    expect(storage.saves()).toHaveLength(2);
    const last = storage.saves().at(-1);
    expect(last?.kind === 'save' && last.patch.settings?.library).toEqual(library);
  });

  it('holds the selection in the snapshot without saving it', async () => {
    const { core, storage } = await loaded();
    const selection = {
      sidHash: 'abc',
      subtune: null,
      startSubtune: 1,
      title: 'Delta',
      fileTitle: 'Delta',
      fileName: 'Delta.sid',
      subtunes: 1,
      sids: 1,
      fm: false,
      readable: true,
    };
    core.select(selection);
    expect(core.getSnapshot().selection).toBe(selection);
    core.select(null);
    expect(core.getSnapshot().selection).toBeNull();
    await drain();
    expect(storage.saves()).toHaveLength(0);
  });
});

describe('the session', () => {
  const TUNE = tuneSelection('abc');
  const BYTES = new Uint8Array([1, 2, 3]);

  /** A storage end that answers saves, and every tune's file. */
  function answeringStorage(storage: Storage): void {
    storage.end.onMessage((message) => {
      if (message.kind === 'save') storage.end.send({ kind: 'saved', id: message.id });
      if (message.kind === 'tune-bytes') {
        storage.end.send({ kind: 'tune-bytes-result', id: message.id, bytes: BYTES });
      }
    });
  }

  function scripted() {
    const [coreEnd, end] = createLinkPair<PlaybackOutbound, PlaybackInbound>();
    return { coreEnd, playback: createScriptedPlayback(end) };
  }

  /** Loaded with one switched-on device, and playback linked: the set has a deck on it. */
  async function running() {
    const ctx = await loaded({ devices: [device('a')] });
    answeringStorage(ctx.storage);
    const { coreEnd, playback } = scripted();
    ctx.core.attachPlayback(coreEnd);
    await drainAll();
    const asks: ViewAsk[] = [];
    ctx.core.onAsk((ask) => asks.push(ask));
    const clips = () =>
      ctx.core.session
        .getSnapshot()
        .set.arranged.decks.flatMap((deck) =>
          deck.tracks.flatMap((track) => Object.values(track.clips)),
        );
    return { ...ctx, playback, asks, clips };
  }

  async function playingOne() {
    const ctx = await running();
    ctx.core.select(TUNE);
    ctx.core.dispatch('library.place');
    await drainAll();
    ctx.core.dispatch('launch.selected');
    await drainAll();
    return ctx;
  }

  it('places a tune from storage, launches it and stops it', async () => {
    const { core, playback, clips, storage } = await playingOne();
    expect(storage.received).toContainEqual(
      expect.objectContaining({ kind: 'tune-bytes', sidHash: 'abc' }),
    );
    const [clip] = clips();
    expect(core.session.getSnapshot().set.tunes['abc']?.bytes).toEqual(BYTES);
    expect(playback.playing()).toEqual([expect.objectContaining({ clip: clip?.id })]);

    core.dispatch('transport.toggle');
    await drainAll();
    expect(playback.playing()).toEqual([]);
  });

  it('says a tune no place holds was not found', async () => {
    const { core, storage } = await loaded();
    storage.end.onMessage((message) => {
      if (message.kind === 'tune-bytes') {
        storage.end.send({ kind: 'tune-bytes-result', id: message.id, bytes: null });
      }
    });
    core.select(TUNE);
    core.dispatch('library.place');
    await drainAll();
    expect(core.session.getSnapshot().lost).toEqual({ abc: TUNE_NOT_FOUND });
  });

  it('declares everything again to a playback linked again, and shows it stopped', async () => {
    const { core } = await playingOne();
    const next = scripted();
    core.attachPlayback(next.coreEnd);
    await drainAll();
    const commands = next.playback.received.flatMap((m) =>
      m.kind === 'engine' ? [m.command.kind] : [],
    );
    expect(next.playback.received[0]?.kind).toBe('devices');
    expect(commands).toEqual(['arrange', 'mix', 'tempo', 'give-tune', 'ready-tunes']);
    expect(core.session.getSnapshot().engine.decks.flatMap((deck) => deck.clips)).toEqual([]);
    expect(next.playback.playing()).toEqual([]);
  });

  it('tells a playing engine what Sync now holds, and saves it', async () => {
    const { core, playback, storage } = await playingOne();
    storage.received.length = 0;
    core.setSync('tempo');
    core.setSync('tempo');
    await drainAll();
    expect(playback.received.at(-1)).toEqual({
      kind: 'engine',
      command: { kind: 'mix', auto: true, hold: 'tempo' },
    });
    expect(playback.playing()).toHaveLength(1);
    expect(storage.saves()).toHaveLength(1);
    expect(core.getSnapshot().settings.playback.sync).toBe('tempo');
  });

  it('keeps a change of the session from the app core subscribers', async () => {
    const { core } = await running();
    let told = 0;
    let heard = 0;
    core.subscribe(() => told++);
    core.session.subscribe(() => heard++);
    core.dispatch('wait.off');
    core.session.place(TUNE);
    await drainAll();
    expect(heard).toBeGreaterThan(0);
    expect(told).toBe(0);
  });

  it('places nothing with another view showing, or with no tune selected', async () => {
    const { core, clips } = await running();
    core.dispatch('library.place');
    core.select(TUNE);
    core.setView('dj');
    core.dispatch('library.place');
    expect(clips()).toEqual([]);
  });

  it('shows what a go action names, and asks the page for the focus', async () => {
    const { core, asks } = await running();
    core.setView('dj');
    core.dispatch('go.session');
    expect(core.getSnapshot().layout.view).toBe('session');

    core.togglePanel('browser');
    core.dispatch('go.library');
    expect(core.getSnapshot().layout.browser.session).toBe(true);
    core.dispatch('go.library');
    expect(core.getSnapshot().layout.browser.session).toBe(true);

    core.dispatch('go.top-bar');
    core.dispatch('library.open');
    core.dispatch('library.close');
    expect(asks).toEqual([
      { ask: 'focus', area: 'session' },
      { ask: 'focus', area: 'library' },
      { ask: 'focus', area: 'library' },
      { ask: 'focus', area: 'top-bar' },
      { ask: 'subtunes', open: true },
      { ask: 'subtunes', open: false },
    ]);
  });
});
