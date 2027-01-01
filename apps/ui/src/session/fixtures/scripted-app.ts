/**
 * The real app core over a storage that answers from a list of tunes and a playback with no sound
 * and no time. For stories and tests.
 */
import {
  ALL_LABEL,
  ALL_NODE,
  DEFAULT_LAYOUT,
  DEFAULT_SETTINGS,
  createAppCore,
  type AppCore,
  type ColumnId,
  type EngineTune,
  type FileRow,
  type NodeRef,
  type PlaybackInbound,
  type PlaybackOutbound,
  type RowsPage,
  type RowsQuery,
  type StorageInbound,
  type StorageOutbound,
  type TreeNodeInfo,
  type TuneKey,
} from '@live-sid/core';
import { controlName, type Session, type SessionSnapshot } from '@live-sid/core/session';
import { clipAt, findTrack, type SlotRef } from '@live-sid/core/set';
import {
  createLinkPair,
  createScriptedPlayback,
  type ScriptedPlayback,
} from '@live-sid/core/testing';
import { TUNES, type ScriptedSet, type ScriptedTune } from './blueprint.js';

/** Playback calls a frame fifty times a second. */
const FRAMES_PER_SECOND = 50;
const PROGRESS_MS = 100;

export interface ScriptedAppOptions extends ScriptedSet {
  /** What storage holds; the blueprint's by default. */
  readonly tunes?: readonly ScriptedTune[];
}

function lengthMs(tune: ScriptedTune): number {
  return (tune.intro + tune.lap) * 1000;
}

function engineTune(tunes: readonly ScriptedTune[], key: TuneKey): EngineTune {
  const tune = tunes.find((candidate) => candidate.sidHash === key.sidHash);
  if (tune === undefined) return { tune: key, status: 'failed', reason: 'No such tune.' };
  return {
    tune: key,
    status: 'ready',
    facts: {
      lengthFrames: tune.turn === 'unknown' ? null : (tune.intro + tune.lap) * FRAMES_PER_SECOND,
      repeatFrame: tune.turn === 'repeats' ? tune.intro * FRAMES_PER_SECOND : null,
      frameMs: 1000 / FRAMES_PER_SECOND,
      bpm: tune.bpm,
    },
  };
}

function fileRow(tune: ScriptedTune, place: number): FileRow {
  return {
    rowKey: tune.sidHash,
    sidHash: tune.sidHash,
    place,
    fileName: `${tune.sidHash}.sid`,
    title: tune.title,
    composer: tune.composer,
    artist: tune.artist,
    year: String(tune.year),
    group: '',
    folder: '',
    lengthMs: lengthMs(tune),
    bpm: tune.bpm,
    musicalKey: tune.key,
    chipModel: tune.chip,
    clock: 'pal',
    subtunes: tune.subtunes,
    startSubtune: 1,
    sids: tune.sids,
    fm: false,
    readable: true,
  };
}

/** All, and the one source folder with a folder in it, each counting every tune. */
function treeOf(node: NodeRef | null, count: number): readonly TreeNodeInfo[] {
  const folder = (path: readonly string[], label: string, hasChildren: boolean): TreeNodeInfo => {
    return { ref: { grouping: 'sources', path }, label, count, hasChildren, offline: false };
  };
  if (node === null) {
    const all = { ref: ALL_NODE, label: ALL_LABEL, count, hasChildren: false, offline: false };
    return [all, folder(['music'], 'Music', true)];
  }
  return node.path.length === 1 ? [folder(['music', 'games'], 'Games', false)] : [];
}

/** Where a column's value is in a row, when not under the column's own name. */
const SORTED_BY: Partial<Record<ColumnId, keyof FileRow>> = {
  length: 'lengthMs',
  key: 'musicalKey',
  chip: 'chipModel',
};

