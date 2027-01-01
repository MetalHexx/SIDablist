/**
 * What the session's specs share. The set, the engine client and the link are real; the doubles are
 * the far end of the link, the app core's view, the timers and `fetchTune`.
 */
import type { TuneSelection } from '../collection/types.js';
import {
  connectEngineClient,
  createEngineClient,
  type EngineCommand,
  type TempoHold,
} from '../engine/index.js';
import type { PlaybackInbound, PlaybackOutbound } from '../messages/messages.js';
import type { Link } from '../messages/link.js';
import type { Device, DeviceId, DeviceState } from '../model/types.js';
import { createSession } from '../session/session.js';
import type { SessionApp, ViewAsk } from '../session/types.js';
import { allTracks, clipAt, type SetClip, type SetDocument, type SlotRef } from '../set/index.js';
import { createLinkPair } from './link-pair.js';
import { createScriptedPlayback, type ScriptedPlayback } from './scripted-playback.js';

export function fakeTimers() {
  let now = 0;
  let next = 1;
  const pending = new Map<number, { readonly at: number; readonly fn: () => void }>();
  return {
    timers: {
      setTimeout(fn: () => void, ms: number): unknown {
        const handle = next++;
        pending.set(handle, { at: now + ms, fn });
        return handle;
      },
      clearTimeout(handle: unknown): void {
        pending.delete(handle as number);
      },
    },
    advance(ms: number): void {
      now += ms;
      for (const [handle, timer] of [...pending]) {
        if (timer.at <= now && pending.delete(handle)) timer.fn();
      }
    },
  };
}

/** Lets every message in flight arrive, and what it sets off. */
export async function drain(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

export function device(id: string, over: Partial<Device> = {}): Device {
  return {
    id,
    output: `Out ${id}`,
    name: id.toUpperCase(),
    type: null,
    clock: 'pal',
    chips: ['6581'],
    on: true,
    ...over,
  };
}

export function tuneSelection(sidHash: string, over: Partial<TuneSelection> = {}): TuneSelection {
  return {
    sidHash,
    subtune: null,
    startSubtune: 1,
    title: `Title ${sidHash}`,
    fileTitle: `File ${sidHash}`,
    fileName: `${sidHash}.sid`,
    subtunes: 3,
    sids: 1,
    fm: false,
    readable: true,
    ...over,
  };
}

export function createHarness(
  options: {
    readonly devices?: readonly Device[];
    readonly states?: Readonly<Record<DeviceId, DeviceState>>;
    readonly loaded?: boolean;
    readonly startingSet?: SetDocument;
    readonly fetch?: (sidHash: string) => Promise<Uint8Array | null>;
    readonly missing?: readonly DeviceId[];
    /** Stands between playback and the link, to hold its reports back. */
    readonly farEnd?: (
      link: Link<PlaybackInbound, PlaybackOutbound>,
    ) => Link<PlaybackInbound, PlaybackOutbound>;
  } = {},
) {
  const devices = options.devices ?? [device('a'), device('b')];
  const missing = options.missing ?? [];
  const available = Object.fromEntries(
    devices.flatMap((d) =>
      d.on ? [[d.id, missing.includes(d.id) ? 'missing' : 'available'] as const] : [],
    ),
  );
  let appSnapshot = {
    loaded: options.loaded ?? true,
    devices,
    states: options.states ?? available,
    settings: { playback: { sync: 'beat' as TempoHold } },
  };
  const appListeners = new Set<() => void>();
  const app: SessionApp = {
    getSnapshot: () => appSnapshot,
    subscribe(listener) {
      appListeners.add(listener);
      return () => {
        appListeners.delete(listener);
      };
    },
  };

  const client = createEngineClient();
  let playback!: ScriptedPlayback;
  let coreEnd!: Link<PlaybackOutbound, PlaybackInbound>;
  let disconnect = (): void => undefined;

  /** Links a playback that knows nothing yet, as one that has just started does. */
  function link(): void {
    disconnect();
    const [near, far] = createLinkPair<PlaybackOutbound, PlaybackInbound>();
    coreEnd = near;
    playback = createScriptedPlayback(options.farEnd ? options.farEnd(far) : far, { missing });
    disconnect = connectEngineClient(client, near);
  }
  link();

  const clock = fakeTimers();
  const asks: ViewAsk[] = [];
  const fetches: string[] = [];
  const problems: string[] = [];
  let ids = 0;
  const session = createSession({
    app,
    engine: client,
    fetchTune(sidHash) {
      fetches.push(sidHash);
      return options.fetch ? options.fetch(sidHash) : Promise.resolve(new Uint8Array([1]));
    },
    ask: (ask) => asks.push(ask),
    ...(options.startingSet && { startingSet: options.startingSet }),
    newId: () => `id${++ids}`,
    timers: clock.timers,
    log: { warn: (m) => problems.push(m), error: (m) => problems.push(m) },
  });

  const arranged = () => session.getSnapshot().set.arranged;
  /** A slot by its track's place from the left, over every deck. */
  const slot = (column: number, row: number): SlotRef => ({
    track: allTracks(arranged())[column].id,
    row,
  });

  return {
    session,
    client,
    clock,
    asks,
    fetches,
    problems,
    get playback() {
      return playback;
    },
    get coreEnd() {
      return coreEnd;
    },
    relink: link,
    setApp(partial: Partial<typeof appSnapshot>): void {
      appSnapshot = { ...appSnapshot, ...partial };
      for (const listener of [...appListeners]) listener();
    },
    arranged,
    slot,
    clip: (column: number, row: number): SetClip | null => clipAt(arranged(), slot(column, row)),
    /** What playback has been told, from the message numbered `from`. */
    commands(from = 0): readonly EngineCommand[] {
      return playback.received.slice(from).flatMap((m) => (m.kind === 'engine' ? [m.command] : []));
    },
  };
}
