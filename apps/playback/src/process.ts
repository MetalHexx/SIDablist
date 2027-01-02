import { availableParallelism, constants, setPriority } from 'node:os';
import {
  connectPeerOf,
  linkFromEmitterPort,
  type EmitterPortLike,
  type PlaybackInbound,
  type PlaybackOutbound,
  type TuneStoreReply,
  type TuneStoreRequest,
} from '@live-sid/core';
import type { EngineLog } from '@sidablist/core';
import {
  createFakeMidiSystem,
  createMidiSystem,
  loadNativeBinding,
  type FakeOutput,
  type MidiSystem,
} from '@sidablist/node-midi';
import { createPlaybackHost } from './host.js';
import { createNodeTime } from './runtime/node-time.js';
import { createNodeWake } from './runtime/node-wake.js';
import { stall } from './runtime/stall.js';
import { nodeTimers } from './runtime/timers.js';
import { createStorageLink } from './storage-link.js';
import { createWorkPool } from './work/work-pool.js';

/** The utility process's entry. Electron's `process.parentPort` is the only way in and out. */

interface ParentPort {
  on(
    event: 'message',
    listener: (event: { readonly data: unknown; readonly ports: EmitterPortLike[] }) => void,
  ): void;
  postMessage(message: unknown): void;
}

const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort;
if (parentPort === undefined) {
  throw new Error('playback runs as an Electron utility process: there is no parent port');
}

const log: EngineLog = {
  warn: (message) => console.log(`[playback] warn: ${message}`),
  error: (message) => console.log(`[playback] error: ${message}`),
};

// Frames are released to the millisecond. Reading a collection keeps storage and the renderer busy for
// minutes, so playback takes the processor ahead of them (high, never realtime).
try {
  setPriority(constants.priority.PRIORITY_HIGH);
} catch (error) {
  log.warn(`could not raise this process's priority: ${String(error)}`);
}

/** `LIVE_SID_FAKE_MIDI` is `{ "outputs": FakeOutput[] }`, honored in development only. */
function fakeOutputs(): readonly FakeOutput[] | null {
  const raw = process.env['LIVE_SID_FAKE_MIDI'];
  if (raw === undefined || process.env['LIVE_SID_MODE'] !== 'development') return null;
  try {
    const parsed = JSON.parse(raw) as { outputs?: FakeOutput[] };
    if (Array.isArray(parsed.outputs)) return parsed.outputs;
    log.error('LIVE_SID_FAKE_MIDI has no "outputs" list: using the native system');
  } catch (error) {
    log.error(`LIVE_SID_FAKE_MIDI is not JSON: using the native system (${String(error)})`);
  }
  return null;
}

/** The latest port to storage: a new one closes the one it replaces. */
const storageLink = createStorageLink();

const time = createNodeTime();
const native: MidiSystem = createMidiSystem({ log });

// A binding that does not load leaves the system listing nothing: playback still serves its links.
const binding = loadNativeBinding();
if (!binding.loaded)
  log.error(`the native MIDI binding did not load: ${binding.error ?? 'unknown'}`);

/**
 * A file of its own beside this one (`dist/`, and `bundle/` when packaged): the bundle emits it as
 * the entry `analysis.worker`. Its threads take this process's priority, raised above.
 */
const work = createWorkPool({
  workerUrl: new URL('./analysis.worker.js', import.meta.url),
  cores: availableParallelism(),
  log,
});

const fake = fakeOutputs();
const host = createPlaybackHost({
  midi: fake === null ? native : createFakeMidiSystem(fake, { log }),
  time,
  wake: createNodeWake(),
  engineWake: createNodeWake(),
  stall,
  timers: nodeTimers,
  cpuUsage: () => process.cpuUsage(),
  log,
  work,
});

/** Opens a release thread on a throwaway fake output and closes it: the worker file resolves from here. */
async function workerRuns(): Promise<boolean> {
  try {
    const port = await createFakeMidiSystem([{ name: 'smoke' }], { log }).open('smoke', { time });
    await port.close();
    return true;
  } catch (error) {
    log.error(`the MIDI release thread did not start: ${String(error)}`);
    return false;
  }
}

async function smoke(): Promise<void> {
  const worker = await workerRuns();
  const analysisAlive = await work.ping();
  if (!analysisAlive) log.error('the analysis worker did not answer');
  const outputs = native.listOutputs().length;
  parentPort?.postMessage({
    kind: 'smoke',
    binding: binding.loaded,
    worker,
    analysis: analysisAlive,
    outputs: native.listingFailed ? -1 : outputs,
  });
}

parentPort.on('message', (event) => {
  const message = event.data as { readonly kind?: string } | null;
  switch (message?.kind) {
    case 'connect': {
      const port = event.ports[0];
      const peer = connectPeerOf(message);
      if (port === undefined) {
        log.error('connect arrived without a port');
      } else if (peer === 'ui') {
        host.connect(linkFromEmitterPort<PlaybackInbound, PlaybackOutbound>(port));
      } else if (peer === 'storage') {
        log.warn('linked to storage');
        storageLink.replace(port);
        host.connectStorage(linkFromEmitterPort<TuneStoreReply, TuneStoreRequest>(port));
      } else {
        log.error(`connect names no peer to serve: ${String(peer)}`);
      }
      break;
    }
    case 'smoke':
      void smoke();
      break;
    case 'shutdown':
      void host.dispose().then(() => process.exit(0));
      break;
  }
});
