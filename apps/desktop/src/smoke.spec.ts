import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  parsePlaybackSmoke,
  runSmoke,
  summarizeSmoke,
  type PlaybackSmokeReply,
  type SmokeResult,
} from './smoke.js';

const loaded: PlaybackSmokeReply = { binding: true, worker: true, analysis: true, outputs: 2 };

describe('summarizeSmoke', () => {
  it('is ok when storage loaded and MIDI loaded, with no UI to wait for', () => {
    expect(summarizeSmoke({ storage: true, playback: loaded, window: null })).toEqual({
      ok: true,
      storage: true,
      midiLoaded: true,
      analysis: true,
      outputs: 2,
      window: false,
    });
  });

  it('needs both the binding and the release thread for midiLoaded', () => {
    for (const playback of [{ ...loaded, binding: false }, { ...loaded, worker: false }, null]) {
      const result = summarizeSmoke({ storage: true, playback, window: null });
      expect(result.midiLoaded).toBe(false);
      expect(result.ok).toBe(false);
    }
  });

  it('is not ok when the analysis worker did not answer, though MIDI loaded', () => {
    const result = summarizeSmoke({
      storage: true,
      playback: { ...loaded, analysis: false },
      window: null,
    });
    expect(result).toMatchObject({ ok: false, midiLoaded: true, analysis: false });
  });

  it('is not ok without storage', () => {
    expect(summarizeSmoke({ storage: false, playback: loaded, window: null }).ok).toBe(false);
  });

  it('also needs the window once a UI is present', () => {
    expect(summarizeSmoke({ storage: true, playback: loaded, window: true })).toMatchObject({
      ok: true,
      window: true,
    });
    expect(summarizeSmoke({ storage: true, playback: loaded, window: false })).toMatchObject({
      ok: false,
      window: false,
    });
  });
});

describe('parsePlaybackSmoke', () => {
  it('reads playback reply and ignores other messages', () => {
    expect(
      parsePlaybackSmoke({
        kind: 'smoke',
        binding: true,
        worker: false,
        analysis: true,
        outputs: -1,
      }),
    ).toEqual({ binding: true, worker: false, analysis: true, outputs: -1 });
    expect(parsePlaybackSmoke({ kind: 'other' })).toBeNull();
    expect(parsePlaybackSmoke(null)).toBeNull();
  });
});

describe('runSmoke', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'live-sid-smoke-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

  it('writes the result to the file and exits 0 when everything answered', async () => {
    const file = join(dir, 'smoke.json');
    const codes: number[] = [];
    await runSmoke({
      file,
      storage: Promise.resolve(true),
      playback: Promise.resolve(loaded),
      window: null,
      deadlineMs: 1000,
      exit: (code) => codes.push(code),
    });
    expect(codes).toEqual([0]);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ ok: true, midiLoaded: true });
  });

  it('reports what it has and exits 1 when something does not answer by the deadline', async () => {
    const file = join(dir, 'smoke.json');
    const codes: number[] = [];
    await runSmoke({
      file,
      storage: Promise.resolve(true),
      playback: never(),
      window: never(),
      deadlineMs: 20,
      exit: (code) => codes.push(code),
    });
    expect(codes).toEqual([1]);
    expect(JSON.parse(readFileSync(file, 'utf8')) as SmokeResult).toEqual({
      ok: false,
      storage: true,
      midiLoaded: false,
      analysis: false,
      outputs: -1,
      window: false,
    });
  });

  it('exits 1 when a part rejects, and when the file cannot be written', async () => {
    const codes: number[] = [];
    await runSmoke({
      file: join(dir, 'smoke.json'),
      storage: Promise.reject(new Error('no')),
      playback: Promise.resolve(loaded),
      window: null,
      deadlineMs: 1000,
      exit: (code) => codes.push(code),
    });
    await runSmoke({
      file: join(dir, 'missing', 'smoke.json'),
      storage: Promise.resolve(true),
      playback: Promise.resolve(loaded),
      window: null,
      deadlineMs: 1000,
      exit: (code) => codes.push(code),
    });
    expect(codes).toEqual([1, 1]);
  });
});