/** The tunes that have every word of the search, in the order asked for. */
function page(tunes: readonly ScriptedTune[], query: RowsQuery): RowsPage {
  const words = (query.search ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const { sort } = query;
  const found = tunes
    .map(fileRow)
    .filter((row) => {
      const text = `${row.title} ${row.composer} ${row.artist}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => {
      if (sort === null) return 0;
      const field = SORTED_BY[sort.column] ?? (sort.column as keyof FileRow);
      const of = (row: FileRow) => String(row[field] ?? '');
      const order = of(a).localeCompare(of(b), undefined, { numeric: true });
      return sort.direction === 'ascending' ? order : -order;
    });
  return {
    total: found.length,
    rows: found.slice(query.offset, query.offset + query.limit),
    partial: false,
  };
}

/** Resolves once `holds`, as the session reports it. */
function when(session: Session, holds: (snapshot: SessionSnapshot) => boolean): Promise<void> {
  if (holds(session.getSnapshot())) return Promise.resolve();
  return new Promise((resolve) => {
    const off = session.subscribe(() => {
      if (!holds(session.getSnapshot())) return;
      off();
      resolve();
    });
  });
}

export function scriptedApp(options: ScriptedAppOptions): {
  core: AppCore;
  playback: ScriptedPlayback;
} {
  const { set, devices, playing } = options;
  const tunes = options.tunes ?? TUNES;
  let made = 0;
  const core = createAppCore({
    newId: () => `app${++made}`,
    timers: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    },
    startingSet: set,
  });

  const [toStorage, storage] = createLinkPair<StorageOutbound, StorageInbound>();
  storage.onMessage((message) => {
    switch (message.kind) {
      case 'load': {
        const snapshot = {
          settings: DEFAULT_SETTINGS,
          layout: DEFAULT_LAYOUT,
          devices,
          window: null,
        };
        storage.send({ kind: 'loaded', id: message.id, snapshot });
        const source = {
          id: 'music',
          kind: 'folder',
          name: 'Music',
          path: '/music',
          status: 'watching',
          read: tunes.length,
          total: tunes.length,
          tunes: tunes.length,
        } as const;
        storage.send({ kind: 'sources', sources: [source] });
        break;
      }
      case 'tree': {
        const nodes = treeOf(message.node, tunes.length);
        storage.send({ kind: 'tree-result', id: message.id, nodes });
        break;
      }
      case 'rows':
        storage.send({ kind: 'rows-result', id: message.id, page: page(tunes, message.query) });
        break;
      case 'subtunes': {
        const tune = tunes.find((candidate) => candidate.sidHash === message.sidHash);
        const subtunes = Array.from({ length: tune?.subtunes ?? 0 }, (_, i) => ({
          subtune: i + 1,
          title: '',
          artist: '',
          lengthMs: tune ? lengthMs(tune) : null,
          bpm: null,
          musicalKey: null,
        }));
        storage.send({ kind: 'subtunes-result', id: message.id, subtunes });
        break;
      }
      case 'tune-bytes': {
        const at = tunes.findIndex((candidate) => candidate.sidHash === message.sidHash);
        const bytes = at < 0 ? null : new Uint8Array([at]);
        storage.send({ kind: 'tune-bytes-result', id: message.id, bytes });
        break;
      }
    }
  });
  void core.attachStorage(toStorage);

  const [toPlayback, far] = createLinkPair<PlaybackOutbound, PlaybackInbound>();
  const playback = createScriptedPlayback(far, {
    missing: options.missing,
    tuneFor: (key) => engineTune(tunes, key),
  });
  core.attachPlayback(toPlayback);

  const { session } = core;
  if (options.cursor) session.goTo(options.cursor);

  function use(at: SlotRef, control: 'play' | 'launch-now'): void {
    session.use(controlName({ of: 'slot', ...at, control }));
  }

  /** Starts what is to play, gives the lead, and then launches what is to wait. */
  async function perform(): Promise<void> {
    // A deck can be launched only once playback has said how its device is.
    await when(
      session,
      (now) =>
        now.devices.length === devices.length &&
        devices.every(({ id }) => now.states[id] !== undefined),
    );
    for (const { at } of playing) use(at, 'launch-now');
    await when(session, ({ engine }) => {
      const heard = engine.decks.flatMap((deck) => deck.clips);
      return heard.filter((clip) => clip.status === 'playing').length === playing.length;
    });
    if (options.lead !== null) playback.say({ lead: options.lead });
    for (const at of options.waiting) use(at, 'play');
  }
  void perform();

  // One sample, said over and over, so that a picture stands still.
  const sample = {
    clips: playing.flatMap(({ at, seconds, lap }) => {
      const clip = clipAt(set.arranged, at);
      const deck = findTrack(set.arranged, at.track)?.deck;
      if (clip === null || deck === undefined) return [];
      const position = seconds * FRAMES_PER_SECOND;
      const framesPerMs = FRAMES_PER_SECOND / 1000;
      return [{ deck: deck.id, clip: clip.id, position, lap, framesPerMs }];
    }),
  };
  const repeat = setInterval(() => playback.progress(sample), PROGRESS_MS);

  return {
    core: {
      ...core,
      dispose() {
        clearInterval(repeat);
        core.dispose();
      },
    },
    playback,
  };
}
