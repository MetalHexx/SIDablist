import { describe, expect, it } from 'vitest';
import { ALLOCATION_NOISE_BYTES, measureAllocation } from '../testing/measure-allocation.js';
import { MixRig } from '../testing/mix-rig.js';

/** Wakes a pass fires: enough for a small object a wake to show above the noise. */
const WAKES = 20_000;
const LONG_RUN_MS = 120_000;

describe('a wake with nothing changed', { timeout: LONG_RUN_MS }, () => {
  it('allocates nothing on a desk with a start waiting and decks held', async () => {
    const rig = new MixRig();
    rig.add('a', 'b', 'c');
    await rig.play('a', 1);
    rig.mix({ kind: 'pause', deck: 'a' });
    const opening = rig.holdOpen(2);
    rig.ready('b', 2);
    rig.start(['b', 'next']);
    await rig.run(200);
    const { wake } = rig;
    expect(wake.running).toBe(true);
    const pictures = rig.pictures.length;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < WAKES; i++) wake.fire();
      },
      { warmup: 4 },
    );

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    expect(rig.pictures.length).toBe(pictures);
    opening.release();
    rig.dispose();
  });

  it('allocates nothing on a desk with a start waiting for a line beside a playing deck', async () => {
    const rig = new MixRig();
    rig.add('a', 'b');
    await rig.play('a', 1);
    rig.ready('b', 2, { grid: { beatFrames: 24, beatOneFrame: 3 } });
    await rig.settle();
    rig.startOn(64, ['b', 'next']);
    await rig.run(200);
    const { wake } = rig;
    expect(rig.deck('b').waiting?.lineAtMs).toBeGreaterThan(rig.time.ms);
    const pictures = rig.pictures.length;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < WAKES; i++) wake.fire();
      },
      { warmup: 4 },
    );

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    expect(rig.pictures.length).toBe(pictures);
    rig.dispose();
  });

  it('allocates nothing on a desk with a deck rendering ahead and nothing due', async () => {
    const rig = new MixRig();
    rig.add('a', 'b');
    await rig.play('a', 1);
    await rig.play('b', 2);
    const { wake } = rig;
    const pictures = rig.pictures.length;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < WAKES; i++) wake.fire();
      },
      { warmup: 4 },
    );

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    expect(rig.pictures.length).toBe(pictures);
    rig.dispose();
  });

  it('allocates nothing with a deck that leads without following and one that follows', async () => {
    const rig = new MixRig();
    rig.add('a', 'b');
    const grid = { beatFrames: 24, beatOneFrame: 0 };
    for (const [deck, mark] of [
      ['a', 1],
      ['b', 2],
    ] as const) {
      rig.ready(deck, mark, { grid });
      await rig.settle();
      rig.start([deck, 'next']);
      await rig.run(200);
    }
    rig.mix({ kind: 'lead', deck: 'a' });
    rig.mix({ kind: 'follow', deck: 'b', on: true });
    await rig.run(500);
    const { wake } = rig;
    const pictures = rig.pictures.length;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < WAKES; i++) wake.fire();
      },
      { warmup: 4 },
    );

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    expect(rig.pictures.length).toBe(pictures);
    expect(rig.picture()).toMatchObject({
      leader: 'a',
      decks: [{ onBeat: true }, { onBeat: true }],
    });
    rig.dispose();
  });

  it('allocates nothing in heardAt', async () => {
    const rig = new MixRig();
    rig.add('a');
    await rig.play('a', 1);
    const into = { tag: '', frame: 0, lap: 0, framesPerMs: 0 };
    let answered = 0;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < WAKES; i++) {
          if (rig.dj.heardAt('a', 1150 + (i % 50), into)) answered++;
        }
      },
      { warmup: 4 },
    );

    expect(answered).toBeGreaterThan(WAKES);
    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    rig.dispose();
  });
});
