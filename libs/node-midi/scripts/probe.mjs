// Manual precision probe for the release thread, for the operator rather than CI: CI timing says
// nothing about the machine a performance runs on.
//
//   pnpm --filter @sidablist/node-midi build
//   node libs/node-midi/scripts/probe.mjs [--output <name>] [--seconds 10]
//
// Sends scheduled packets at 50 Hz through a real port and prints how late each was released
// (p50, p99, max), and how late a coarse wait wakes on this machine and the spin window that
// settles to. With no --output the fake backend is used and nothing reaches a device; with one,
// the packets are MIDI Active Sensing bytes (0xFE), which a receiver ignores.

import { createFakeMidiSystem, createMidiSystem } from '../dist/index.js';
import { SpinWindow } from '../dist/release/release-loop.js';

const FRAME_MS = 20;
const LEAD_MS = 100;
const CALIBRATION_WAITS = 100;

function parseArguments(argv) {
  const options = { output: undefined, seconds: 10 };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--output' && i + 1 < argv.length) {
      options.output = argv[++i];
    } else if (flag === '--seconds' && i + 1 < argv.length) {
      options.seconds = Number(argv[++i]);
    } else {
      options.invalid = true;
    }
  }
  if (!(options.seconds > 0)) options.invalid = true;
  return options;
}

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const ms = (value) => value.toFixed(3);
  return `p50 ${ms(percentile(sorted, 0.5))}  p99 ${ms(percentile(sorted, 0.99))}  max ${ms(sorted[sorted.length - 1])}`;
}

/** Wakes a blocked wait the way the release thread does, and reports how late each one came back. */
function calibrateCoarseWait() {
  const cell = new Int32Array(new SharedArrayBuffer(4));
  const window = new SpinWindow();
  const overshoots = [];
  for (let i = 0; i < CALIBRATION_WAITS; i++) {
    const startedMs = performance.now();
    Atomics.wait(cell, 0, 0, 1);
    const overshootMs = performance.now() - startedMs - 1;
    overshoots.push(Math.max(0, overshootMs));
    window.record(overshootMs);
  }
  return { overshoots, spinWindowMs: window.windowMs };
}

const options = parseArguments(process.argv.slice(2));
if (options.invalid) {
  console.error('usage: node scripts/probe.mjs [--output <name>] [--seconds 10]');
  process.exit(2);
}

const system =
  options.output === undefined
    ? createFakeMidiSystem([{ name: 'probe (fake)' }])
    : createMidiSystem({ log: { warn: console.warn, error: console.error } });
const name = options.output ?? 'probe (fake)';
if (!system.listOutputs().includes(name)) {
  console.error(`no output named "${name}"; outputs: ${JSON.stringify(system.listOutputs())}`);
  process.exit(1);
}

const calibration = calibrateCoarseWait();
const time = { now: () => performance.now() };
const port = await system.open(name, { time, log: { warn: console.warn, error: console.error } });

const packet = Uint8Array.of(0xfe);
const lateness = [];
const drain = () =>
  port.drainReleases((timestampMs, releasedAtMs) => lateness.push(releasedAtMs - timestampMs));

const startMs = time.now();
const endMs = startMs + options.seconds * 1000;
let sent = 0;
let nextMs = startMs + LEAD_MS;
while (time.now() < endMs) {
  // Keep the lead the sink keeps: packets go in ahead of their moment.
  while (nextMs < time.now() + LEAD_MS && nextMs < endMs) {
    port.send(packet, nextMs);
    sent++;
    nextMs += FRAME_MS;
  }
  drain();
  await new Promise((resolve) => setTimeout(resolve, 5));
}
await new Promise((resolve) => setTimeout(resolve, LEAD_MS + 100));
drain();
const dropped = port.dropped;
await port.close();

console.log(
  `output: ${options.output ?? 'fake (nothing reaches a device)'}, ${options.seconds} s at 50 Hz`,
);
console.log(`packets: ${sent} sent, ${lateness.length} released, ${dropped} dropped`);
if (lateness.length > 0) {
  console.log(`release lateness (releasedAt - timestamp), ms:  ${summary(lateness)}`);
}
console.log(
  `coarse-wait overshoot (Atomics.wait 1 ms, ${CALIBRATION_WAITS} waits before the run), ms:  ${summary(calibration.overshoots)}`,
);
console.log(`settled spin window: ${calibration.spinWindowMs.toFixed(2)} ms`);
