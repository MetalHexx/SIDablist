import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EngineLog, TimeSource } from '@sidablist/core';
import { milliseconds } from '@sidablist/core';
import { MidiOutputMissingError } from './errors.js';
import { createFakeMidiSystem, createMidiSystem, createSystemOver } from './midi-system.js';
import { loadNativeBinding } from './backends/native.js';

const time: TimeSource = { now: () => milliseconds(0) };
/** Never started: every open in this file is refused before a release thread would be. */
const unusedWorkerUrl = new URL('./release/unused.worker.js', import.meta.url);

function recordingLog(): { log: EngineLog; errors: string[] } {
  const errors: string[] = [];
  return { log: { warn: () => undefined, error: (message) => errors.push(message) }, errors };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('listing outputs', () => {
  it('lists the names it was given, as a new array each time', () => {
    const system = createFakeMidiSystem([{ name: 'A' }, { name: 'B', inUse: true }]);

    expect(system.listOutputs()).toEqual(['A', 'B']);
    expect(system.listOutputs()).not.toBe(system.listOutputs());
    expect(system.listingFailed).toBe(false);
  });

  it('plugs and unplugs through setOutputs', () => {
    const system = createFakeMidiSystem([{ name: 'A' }]);

    system.setOutputs([{ name: 'A' }, { name: 'C' }]);
    expect(system.listOutputs()).toEqual(['A', 'C']);
    system.setOutputs([]);
    expect(system.listOutputs()).toEqual([]);
  });

  it('reads a failing listing as no outputs, says so to the log once per run of failures, and recovers', () => {
    let failing = true;
    const { log, errors } = recordingLog();
    const system = createSystemOver(
      {
        list: () => {
          if (failing) throw new Error('ALSA sequencer unavailable');
          return ['A'];
        },
        backendFor: () => ({ kind: 'native' }),
      },
      { log },
    );

    expect(system.listOutputs()).toEqual([]);
    expect(system.listOutputs()).toEqual([]);
    expect(system.listingFailed).toBe(true);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('ALSA sequencer unavailable');

    failing = false;
    expect(system.listOutputs()).toEqual(['A']);
    expect(system.listingFailed).toBe(false);

    failing = true;
    system.listOutputs();
    expect(errors).toHaveLength(2);
  });

  it('does not throw for a failing listing when there is no log', () => {
    const system = createSystemOver({
      list: () => {
        throw new Error('no MIDI here');
      },
      backendFor: () => ({ kind: 'native' }),
    });

    expect(() => system.listOutputs()).not.toThrow();
  });
});

describe('watching outputs', () => {
  it('reports a change of the list, once, after the interval, and not before or without one', () => {
    vi.useFakeTimers();
    const system = createFakeMidiSystem([{ name: 'A' }]);
    const changes: (readonly string[])[] = [];
    const stop = system.watchOutputs((outputs) => changes.push(outputs));

    vi.advanceTimersByTime(5_000);
    expect(changes).toEqual([]);

    system.setOutputs([{ name: 'A' }, { name: 'B' }]);
    vi.advanceTimersByTime(999);
    expect(changes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(changes).toEqual([['A', 'B']]);

    vi.advanceTimersByTime(3_000);
    expect(changes).toHaveLength(1);

    stop();
    system.setOutputs([]);
    vi.advanceTimersByTime(3_000);
    expect(changes).toHaveLength(1);
  });

  it('polls at the interval it is given', () => {
    vi.useFakeTimers();
    const system = createFakeMidiSystem([]);
    const changes: (readonly string[])[] = [];
    const stop = system.watchOutputs((outputs) => changes.push(outputs), { intervalMs: 50 });

    system.setOutputs([{ name: 'A' }]);
    vi.advanceTimersByTime(50);

    expect(changes).toEqual([['A']]);
    stop();
  });

  it('reports an empty list when the listing starts failing, rather than throwing out of the timer', () => {
    vi.useFakeTimers();
    let failing = false;
    const system = createSystemOver({
      list: () => {
        if (failing) throw new Error('gone');
        return ['A'];
      },
      backendFor: () => ({ kind: 'native' }),
    });
    const changes: (readonly string[])[] = [];
    const stop = system.watchOutputs((outputs) => changes.push(outputs));

    failing = true;
    vi.advanceTimersByTime(1_000);

    expect(changes).toEqual([[]]);
    stop();
  });
});

describe('opening an output', () => {
  it('rejects MidiOutputMissingError for a name that is not listed', async () => {
    const system = createFakeMidiSystem([{ name: 'A' }], { workerUrl: unusedWorkerUrl });

    await expect(system.open('B', { time })).rejects.toBeInstanceOf(MidiOutputMissingError);
  });

  it('rejects MidiOutputMissingError while listing fails, since nothing is listed', async () => {
    const system = createSystemOver(
      {
        list: () => {
          throw new Error('no MIDI here');
        },
        backendFor: () => ({ kind: 'native' }),
      },
      { workerUrl: unusedWorkerUrl },
    );

    await expect(system.open('A', { time })).rejects.toBeInstanceOf(MidiOutputMissingError);
  });
});

describe('listing opens no output', () => {
  it('asks the source for no backend, whether listing, watching or failing to list', () => {
    vi.useFakeTimers();
    let failing = false;
    const backendFor = vi.fn(() => ({ kind: 'native' }) as const);
    const system = createSystemOver({
      list: () => {
        if (failing) throw new Error('gone');
        return ['A', 'B'];
      },
      backendFor,
    });

    system.listOutputs();
    const stop = system.watchOutputs(() => undefined);
    failing = true;
    vi.advanceTimersByTime(3_000);
    stop();

    // A backend is what a release thread opens an output from, and only `open` asks for one.
    expect(backendFor).not.toHaveBeenCalled();
  });

  it.skipIf(!loadNativeBinding().loaded)(
    "lists the machine's outputs without opening one through the binding",
    () => {
      const { Output } = createRequire(import.meta.url)(
        '@julusian/midi',
      ) as typeof import('@julusian/midi');
      const opened = [
        vi.spyOn(Output.prototype, 'openPort'),
        vi.spyOn(Output.prototype, 'openPortByName'),
        vi.spyOn(Output.prototype, 'openVirtualPort'),
      ];
      const system = createMidiSystem();

      const outputs = system.listOutputs();
      const stop = system.watchOutputs(() => undefined);
      stop();

      expect(Array.isArray(outputs)).toBe(true);
      if (system.listingFailed) expect(outputs).toEqual([]);
      for (const spy of opened) expect(spy).not.toHaveBeenCalled();
    },
  );
});

describe('the native binding', () => {
  it('reports whether it loaded without throwing, and why not when it did not', () => {
    const first = loadNativeBinding();

    expect(typeof first.loaded).toBe('boolean');
    if (!first.loaded) expect(typeof first.error).toBe('string');
    expect(loadNativeBinding()).toEqual(first);
  });
});
