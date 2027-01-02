import {
  ALL_VOICES,
  type Device,
  type DeviceId,
  type EngineClip,
  type EngineCommand,
  type EngineDeck,
  type EngineDeckState,
} from '@live-sid/core';
import type { EngineLog } from '@sidablist/core';
import { InMemoryTuneStore } from '@sidablist/tunes';
import { createDeviceManager } from '../devices/device-manager.js';
import { createPerformanceEngine, type HeardStart } from '../engine/engine.js';
import type { BeatTune } from './beat-tune.js';
import { DoubleMidi, FakeTime, ManualTimers, ManualWake, aDevice } from './doubles.js';
import { createInlineWorkPool } from './inline-work.js';
import { WireChip } from './wire-chip.js';

const WAKE_MS = 10;

/** Lets everything a command or a wake leaves for later in the turn run. */
const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Spec-only. A clip of this tune, every voice, its ratio left to Sync. */
export function clipOf(id: string, tune: BeatTune): EngineClip {
  return { id, tune: tune.key, voices: ALL_VOICES, ratio: null };
}

/** Spec-only. A synced deck on the rig's device of the same number. */
export function aDeck(number: number, overrides: Partial<EngineDeck> = {}): EngineDeck {
  return {
    id: `deck-${number}`,
    device: `dev-${number}`,
    sync: true,
    muted: false,
    ...overrides,
  };
}

/**
 * Spec-only. The engine over the real mix, the real device manager and the real ASID sinks. Only
 * the MIDI system, the time, the wake, the work pool's threads and storage are stood in for.
 */
export async function createEngineRig(options: { devices?: number; holdScans?: boolean } = {}) {
  const time = new FakeTime();
  const numbers = Array.from({ length: options.devices ?? 3 }, (_, index) => index + 1);
  const outputName = (id: DeviceId): string => `Out ${id.slice('dev-'.length)}`;
  const midi = new DoubleMidi(
    time,
    numbers.map((number) => `Out ${number}`),
  );
  const wake = new ManualWake();
  const work = createInlineWorkPool({ holdScans: options.holdScans === true });
  const store = new InMemoryTuneStore();
  const warnings: string[] = [];
  const errors: string[] = [];
  const starts: HeardStart[] = [];
  const log: EngineLog = {
    warn: (message) => warnings.push(message),
    error: (message) => errors.push(message),
  };

  const manager = createDeviceManager({
    midi,
    time,
    timers: new ManualTimers(),
    log,
    onChange: () => engine.devicesChanged(),
    onUnavailable: (id) => engine.deviceLost(id),
  });
  const engine = createPerformanceEngine({
    time,
    wake,
    work,
    store,
    devices: manager,
    log,
    onChange: () => undefined,
    onStarted: (start) => starts.push(start),
  });

  let devices: readonly Device[] = numbers.map((number) =>
    aDevice({ id: `dev-${number}`, output: `Out ${number}` }),
  );
  manager.setDevices(devices);
  await turn();

  const wanted = new Map<string, BeatTune>();

  async function add(...tunes: BeatTune[]): Promise<void> {
    for (const tune of tunes) {
      await store.putBytes(tune.key.sidHash, tune.bytes);
      await store.putIndex(tune.record);
    }
  }

  const rig = {
    engine,
    time,
    midi,
    work,
    store,
    warnings,
    errors,
    starts,
    turn,

    send(command: EngineCommand): void {
      engine.handle(command);
    },

    arrange(
      decks: readonly EngineDeck[],
      moves: Extract<EngineCommand, { kind: 'arrange' }>['moves'] = [],
      gone: readonly string[] = [],
    ): void {
      engine.handle({ kind: 'arrange', decks, moves, gone });
    },

    launch(wait: number, ...launched: (readonly [deck: number, clip: EngineClip])[]): void {
      engine.handle({
        kind: 'launch',
        wait,
        starts: launched.map(([deck, clip]) => ({ deck: `deck-${deck}`, clip })),
      });
    },

    /** Puts tunes in storage, with their records. */
    add,

    /** Has tunes on the shelf, so that a launch of one happens in its own turn. */
    async ready(...tunes: BeatTune[]): Promise<void> {
      await add(...tunes);
      for (const tune of tunes) wanted.set(tune.key.sidHash, tune);
      engine.handle({ kind: 'ready-tunes', tunes: [...wanted.values()].map((tune) => tune.key) });
      for (let i = 0; i < 20; i++) await turn();
    },

    /** Moves time on, waking the mix every 10 ms. */
    async run(ms: number): Promise<void> {
      await turn();
      for (let elapsed = 0; elapsed < ms; elapsed += WAKE_MS) {
        time.ms += WAKE_MS;
        wake.fire();
        await turn();
      }
    },

    deck(number: number): EngineDeckState {
      const found = engine.state.decks.find((deck) => deck.id === `deck-${number}`);
      if (found === undefined) throw new Error(`no deck-${number}`);
      return found;
    },

    /** The ids of the clips the deck reports as playing. */
    playing(number: number): string[] {
      return rig
        .deck(number)
        .clips.filter((clip) => clip.status === 'playing')
        .map((clip) => clip.id);
    },

    chip(number: number): WireChip {
      return new WireChip(() => midi.portsOn(outputName(`dev-${number}`)));
    },

    /** The mark heard on the device now. */
    mark(number: number): number | null {
      return rig.chip(number).markAt(time.ms);
    },

    /** Changes a switched-on device's settings. */
    async setDevice(number: number, overrides: Partial<Device>): Promise<void> {
      devices = devices.map((device) =>
        device.id === `dev-${number}` ? { ...device, ...overrides } : device,
      );
      manager.setDevices(devices);
      // A change of settings alone changes no device's state, so the manager says nothing of it.
      engine.devicesChanged();
      await turn();
    },

    async unplug(number: number): Promise<void> {
      midi.unplug(outputName(`dev-${number}`));
      await turn();
    },

    async plug(number: number): Promise<void> {
      midi.plug(outputName(`dev-${number}`));
      await turn();
    },

    /** What the mix refused, or left out of a start. */
    refusals(): string[] {
      return warnings.filter((warning) =>
        /dj: (refused|left|deck .* lost|called off)/.test(warning),
      );
    },

    dispose(): Promise<void> {
      engine.dispose();
      work.dispose();
      return manager.dispose();
    },
  };
  return rig;
}

export type EngineRig = Awaited<ReturnType<typeof createEngineRig>>;
