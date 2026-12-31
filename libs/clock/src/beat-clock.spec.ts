import { describe, expect, it } from 'vitest';

import { createBeatClock } from './beat-clock.js';
import type { BeatClockChange } from './beat-clock.js';

/** Tempo changes at uneven moments, with the true beat at each, integrated apart from the clock. */
function changeTempoOften(changes: number) {
  const clock = createBeatClock();
  const lead = clock.takeLead('spec');
  const stretches = [{ ms: 0, beat: 0, bpm: 120 }];
  for (let i = 1; i <= changes; i++) {
    const last = stretches[stretches.length - 1];
    const ms = last.ms + 137 + ((i * 71) % 900);
    const bpm = 80 + ((i * 37) % 101) + 0.25;
    stretches.push({ ms, beat: last.beat + ((ms - last.ms) * last.bpm) / 60_000, bpm });
    lead.setTempo(bpm, ms);
  }
  return { clock, stretches };
}

describe('createBeatClock', () => {
  it('answers beats and times alike both ways across many tempo changes', () => {
    const { clock, stretches } = changeTempoOften(200);
    // The clock keeps only its latest stretches, so ask about those.
    for (const stretch of stretches.slice(-12)) {
      for (const after of [0, 0.001, 50, 136]) {
        const ms = stretch.ms + after;
        const beat = stretch.beat + (after * stretch.bpm) / 60_000;
        expect(clock.beatAt(ms)).toBeCloseTo(beat, 8);
        expect(clock.timeOf(clock.beatAt(ms))).toBeCloseTo(ms, 6);
        expect(clock.beatAt(clock.timeOf(beat))).toBeCloseTo(beat, 8);
        expect(clock.bpmAt(ms)).toBe(stretch.bpm);
      }
    }
  });

  it('answers from the oldest stretch it kept, run backwards, for moments before it', () => {
    const { clock } = changeTempoOften(200);
    const ms = clock.timeOf(0);
    expect(clock.beatAt(ms)).toBeCloseTo(0, 8);
    expect(clock.beatAt(ms - 1_000)).toBeCloseTo((-1_000 * clock.bpmAt(ms)) / 60_000, 8);
  });

  it('leaves earlier answers as they were when a change is made ahead', () => {
    const clock = createBeatClock();
    const lead = clock.takeLead('spec');
    const moments = [-500, 0, 250, 999.9];
    const before = moments.map((ms) => [clock.beatAt(ms), clock.timeOf(clock.beatAt(ms))]);

    lead.setTempo(150, 1_000);

    expect(moments.map((ms) => [clock.beatAt(ms), clock.timeOf(clock.beatAt(ms))])).toEqual(before);
    expect(clock.bpm).toBe(150);
    expect(clock.bpmAt(999.9)).toBe(120);
    expect(clock.bpmAt(1_000)).toBe(150);
    expect(clock.beatAt(1_400)).toBeCloseTo(3, 10);
  });

  it('lets the later of two changes for one moment win', () => {
    const clock = createBeatClock();
    const lead = clock.takeLead('spec');
    lead.setTempo(150, 1_000);
    lead.setTempo(90, 1_000);

    expect(clock.bpmAt(1_000)).toBe(90);
    expect(clock.beatAt(3_000)).toBeCloseTo(5, 10);
  });

  it('drops a pending change when an earlier one is made', () => {
    const clock = createBeatClock();
    const lead = clock.takeLead('spec');
    lead.setTempo(150, 2_000);
    lead.setTempo(60, 1_000);

    expect(clock.bpmAt(2_500)).toBe(60);
    expect(clock.beatAt(3_000)).toBeCloseTo(4, 10);
  });

  it('moves the beat only where it is placed, keeping the tempo last set', () => {
    const clock = createBeatClock({ bpm: 100 });
    const lead = clock.takeLead('spec');
    lead.placeBeat(-0.4, 5_000);

    expect(clock.bpm).toBe(100);
    expect(clock.beatAt(5_000)).toBeCloseTo(-0.4, 10);
    expect(clock.timeOf(0)).toBeCloseTo(5_240, 8);
    expect(clock.beatAt(4_999)).toBeCloseTo((4_999 * 100) / 60_000, 10);
    expect(clock.nextLine(5_000, 4)).toBe(0);

    lead.setTempo(140, 9_000);
    lead.placeBeat(32, 8_000);
    expect(clock.bpm).toBe(140);
    expect(clock.bpmAt(8_000)).toBe(140);
  });

  it('finds the next line at, just before and just after one', () => {
    const clock = createBeatClock({ bpm: 137 });
    for (const beats of [1, 4, 8, 16]) {
      const line = clock.timeOf(32);
      expect(clock.nextLine(line, beats)).toBe(32);
      expect(clock.nextLine(line - 0.01, beats)).toBe(32);
      expect(clock.nextLine(line + 0.01, beats)).toBe(32 + beats);
    }
  });

  it('counts a beat a rounding error above a line as on it', () => {
    const clock = createBeatClock();
    const lead = clock.takeLead('spec');

    lead.placeBeat(16 + 5e-7, 0);
    expect(clock.nextLine(0, 16)).toBe(16);

    lead.placeBeat(16 + 2e-6, 0);
    expect(clock.nextLine(0, 16)).toBe(32);
  });

  it('changes nothing through a handle that lost the lead', () => {
    const clock = createBeatClock();
    const first = clock.takeLead('first');
    const second = clock.takeLead('second');
    const changes: BeatClockChange[] = [];
    clock.onChange((change) => changes.push(change));

    first.setTempo(200, 0);
    first.placeBeat(9, 0);

    expect(first.leading).toBe(false);
    expect(second.leading).toBe(true);
    expect(clock.leader).toBe('second');
    expect(clock.bpm).toBe(120);
    expect(clock.beatAt(500)).toBe(1);
    expect(changes).toEqual([]);
  });

  it('ignores a tempo, beat or moment it cannot use', () => {
    const clock = createBeatClock({ bpm: Number.NaN });
    const lead = clock.takeLead('spec');
    const changes: BeatClockChange[] = [];
    clock.onChange((change) => changes.push(change));

    for (const bpm of [0, -90, Number.NaN, Number.POSITIVE_INFINITY]) lead.setTempo(bpm, 100);
    lead.setTempo(90, Number.NaN);
    lead.placeBeat(Number.NaN, 100);
    lead.placeBeat(4, Number.NEGATIVE_INFINITY);

    expect(clock.bpm).toBe(120);
    expect(clock.beatAt(1_000)).toBe(2);
    expect(changes).toEqual([]);
  });

  it('tells listeners of each change within the call that made it, until they leave', () => {
    const clock = createBeatClock();
    const changes: BeatClockChange[] = [];
    const later: BeatClockChange[] = [];
    const leave = clock.onChange((change) => {
      changes.push(change);
      if (change === 'beat') leave();
    });
    clock.onChange((change) => later.push(change));

    const lead = clock.takeLead('spec');
    lead.setTempo(130, 0);
    expect(changes).toEqual(['lead', 'tempo']);

    lead.placeBeat(1, 0);
    lead.setTempo(140, 0);

    expect(changes).toEqual(['lead', 'tempo', 'beat']);
    expect(later).toEqual(['lead', 'tempo', 'beat', 'tempo']);
  });

  it('holds its beat through ten minutes of a tempo change every second', () => {
    const clock = createBeatClock();
    const lead = clock.takeLead('spec');
    // Whole tempos, so the true beat is a whole number of sixtieths and carries no error of its own.
    let sixtieths = 0;
    let worst = 0;
    for (let second = 0; second < 600; second++) {
      const bpm = 90 + ((second * 53) % 97);
      lead.setTempo(bpm, second * 1_000);
      for (const part of [0, 0.5, 0.999]) {
        const ms = (second + part) * 1_000;
        const beat = (sixtieths + part * bpm) / 60;
        worst = Math.max(
          worst,
          Math.abs(clock.beatAt(ms) - beat),
          (Math.abs(clock.timeOf(beat) - ms) * bpm) / 60_000,
        );
      }
      sixtieths += bpm;
    }

    expect(worst).toBeLessThan(1e-9);
  });
});
