import type { MidiBackendOutput } from './backend.js';

/**
 * An output that discards everything it is sent, for specs and end-to-end runs with no hardware.
 * With `inUse` set it refuses to open, as Windows does for an output another program holds.
 */
export function createFakeOutput(inUse: boolean): MidiBackendOutput {
  return {
    open() {
      if (inUse) throw new Error('the output is in use by another program');
      return true;
    },
    send: () => undefined,
    close: () => undefined,
  };
}
