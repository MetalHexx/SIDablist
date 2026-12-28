import { describe, expect, it } from 'vitest';
import { createLinkPair } from '../testing/index.js';
import type {
  PlaybackInbound,
  PlaybackOutbound,
  StorageInbound,
  StorageOutbound,
} from '../messages/index.js';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, ZOOM_LEVELS } from '../model/index.js';
import { createAppCore } from './app-core.js';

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
  return { core, clock, warnings, errors };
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
    const first = playback.received.at(-1);
    expect(first?.kind === 'devices' && first.devices.map((d) => d.output)).toEqual(['Out A']);

    core.updateDevice('d1', { name: 'Renamed' });
    core.switchOutput('Out B', true);
    await drain();
    expect(playback.received).toHaveLength(3);
    const last = playback.received.at(-1);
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
    expect(playback.received).toEqual([{ kind: 'devices', devices: [] }]);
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
      timing: { jitterMs: 0, worstGapMs: 0, lateFrames: 3, driftMs: 0, released: 0 },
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
