import { createRequire } from 'node:module';
import { SLOT_BYTES } from '../release/lanes.js';
import type { MidiBackendOutput } from './backend.js';

type MidiModule = typeof import('@julusian/midi');

interface BindingState {
  readonly module?: MidiModule;
  readonly error?: Error;
}

let binding: BindingState | undefined;

function loadBinding(): BindingState {
  if (binding !== undefined) return binding;
  try {
    // Loaded here and nowhere else: a static import would run the binding's loader whenever this
    // package is imported, including where the .node file cannot load and the fake backend is used.
    const module = createRequire(import.meta.url)('@julusian/midi') as MidiModule;
    module.verifyLibraryLoaded();
    binding = { module };
  } catch (error) {
    binding = { error: error instanceof Error ? error : new Error(String(error)) };
  }
  return binding;
}

/** Tries the native binding, once, and reports whether it loaded. Never throws. */
export function loadNativeBinding(): { readonly loaded: boolean; readonly error?: string } {
  const { module, error } = loadBinding();
  if (module !== undefined) return { loaded: true };
  return error === undefined ? { loaded: false } : { loaded: false, error: error.message };
}

function requireModule(): MidiModule {
  const { module, error } = loadBinding();
  if (module === undefined) throw error ?? new Error('the native MIDI binding did not load');
  return module;
}

/** The names of the machine's outputs. Opens nothing. Throws where the binding or the system's MIDI is unavailable. */
export function listNativeOutputs(): string[] {
  return requireModule().Output.getPortNames();
}

/**
 * A native output on the calling thread: the release thread's own, never the port's. Throws where
 * the binding does not load.
 */
export function createNativeOutput(): MidiBackendOutput {
  const output = new (requireModule().Output)();
  // One buffer, and a view per length made the first time that length is sent: the binding takes a
  // Buffer, and a release must not allocate one.
  const scratch = Buffer.alloc(SLOT_BYTES);
  const views: (Buffer | undefined)[] = [];

  return {
    open(name) {
      output.openPortByName(name);
      return output.isPortOpen();
    },
    send(data, offset, length) {
      const view = views[length] ?? (views[length] = scratch.subarray(0, length));
      for (let i = 0; i < length; i++) view[i] = data[offset + i];
      output.sendMessage(view);
    },
    close() {
      // Closing an output the system has already dropped (unplugged) can throw; there is nothing
      // left to release in that case, so each step is attempted on its own.
      try {
        output.closePort();
      } catch {
        // see above
      }
      try {
        output.destroy();
      } catch {
        // see above
      }
    },
  };
}
