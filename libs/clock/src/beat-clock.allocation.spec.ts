import { describe, expect, it } from 'vitest';

import { createBeatClock } from './beat-clock.js';
import type { BeatClock, TempoLead } from './beat-clock.js';
import { ALLOCATION_NOISE_BYTES, measureAllocation } from './testing/measure-allocation.js';

const RUNS = 1_000_000;

type Loop = (clock: BeatClock, lead: TempoLead, answers: Float64Array) => void;

// Each operation has a loop of its own, so that the engine can inline it: a fraction handed between
// functions it has not inlined is boxed, whatever the clock does.
const LOOPS: [string, Loop][] = [
  [
    'beatAt',
    (clock, _lead, answers) => {
      for (let i = 0; i < RUNS; i++) answers[0] += clock.beatAt(i * 0.01);
    },
  ],
  [
    'timeOf',
    (clock, _lead, answers) => {
      for (let i = 0; i < RUNS; i++) answers[0] += clock.timeOf(i * 0.00002);
    },
  ],
  [
    'nextLine',
    (clock, _lead, answers) => {
      for (let i = 0; i < RUNS; i++) answers[0] += clock.nextLine(i * 0.01, 16);
    },
  ],
  [
    'a tempo change',
    (clock, lead, answers) => {
      for (let i = 0; i < RUNS; i++) lead.setTempo(120 + (i % 50) / 7, i * 20.5);
      answers[0] += clock.bpm;
    },
  ],
];

describe('the clock on a hot path', () => {
  it.each(LOOPS)('allocates nothing in %s', async (_name, loop) => {
    const clock = createBeatClock();
    const lead = clock.takeLead('spec');
    // A full map, so the answers search it.
    for (let i = 1; i <= 20; i++) {
      lead.setTempo(120 + i, i * 500);
    }
    clock.onChange(() => undefined);
    const answers = new Float64Array(1);

    const { heapGrowthBytes, scavenges } = await measureAllocation(() => {
      loop(clock, lead, answers);
    });

    expect(answers[0]).toBeGreaterThan(0);
    expect(scavenges).toBe(0);
    expect(heapGrowthBytes).toBeLessThan(ALLOCATION_NOISE_BYTES);
  });
});
