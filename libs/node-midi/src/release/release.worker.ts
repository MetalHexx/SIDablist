import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { MidiBackendOutput } from '../backends/backend.js';
import { createFakeOutput } from '../backends/fake.js';
import { createNativeOutput } from '../backends/native.js';
import { LaneConsumer } from './lanes.js';
import type { ReleaseWorkerData, ReleaseWorkerMessage } from './protocol.js';
import { ReleaseLoop } from './release-loop.js';

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Opens the output, answers the port, and releases packets until the port closes or the output
 * fails. Owns the output for its whole life and releases it on the way out.
 */
function run(data: ReleaseWorkerData, post: (message: ReleaseWorkerMessage) => void): void {
  let output: MidiBackendOutput;
  try {
    output =
      data.backend.kind === 'native' ? createNativeOutput() : createFakeOutput(data.backend.inUse);
  } catch (error) {
    post({ type: 'open-failed', reason: 'failed', message: describe(error) });
    return;
  }

  try {
    if (!output.open(data.name)) {
      output.close();
      post({ type: 'open-failed', reason: 'failed', message: `no output is named "${data.name}"` });
      return;
    }
  } catch (error) {
    output.close();
    post({ type: 'open-failed', reason: 'in-use', message: describe(error) });
    return;
  }
  post({ type: 'opened' });

  // The caller's time is this thread's clock moved onto the port's thread's origin, then onto the
  // caller's timeline. The two origins are wall-clock times, so their difference is small.
  const toCallerMs = performance.timeOrigin - data.mainTimeOrigin + data.timeOffsetMs;
  const lanes = new LaneConsumer(data.memory);
  const loop = new ReleaseLoop(lanes, {
    now: () => performance.now() + toCallerMs,
    wait: (timeoutMs, seenNotify) => lanes.waitForNotify(seenNotify, timeoutMs),
    send: (bytes, offset, length) => output.send(bytes, offset, length),
  });
  try {
    loop.run();
  } catch (error) {
    post({ type: 'output-failed', message: describe(error) });
  } finally {
    output.close();
  }
}

if (!isMainThread && parentPort !== null) {
  const port = parentPort;
  run(workerData as ReleaseWorkerData, (message) => port.postMessage(message));
}
