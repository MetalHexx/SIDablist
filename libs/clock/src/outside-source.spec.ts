/**
 * The test of `TempoLead` as an interface: a source of the shape a MIDI clock has, knowing nothing
 * but its own ticks, leads a clock through it alone. It steers with the tempo, so the beat never
 * steps back, and places the beat only once, when it first locks on.
 */

import { describe, expect, it } from 'vitest';

import { createBeatClock } from './beat-clock.js';
import type { TempoLead } from './beat-clock.js';

const TICKS_PER_BEAT = 24;
const JITTER_MS = 3;
const DROPOUTS_MS = [8_000, 19_000, 31_000, 38_000];
const DROPOUT_MS = 500;
const END_MS = 45_000;

const RAMP_FROM_MS = 5_000;
const RAMP_MS = 30_000;
const BPM_FROM = 120;
const BPM_TO = 128;

/** The sender's beat at `ms`: 120 bpm, then a slow climb to 128. */
function trueBeat(ms: number): number {
  const ramped = Math.min(Math.max(ms - RAMP_FROM_MS, 0), RAMP_MS);
  const past = Math.max(ms - RAMP_FROM_MS - RAMP_MS, 0);
  const gained = (BPM_TO - BPM_FROM) * ((ramped * ramped) / (2 * RAMP_MS) + past);
  return (BPM_FROM * ms + gained) / 60_000;
}

/** A small seeded generator, so every run hears the same jitter. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

/** The moments ticks arrive: each up to 3 ms early or late, none during a dropout. */
function arrivals(): number[] {
  const random = seeded(7);
  const heard: number[] = [];
  let sent = 0;
  for (let tick = 0; ; tick++) {
    const beat = tick / TICKS_PER_BEAT;
    let high = sent + 100;
    while (high - sent > 1e-6) {
      const middle = (sent + high) / 2;
      if (trueBeat(middle) < beat) sent = middle;
      else high = middle;
    }
    if (sent > END_MS) return heard;
    const jitter = (random() * 2 - 1) * JITTER_MS;
    if (DROPOUTS_MS.some((from) => sent >= from && sent < from + DROPOUT_MS)) continue;
    heard.push(sent + jitter);
  }
}

/** Ticks the straight line is fitted over: about two seconds. */
const WINDOW = 96;
/** Beats over which the clock closes the gap to where the source hears the beat. */
const STEER_BEATS = 1;
/** The most the tempo is bent to close that gap. */
const STEER_LIMIT = 0.05;

/** Turns tick arrivals into tempo: fits a line through the recent ones and steers the clock to it. */
function createTickFollower(lead: TempoLead, beatAt: (ms: number) => number) {
  const ticks: number[] = [];
  const times: number[] = [];
  let tick = -1;
  let smoothedMs = 0;
  let periodMs = 0;
  let locked = false;

  return (ms: number): void => {
    // A dropout swallows ticks; the time since the last one says how many.
    tick += periodMs > 0 ? Math.max(1, Math.round((ms - smoothedMs) / periodMs)) : 1;
    ticks.push(tick);
    times.push(ms);
    if (ticks.length > WINDOW) {
      ticks.shift();
      times.shift();
    }
    if (ticks.length < TICKS_PER_BEAT) return;

    const meanTick = ticks.reduce((sum, value) => sum + value, 0) / ticks.length;
    const meanMs = times.reduce((sum, value) => sum + value, 0) / times.length;
    let covariance = 0;
    let variance = 0;
    for (let i = 0; i < ticks.length; i++) {
      covariance += (ticks[i] - meanTick) * (times[i] - meanMs);
      variance += (ticks[i] - meanTick) ** 2;
    }
    periodMs = covariance / variance;
    smoothedMs = meanMs + (tick - meanTick) * periodMs;

    const bpm = 60_000 / (TICKS_PER_BEAT * periodMs);
    const beat = (tick + (ms - smoothedMs) / periodMs) / TICKS_PER_BEAT;
    if (!locked) {
      locked = true;
      lead.setTempo(bpm, ms);
      lead.placeBeat(beat, ms);
      return;
    }
    const steer = (beat - beatAt(ms)) / STEER_BEATS;
    lead.setTempo(bpm * (1 + Math.min(Math.max(steer, -STEER_LIMIT), STEER_LIMIT)), ms);
  };
}

describe('a clock led by jittery MIDI-shaped ticks', () => {
  it('stays on the true beat, never runs backwards and carries on through dropouts', () => {
    const clock = createBeatClock({ bpm: 100 });
    const follow = createTickFollower(clock.takeLead('midi'), (ms) => clock.beatAt(ms));
    const heard = arrivals();

    let next = 0;
    let lastBeat = Number.NEGATIVE_INFINITY;
    let lastTickMs = 0;
    let worstMs = 0;
    let backwards = 0;
    let longestSilenceMs = 0;
    let tempoMovedInSilence = 0;
    let bpmAtLastTick = 0;
    for (let ms = 0; ms <= END_MS; ms++) {
      while (next < heard.length && heard[next] <= ms) {
        lastTickMs = heard[next++];
        follow(lastTickMs);
        bpmAtLastTick = clock.bpm;
      }
      // The first two seconds are the source finding the tempo.
      if (ms < 2_000) continue;

      const beat = clock.beatAt(ms);
      if (beat < lastBeat) backwards++;
      lastBeat = beat;
      worstMs = Math.max(worstMs, (Math.abs(beat - trueBeat(ms)) * 60_000) / clock.bpm);

      const silenceMs = ms - lastTickMs;
      longestSilenceMs = Math.max(longestSilenceMs, silenceMs);
      const carried = clock.beatAt(lastTickMs) + (silenceMs * bpmAtLastTick) / 60_000;
      if (clock.bpm !== bpmAtLastTick || Math.abs(beat - carried) > 1e-9) tempoMovedInSilence++;
    }

    expect(longestSilenceMs).toBeGreaterThanOrEqual(DROPOUT_MS);
    expect(backwards).toBe(0);
    expect(tempoMovedInSilence).toBe(0);
    expect(worstMs).toBeLessThan(10);
  });
});
