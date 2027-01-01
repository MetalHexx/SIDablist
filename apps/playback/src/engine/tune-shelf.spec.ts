import { TUNE_NOT_FOUND, type TuneKey } from '@live-sid/core';
import { TUNE_INDEX_FORMAT_VERSION, type TuneIndexRecord } from '@sidablist/analysis';
import { frames, replayToFrame } from '@sidablist/core';
import { InMemoryTuneStore, type TuneStore } from '@sidablist/tunes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MASTER_AND_SERVANT, sidBytes } from '../__fixtures__/sids.js';
import { createInlineWorkPool, type InlineWorkPool } from '../testing/inline-work.js';
import { createTuneShelf, type TuneShelf } from './tune-shelf.js';

const master = sidBytes(MASTER_AND_SERVANT);
const tune = (sidHash: string): TuneKey => ({ sidHash, subtune: 1 });
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);
const refuse = (): Promise<never> => Promise.reject(new Error('storage is not connected'));

const refusing: TuneStore = {
  getBytes: refuse,
  putBytes: refuse,
  getIndex: refuse,
  putIndex: refuse,
};
const silent: TuneStore = {
  getBytes: never,
  putBytes: never,
  getIndex: never,
  putIndex: never,
};

function record(sidHash: string, found: Partial<TuneIndexRecord> = {}): TuneIndexRecord {
  return {
    sidHash,
    subtune: 1,
    loopStartFrame: null,
    loopPeriodFrames: null,
    endedAtFrame: null,
    sectionBoundaries: [],
    detectedMoments: [],
    tonic: null,
    mode: null,
    camelot: null,
    tuningReferenceHz: null,
    tuningCents: null,
    keyConfidence: 'none',
    scalePitchClasses: [],
    beatGrid: null,
    beatConfidence: 'none',
    callsPerFrame: 1,
    exactCallsPerFrame: 1,
    timingMode: 'rounded',
    formatVersion: TUNE_INDEX_FORMAT_VERSION,
    computedAt: '2026-01-01T00:00:00.000Z',
    ...found,
  };
}

/** A store holding the same file under each hash, with no scan record. */
async function aStore(...hashes: string[]): Promise<InMemoryTuneStore> {
  const store = new InMemoryTuneStore();
  for (const hash of hashes) await store.putBytes(hash, master);
  return store;
}

const made: { shelf: TuneShelf; work: InlineWorkPool }[] = [];
function aShelf(
  store: TuneStore,
  options: { holdScans?: boolean; quickScans?: boolean; inUse?: Set<string> } = {},
) {
  const work = createInlineWorkPool({ holdScans: options.holdScans ?? false });
  const scan = vi.spyOn(work, 'scan');
  // Stands in for the inline scan, which takes seconds under Vitest: for the specs that are about
  // where the bytes come from and not about what a scan finds.
  if (options.quickScans) scan.mockImplementation((key) => Promise.resolve(record(key.sidHash)));
  const hurry = vi.spyOn(work, 'hurry');
  const onChange = vi.fn();
  const shelf = createTuneShelf({
    store,
    work,
    inUse: () => options.inUse ?? new Set(),
    onChange,
  });
  made.push({ shelf, work });
  const scanned = () => scan.mock.calls.map(([key, , urgency]) => `${key.sidHash} ${urgency}`);
  return { shelf, work, hurry, onChange, scanned };
}
afterEach(() => {
  for (const { shelf, work } of made.splice(0)) {
    shelf.dispose();
    work.dispose();
  }
});

const ready = (shelf: TuneShelf, ...hashes: string[]) =>
  vi.waitFor(
    () => {
      for (const hash of hashes) expect(shelf.get(tune(hash))).not.toBeNull();
    },
    { timeout: 20_000 },
  );

const hashes = ['a', 'b', 'c', 'd', 'e', 'f'];

