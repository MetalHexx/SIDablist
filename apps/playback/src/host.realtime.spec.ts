import type { PlaybackInbound, PlaybackOutbound } from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import { createFakeMidiSystem } from '@sidablist/node-midi';
import { afterEach, describe, expect, it } from 'vitest';
import { createPlaybackHost, type PlaybackHost } from './host.js';
import { createNodeTime } from './runtime/node-time.js';
import { createNodeWake } from './runtime/node-wake.js';
import { stall } from './runtime/stall.js';
import { nodeTimers } from './runtime/timers.js';
import { LATE_AFTER_MS } from './timing/timing-meter.js';
import { aDevice } from './testing/doubles.js';

/**
 * The host over what runs in production but the hardware: the real release thread (on node-midi's
 * fake output), the real clock, wake and timers. The other host specs run on a fake clock, which
 * cannot see a wrong clock conversion or the deck's own start-up.
 */

let host: PlaybackHost | null = null;

afterEach(async () => {
  await host?.dispose();
  host = null;
});

async function until(condition: () => boolean, what: string, timeoutMs = 5_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('the playback host on real time, over the real release thread', () => {
  it('plays Test with no late frame and no drift, then measures the one an injected stall makes', async () => {
    host = createPlaybackHost({
      midi: createFakeMidiSystem([{ name: 'TeensyROM' }]),
      time: createNodeTime(),
      wake: createNodeWake(),
      stall,
      timers: nodeTimers,
    });
    const [playbackEnd, ui] = createLinkPair<PlaybackInbound, PlaybackOutbound>();
    const received: PlaybackOutbound[] = [];
    ui.onMessage((message) => received.push(message));
    const seen = <K extends PlaybackOutbound['kind']>(
      kind: K,
    ): Extract<PlaybackOutbound, { kind: K }>[] =>
      received.filter(
        (message): message is Extract<PlaybackOutbound, { kind: K }> => message.kind === kind,
      );
    host.connect(playbackEnd);

    ui.send({ kind: 'devices', devices: [aDevice()] });
    await until(
      () =>
        seen('outputs')
          .at(-1)
          ?.states.some((entry) => entry.state === 'available') === true,
      'the device to be available',
    );

    ui.send({ kind: 'test', device: 'dev-1', on: true });
    // About a second of frames, reported by the 250 ms timing snapshots.
    await until(() => (seen('timing').at(-1)?.timing.released ?? 0) >= 50, 'a second of releases');

    const steady = seen('timing').at(-1)?.timing;
    expect(steady?.lateFrames).toBe(0);
    expect(Math.abs(steady?.driftMs ?? Number.NaN)).toBeLessThan(LATE_AFTER_MS);
    expect(seen('late-frame')).toEqual([]);

    ui.send({ kind: 'inject-late-frame' });
    await until(() => seen('late-frame').length > 0, 'the late frame the stall makes');
    expect(seen('late-frame')[0].latenessMs).toBeGreaterThan(LATE_AFTER_MS);

    ui.send({ kind: 'test', device: 'dev-1', on: false });
    await until(() => seen('test-state').at(-1)?.device === null, 'the test to stop');
    expect(seen('timing').at(-1)?.timing.lateFrames).toBeGreaterThan(0);
  }, 20_000);
});
