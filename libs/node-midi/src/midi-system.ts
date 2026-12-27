import type { EngineLog } from '@sidablist/core';
import { listNativeOutputs } from './backends/native.js';
import { MidiOutputMissingError } from './errors.js';
import { openNodeMidiPort, type NodeMidiPort, type NodeMidiPortOptions } from './node-midi-port.js';
import type { WorkerBackend } from './release/protocol.js';

export interface FakeOutput {
  readonly name: string;
  /** Opening it rejects `MidiOutputInUseError`, as an output another program holds does on Windows. */
  readonly inUse?: boolean;
}

export type MidiBackendChoice =
  { readonly kind: 'native' } | { readonly kind: 'fake'; readonly outputs: readonly FakeOutput[] };

export interface MidiSystem {
  /** The outputs the machine has now. Opens nothing, and never throws: a failing listing reads as none. */
  listOutputs(): readonly string[];
  /**
   * Calls `onChange` with the new list whenever polling finds it differs from the last one seen,
   * starting from the list at the time of the call. Returns the function that stops it. The timer
   * does not keep the process alive. `intervalMs` defaults to 1000.
   */
  watchOutputs(
    onChange: (outputs: readonly string[]) => void,
    options?: { readonly intervalMs?: number },
  ): () => void;
  /**
   * Opens the named output on a release thread of its own. Rejects `MidiOutputMissingError` for a
   * name not in the list and `MidiOutputInUseError` for one the system refuses to open; any other
   * failure (the thread cannot start) rejects a plain `Error`.
   */
  open(name: string, options: NodeMidiPortOptions): Promise<NodeMidiPort>;
  /** True while the last listing threw, so that `listOutputs` is reading as empty for want of MIDI. */
  readonly listingFailed: boolean;
}

/** A system whose outputs a spec or an end-to-end run plugs and unplugs. */
export interface FakeMidiSystem extends MidiSystem {
  setOutputs(outputs: readonly FakeOutput[]): void;
}

export interface MidiSystemOptions {
  /**
   * The compiled release thread. Defaults to `release/release.worker.js` beside this module, which
   * is where a build puts it; a bundler must emit it as an entry of its own.
   */
  readonly workerUrl?: URL;
  /** Where a failing listing is reported, once per run of failures. */
  readonly log?: EngineLog;
}

const DEFAULT_WATCH_INTERVAL_MS = 1000;

/** Where a `MidiSystem` gets its outputs from. */
export interface OutputSource {
  /** The names of the outputs. May throw. */
  list(): readonly string[];
  /** How a release thread opens the output of this name. */
  backendFor(name: string): WorkerBackend;
}

function sameNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name, index) => name === b[index]);
}

class OutputSystem implements MidiSystem {
  private failing = false;
  private readonly workerUrl: URL;

  constructor(
    private readonly source: OutputSource,
    private readonly options: MidiSystemOptions,
  ) {
    this.workerUrl = options.workerUrl ?? new URL('./release/release.worker.js', import.meta.url);
  }

  get listingFailed(): boolean {
    return this.failing;
  }

  listOutputs(): readonly string[] {
    try {
      const names = this.source.list().slice();
      this.failing = false;
      return names;
    } catch (error) {
      if (!this.failing) {
        const reason = error instanceof Error ? error.message : String(error);
        this.options.log?.error(`MIDI outputs cannot be listed: ${reason}`);
      }
      this.failing = true;
      return [];
    }
  }

  watchOutputs(
    onChange: (outputs: readonly string[]) => void,
    options?: { readonly intervalMs?: number },
  ): () => void {
    let last = this.listOutputs();
    const timer = setInterval(() => {
      const next = this.listOutputs();
      if (sameNames(last, next)) return;
      last = next;
      onChange(next);
    }, options?.intervalMs ?? DEFAULT_WATCH_INTERVAL_MS);
    timer.unref();
    return () => clearInterval(timer);
  }

  async open(name: string, options: NodeMidiPortOptions): Promise<NodeMidiPort> {
    if (!this.listOutputs().includes(name)) {
      throw new MidiOutputMissingError(`no MIDI output is named "${name}"`);
    }
    return openNodeMidiPort({
      name,
      backend: this.source.backendFor(name),
      workerUrl: this.workerUrl,
      options,
    });
  }
}

class FakeSource implements OutputSource {
  constructor(private outputs: readonly FakeOutput[]) {}

  set(outputs: readonly FakeOutput[]): void {
    this.outputs = outputs.slice();
  }

  list(): readonly string[] {
    return this.outputs.map((output) => output.name);
  }

  backendFor(name: string): WorkerBackend {
    const inUse = this.outputs.find((output) => output.name === name)?.inUse ?? false;
    return { kind: 'fake', inUse };
  }
}

class FakeSystem extends OutputSystem implements FakeMidiSystem {
  constructor(
    private readonly fake: FakeSource,
    options: MidiSystemOptions,
  ) {
    super(fake, options);
  }

  setOutputs(outputs: readonly FakeOutput[]): void {
    this.fake.set(outputs);
  }
}

/** A system over an arbitrary source of outputs. The public constructors are this over the native and fake sources. */
export function createSystemOver(
  source: OutputSource,
  options: MidiSystemOptions = {},
): MidiSystem {
  return new OutputSystem(source, options);
}

/** The machine's MIDI outputs, through the native binding loaded on first use. */
export function createMidiSystem(options: MidiSystemOptions = {}): MidiSystem {
  return createSystemOver(
    { list: listNativeOutputs, backendFor: () => ({ kind: 'native' }) },
    options,
  );
}

/** A system with no hardware behind it: the same port and release thread, over an output that discards bytes. */
export function createFakeMidiSystem(
  outputs: readonly FakeOutput[],
  options: MidiSystemOptions = {},
): FakeMidiSystem {
  return new FakeSystem(new FakeSource(outputs.slice()), options);
}