describe('the tune shelf', () => {
  it('has four of the wanted tunes on their way, in the order of the latest list', async () => {
    const { shelf, work, scanned } = aShelf(await aStore(...hashes), { holdScans: true });
    shelf.want(hashes.map(tune));
    await vi.waitFor(() => expect(scanned()).toHaveLength(4));
    expect(scanned()).toEqual(['a ahead', 'b ahead', 'c ahead', 'd ahead']);
    expect(shelf.take(false)).toEqual(
      hashes.map((hash) => ({ tune: tune(hash), status: 'scanning' })),
    );

    shelf.want(['a', 'b', 'c', 'd', 'f', 'e'].map(tune));
    work.release(tune('a'));
    await vi.waitFor(() => expect(scanned()).toHaveLength(5), { timeout: 20_000 });
    expect(scanned()[4]).toBe('f ahead');
  }, 30_000);

  it('puts a fetched tune ahead, and says once that a scan is waited for', async () => {
    const { shelf, work, hurry, scanned } = aShelf(await aStore(...hashes), {
      holdScans: true,
    });
    shelf.want(hashes.map(tune));
    await vi.waitFor(() => expect(scanned()).toHaveLength(4));

    const notScanned = vi.fn();
    const last = shelf.fetch(tune('f'), notScanned);
    await vi.waitFor(() => expect(scanned()[4]).toBe('f now'));

    const underway = vi.fn();
    const first = shelf.fetch(tune('a'), underway);
    expect(underway).toHaveBeenCalledTimes(1);
    expect(hurry).toHaveBeenCalledWith(tune('a'));

    work.release(tune('f'));
    work.release(tune('a'));
    await expect(last).resolves.toMatchObject({ key: tune('f') });
    await expect(first).resolves.toMatchObject({ key: tune('a') });
    expect(notScanned).toHaveBeenCalledTimes(1);
    expect(underway).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('reads the facts of a tune that repeats, and makes its loop start', async () => {
    const store = await aStore('a');
    await store.putIndex(
      record('a', {
        loopStartFrame: 100,
        loopPeriodFrames: 200,
        beatGrid: { beatFrames: 25, beatOneFrame: 0, startFrame: 0, endFrame: null },
        beatConfidence: 'strong',
      }),
    );
    const { shelf, scanned } = aShelf(store);
    const onScan = vi.fn();
    const fetched = await shelf.fetch(tune('a'), onScan);

    const frameMs = fetched.opened.playIntervalUs / 1000;
    expect(fetched.facts).toEqual({
      lengthFrames: 300,
      repeatFrame: 100,
      frameMs,
      bpm: 60_000 / (25 * frameMs),
    });
    expect(fetched.trackLoop).toEqual({
      loopStartFrame: 100,
      loopPeriodFrames: 200,
      endedAtFrame: null,
    });
    expect(onScan).not.toHaveBeenCalled();
    expect(scanned()).toEqual([]);

    await vi.waitFor(() => expect(shelf.get(tune('a'))?.opened.loopStart).toBeDefined());
    expect(shelf.get(tune('a'))?.opened.loopStart).toEqual(
      replayToFrame(fetched.opened.file, 1, frames(100), [false, false, false]),
    );
  });

  it.each([
    [
      'repeats from the top',
      { loopStartFrame: 0, loopPeriodFrames: 200 },
      { lengthFrames: 200, repeatFrame: 0 },
    ],
    ['ends', { endedAtFrame: 500 }, { lengthFrames: 500, repeatFrame: null }],
    ['neither repeats nor ends', {}, { lengthFrames: null, repeatFrame: null }],
  ])('reads the facts of a tune that %s and has no beat', async (_, found, facts) => {
    const store = await aStore('a');
    await store.putIndex(record('a', found));
    const { shelf } = aShelf(store);
    const fetched = await shelf.fetch(tune('a'), vi.fn());
    expect(fetched.facts).toMatchObject({ ...facts, bpm: null });
    expect(shelf.take(false)).toEqual([{ tune: tune('a'), status: 'ready', facts: fetched.facts }]);
    expect(shelf.take(false)).toEqual([]);
    expect(shelf.take(true)).toHaveLength(1);
  });

  it('keeps the tunes wanted or in use, and forgets the rest at the next list', async () => {
    const inUse = new Set<string>();
    const store = await aStore('a', 'b');
    await store.putIndex(record('a'));
    await store.putIndex(record('b'));
    const { shelf } = aShelf(store, { inUse });
    shelf.want([tune('a'), tune('b')]);
    await ready(shelf, 'a', 'b');

    inUse.add('a:1');
    shelf.want([]);
    expect(shelf.get(tune('a'))).not.toBeNull();
    expect(shelf.get(tune('b'))).toBeNull();

    inUse.clear();
    shelf.want([]);
    expect(shelf.get(tune('a'))).toBeNull();
    expect(shelf.take(true)).toEqual([]);
  });

  it('keeps given bytes until a list arrives without their tune', async () => {
    const { shelf } = aShelf(new InMemoryTuneStore(), {
      quickScans: true,
      inUse: new Set(['held:1']),
    });
    for (const hash of ['wanted', 'held', 'dropped']) shelf.give(hash, master);
    shelf.want([tune('wanted')]);

    await ready(shelf, 'wanted');
    await expect(shelf.fetch(tune('held'), vi.fn())).resolves.toBeDefined();
    await expect(shelf.fetch(tune('dropped'), vi.fn())).rejects.toThrow(TUNE_NOT_FOUND);
  });

  it('scans and opens a given tune when storage refuses everything', async () => {
    const { shelf, scanned } = aShelf(refusing);
    shelf.give('a', master);
    await expect(shelf.fetch(tune('a'), vi.fn())).resolves.toMatchObject({ key: tune('a') });
    expect(scanned()).toEqual(['a now']);
  }, 30_000);

  it('does not wait for long on storage for a given tune when it never answers', async () => {
    const { shelf } = aShelf(silent, { quickScans: true });
    shelf.give('a', master);
    await expect(shelf.fetch(tune('a'), vi.fn())).resolves.toMatchObject({ key: tune('a') });
  });

  it('takes bytes given while storage is still looking for them', async () => {
    const { shelf } = aShelf(silent, { quickScans: true });
    const fetched = shelf.fetch(tune('a'), vi.fn());
    shelf.give('a', master);
    await expect(fetched).resolves.toMatchObject({ key: tune('a') });
  });

  it('fails a tune nobody has with a reason, and tries it again only when fetched', async () => {
    const { shelf, onChange } = aShelf(new InMemoryTuneStore(), { quickScans: true });
    await expect(shelf.fetch(tune('a'), vi.fn())).rejects.toThrow(TUNE_NOT_FOUND);
    const failed = { tune: tune('a'), status: 'failed', reason: TUNE_NOT_FOUND };
    expect(shelf.take(false)).toEqual([failed]);

    shelf.want([tune('a')]);
    expect(shelf.take(true)).toEqual([failed]);

    shelf.give('a', master);
    onChange.mockClear();
    const again = shelf.fetch(tune('a'), vi.fn());
    expect(onChange).toHaveBeenCalled();
    expect(shelf.take(false)).toEqual([{ tune: tune('a'), status: 'scanning' }]);
    await expect(again).resolves.toMatchObject({ key: tune('a') });
  });

  it('fails a tune that storage refuses to hand over', async () => {
    const { shelf } = aShelf(refusing);
    await expect(shelf.fetch(tune('a'), vi.fn())).rejects.toThrow('storage is not connected');
  });

  it('reads a tune that broke as failed until it is fetched again', async () => {
    const store = await aStore('a');
    await store.putIndex(record('a'));
    const { shelf } = aShelf(store);
    await shelf.fetch(tune('a'), vi.fn());

    shelf.broke(tune('a'), 'it stopped');
    expect(shelf.get(tune('a'))).toBeNull();
    expect(shelf.take(false)).toEqual([
      { tune: tune('a'), status: 'failed', reason: 'it stopped' },
    ]);

    await expect(shelf.fetch(tune('a'), vi.fn())).resolves.toMatchObject({ key: tune('a') });
  });
});
