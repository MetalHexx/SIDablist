import {
  DEVICE_BUSY,
  playability,
  tuneId,
  type ClipId,
  type ClipMove,
  type DeckId,
  type DeviceId,
  type EngineClip,
  type EngineCommand,
  type EngineDeck,
  type EngineDeckState,
  type EngineProgress,
  type EngineStart,
  type EngineState,
  type EngineTune,
  type TempoHold,
  type TempoRatio,
} from '@live-sid/core';
import type { EngineLog, TimeSource } from '@sidablist/core';
import {
  createMixDj,
  type MixDeckPicture,
  type MixPicture,
  type MixReport,
  type MixStarted,
  type StartFrom,
  type Wake,
} from '@sidablist/dj';
import type { TuneStore } from '@sidablist/tunes';
import type { OpenDevice } from '../devices/device-manager.js';
import type { WorkPool } from '../work/work-pool.js';
import { engineStateOf, type PlayedClip } from './engine-state.js';
import { createOutputs } from './outputs.js';
import { progressOf } from './progress.js';
import { createTuneShelf, type ShelfTune } from './tune-shelf.js';

export interface PerformanceEngineDeps {
  /** The process's one timeline, the ports' and the sinks'. */
  readonly time: TimeSource;
  /** The engine's own: `Wake.start` replaces its subscriber, so no other desk may share it. */
  readonly wake: Wake;
  readonly work: WorkPool;
  /** Storage's bytes and scan records. */
  readonly store: TuneStore;
  readonly devices: { available(id: DeviceId): OpenDevice | null };
  readonly log?: EngineLog;
  /** `state` may have changed, or `takeTunes` has something. Cheap, and may be called many times a turn. */
  readonly onChange: () => void;
  readonly onStarted: (start: HeardStart) => void;
}

/** A start that was heard: what a launch is measured by. Moments are on `time`'s timeline. */
export interface HeardStart {
  readonly device: DeviceId;
  /** Null for one that had no line to make. */
  readonly lineAtMs: number | null;
  /** When its first beat is heard, or its first frame when it has none. */
  readonly landsAtMs: number;
  readonly frameMs: number;
}

export interface PerformanceEngine {
  /** Never throws: what goes wrong is logged with the command's kind. */
  handle(command: EngineCommand): void;
  readonly state: EngineState;
  takeTunes(all: boolean): readonly EngineTune[];
  progressAt(nowMs: number): EngineProgress;
  /** The devices switched on, their settings or their states changed. */
  devicesChanged(): void;
  /** A device is about to close: called while its port still takes a last packet. */
  deviceLost(id: DeviceId): void;
  /** The device for something that is no deck of the engine's, or null while its own deck plays, is paused or waits. */
  lend(id: DeviceId, giveUp: () => void): OpenDevice | null;
  giveBack(id: DeviceId): void;
  dispose(): void;
}

/** The launches of one command that need no scan, which start together once all their tunes are ready. */
interface Group {
  members: Launch[];
  /** Every member is in: before that, none may start. */
  sealed: boolean;
  started: boolean;
}

/** A clip whose tune is not ready yet, with its launch. */
interface Launch {
  readonly deck: DeckId;
  clip: EngineClip;
  readonly wait: number;
  /** Null for one that had to be scanned, which starts alone. */
  group: Group | null;
  tune: ShelfTune | null;
}

/** All the engine itself remembers of a deck; what plays and what waits the mix knows. */
interface DeckMemory {
  settings: EngineDeck;
  pending: Launch | null;
  /** The tag of a paused clip sent back to its start, until the deck plays again. */
  restarted: string | null;
  failure: EngineDeckState['failure'];
  /** The clip it played last, while that is the deck's: what a stopped deck still shows. */
  held: ClipId | null;
}

/** The clip behind a tag. */
interface Load {
  clip: EngineClip;
  /** The ratio the mix was last told. */
  ratio: TempoRatio | null;
  readonly frameMs: number;
}

/** A playing clip on its way to another deck. */
interface Carry {
  readonly from: DeckId;
  readonly to: DeckId;
  readonly tag: string;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const isPlayingOrPaused = (deck: MixDeckPicture | null): boolean =>
  deck?.state === 'playing' || deck?.state === 'paused';

/**
 * The part that plays a whole performance: it takes the commands of `EngineCommand`, whose comments
 * are their behaviour, and drives the DJ library's mix.
 *
 * The mix decides ahead of the sound. Every command acts on what the mix `stands` at; `state` and
 * `progressAt` read its last picture, which is what is heard.
 */
export function createPerformanceEngine(deps: PerformanceEngineDeps): PerformanceEngine {
  const { time, work, devices, log } = deps;
  /** In the order `arrange` gave them. */
  const decks = new Map<DeckId, DeckMemory>();
  /** By tag. */
  const loads = new Map<string, Load>();
  /** Groups a launch was dropped from, looked at again once the command is done. */
  const thinned = new Set<Group>();
  let loadCount = 0;
  let lastPlayed: readonly PlayedClip[] = [];
  let picture: MixPicture | null = null;
  let auto = false;
  let hold: TempoHold = 'beat';
  let disposed = false;

  const shelf = createTuneShelf({
    store: deps.store,
    work,
    inUse,
    onChange: deps.onChange,
    ...(log && { log }),
  });

  const dj = createMixDj({
    time,
    wake: deps.wake,
    heavyWork: {
      replayRunner: () => work.replayRunner(),
      scanner: {
        scan: ({ id }) => Promise.resolve({ id, kind: 'failed', error: 'the mix scans nothing' }),
        dispose: () => undefined,
      },
    },
    fetchTune: () => Promise.reject(new Error('the mix loads no tune by its bytes')),
    report: () => undefined,
    ...(log && { log }),
    fetchOpened: (sidHash, subtune) => {
      const tune = shelf.get({ sidHash, subtune });
      return tune === null
        ? Promise.reject(new Error('the tune is not ready'))
        : Promise.resolve(tune.opened);
    },
    mixReport: (message) => attempt(`the mix's ${message.kind} report`, () => onReport(message)),
    loops: false,
  });

  const outputs = createOutputs({
    devices,
    dj,
    // Any command gives the outputs asked for, and the hold it already has changes nothing else.
    commit: () => dj.mix({ kind: 'hold', what: hold }),
    ...(log && { log }),
  });

  function attempt(what: string, run: () => void): void {
    try {
      run();
      settleThinned();
    } catch (error) {
      log?.error(`${what} failed: ${describe(error)}`);
    }
  }

  function inUse(): ReadonlySet<string> {
    const used = new Set<string>();
    for (const { clip } of loads.values()) used.add(tuneId(clip.tune));
    for (const { pending } of decks.values()) if (pending) used.add(tuneId(pending.clip.tune));
    return used;
  }

  const clipOf = (tag: string): EngineClip | undefined => loads.get(tag)?.clip;
  const holdsClip = (tag: string | null | undefined, clip: ClipId): boolean =>
    tag != null && clipOf(tag)?.id === clip;

  /** Whether the deck that owns the device plays, is paused or waits. */
  function ownerBusy(device: DeviceId): boolean {
    const owner = outputs.ownerOf(device);
    if (owner === null) return false;
    const stands = dj.stands(owner);
    return (
      decks.get(owner)?.pending != null || isPlayingOrPaused(stands) || stands?.waiting != null
    );
  }

  /** The decks that are not borrowing, left to right. */
  const mixDecks = (): DeckId[] =>
    [...decks.values()].filter((deck) => !deck.settings.borrows).map((deck) => deck.settings.id);

  // -------------------------------------------------------------------------------------------
  // What waits

  function dropPending(memory: DeckMemory): void {
    const launch = memory.pending;
    if (launch === null) return;
    memory.pending = null;
    const group = launch.group;
    if (group === null) return;
    group.members = group.members.filter((member) => member !== launch);
    thinned.add(group);
  }

  /** What waits on the deck no longer does. */
  function letGo(id: DeckId): void {
    const memory = decks.get(id);
    if (memory === undefined) return;
    dropPending(memory);
    const stands = dj.stands(id);
    if (stands?.waiting) dj.mix({ kind: 'cancel', deck: id });
    if (stands?.next) dj.mix({ kind: 'unready', deck: id });
  }

  /** Cancels a start of the deck's own tune, `here` or from the top, that is still waiting. */
  function cancelOwnStart(id: DeckId): void {
    const waiting = dj.stands(id)?.waiting;
    if (waiting && waiting.from !== 'next') dj.mix({ kind: 'cancel', deck: id });
  }

  function ejectOwn(id: DeckId): void {
    cancelOwnStart(id);
    dj.mix({ kind: 'eject', deck: id });
  }

  /** The clip no longer waits on this deck. */
  function dropWaiting(id: DeckId, clip: ClipId): void {
    const memory = decks.get(id);
    if (memory?.pending?.clip.id === clip) dropPending(memory);
    const stands = dj.stands(id);
    if (stands?.next && holdsClip(stands.next.tag, clip)) {
      if (stands.waiting?.from === 'next') dj.mix({ kind: 'cancel', deck: id });
      dj.mix({ kind: 'unready', deck: id });
    }
  }

  // -------------------------------------------------------------------------------------------
  // Devices

  /** The borrowing deck gives up: it lets go of what waits and stops, and then loses its output. */
  function deckGivesUp(id: DeckId): void {
    letGo(id);
    if (isPlayingOrPaused(dj.stands(id))) dj.mix({ kind: 'stop', deck: id });
  }

  /** Before the deck starts anything, its device is taken back, or lent to it. */
  function takeDevice(id: DeckId): void {
    const device = outputs.deviceOf(id);
    if (device === null) return;
    if (decks.get(id)?.settings.borrows) {
      outputs.lend({ device, deck: id, giveUp: () => deckGivesUp(id) });
    } else {
      outputs.takeBack(device);
    }
  }

  /** A loan that can no longer stand ends, and one whose deck changed device goes with it. */
  function reviewLoan(): void {
    const loan = outputs.borrower;
    if (loan === null) return;
    if (loan.deck !== null) {
      const device = outputs.deviceOf(loan.deck);
      if (device !== loan.device) {
        if (device === null || ownerBusy(device)) outputs.takeBack(loan.device);
        else outputs.follow(device);
      }
    }
    const device = outputs.borrower?.device;
    if (device !== undefined && (ownerBusy(device) || devices.available(device) === null)) {
      outputs.takeBack(device);
    }
  }

  /** A deck with no device ready keeps nothing waiting. */
  function letGoWithoutDevice(): void {
    for (const id of decks.keys()) if (outputs.openFor(id) === null) letGo(id);
  }

  // -------------------------------------------------------------------------------------------
  // Launching

  const isCurrent = (launch: Launch): boolean =>
    !disposed && decks.get(launch.deck)?.pending === launch;

  /** Readies each and starts them together. */
  function start(launches: readonly Launch[]): void {
    const starts: { readonly deck: DeckId; readonly from: StartFrom }[] = [];
    for (const launch of launches) {
      const { deck, clip, tune } = launch;
      const memory = decks.get(deck);
      if (memory === undefined || tune === null) continue;
      memory.pending = null;
      const open = outputs.holds(deck) ? outputs.openFor(deck) : null;
      if (open === null) continue;
      const { chips, fm } = tune.opened.file;
      const refusal = playability({ sids: chips.length, fm }, open.device);
      if (refusal !== null) {
        memory.failure = { clip: clip.id, reason: refusal };
        continue;
      }
      const tag = `${clip.id}#${++loadCount}`;
      loads.set(tag, { clip, ratio: clip.ratio, frameMs: tune.facts.frameMs });
      dj.mix({
        kind: 'ready',
        deck,
        tag,
        tune: clip.tune.sidHash,
        subtune: clip.tune.subtune,
        trackLoop: tune.trackLoop,
        grid: tune.grid,
        ratio: clip.ratio,
      });
      starts.push({ deck, from: 'next' });
    }
    if (starts.length > 0) dj.mix({ kind: 'start', starts, beats: launches[0].wait });
  }

  function startIfReady(group: Group): void {
    if (!group.sealed || group.started) return;
    const members = group.members.filter(isCurrent);
    if (members.length === 0 || members.some((member) => member.tune === null)) return;
    group.started = true;
    start(members);
  }

  function settleThinned(): void {
    for (const group of thinned) {
      thinned.delete(group);
      startIfReady(group);
    }
  }

  function leaveGroup(launch: Launch): void {
    const group = launch.group;
    if (group === null) return;
    launch.group = null;
    group.members = group.members.filter((member) => member !== launch);
    startIfReady(group);
  }

  function fetch(launch: Launch): void {
    shelf
      .fetch(launch.clip.tune, () => attempt('a launch', () => leaveGroup(launch)))
      .then(
        (tune) =>
          attempt('a launch', () => {
            if (!isCurrent(launch)) return;
            launch.tune = tune;
            if (launch.group === null) start([launch]);
            else startIfReady(launch.group);
            deps.onChange();
          }),
        (error: unknown) =>
          attempt('a launch', () => {
            const memory = decks.get(launch.deck);
            if (memory === undefined || !isCurrent(launch)) return;
            memory.pending = null;
            memory.failure = { clip: launch.clip.id, reason: describe(error) };
            leaveGroup(launch);
            deps.onChange();
          }),
      );
  }

  function launch(starts: readonly EngineStart[], wait: number): void {
    const named = new Map<DeckId, EngineClip>();
    for (const { deck, clip } of starts) {
      if (!named.has(deck) && decks.has(deck) && outputs.openFor(deck) !== null) {
        named.set(deck, clip);
      }
    }
    // A borrower is refused the device of a deck of the mix launched beside it.
    const claimed = new Set(
      [...named.keys()]
        .filter((id) => !decks.get(id)?.settings.borrows)
        .map((id) => outputs.deviceOf(id)),
    );
    const group: Group = { members: [], sealed: false, started: false };
    for (const [id, clip] of named) {
      const memory = decks.get(id);
      const device = outputs.deviceOf(id);
      if (memory === undefined || device === null) continue;
      if (memory.settings.borrows && (claimed.has(device) || ownerBusy(device))) {
        memory.failure = { clip: clip.id, reason: DEVICE_BUSY };
        continue;
      }
      letGo(id);
      memory.failure = null;
      takeDevice(id);
      memory.pending = { deck: id, clip, wait, group, tune: shelf.get(clip.tune) };
      group.members.push(memory.pending);
    }
    outputs.apply();
    for (const member of [...group.members]) if (member.tune === null) fetch(member);
    group.sealed = true;
    startIfReady(group);
  }

  // -------------------------------------------------------------------------------------------
  // Transport

  /** The beats a clip sent back to its start waits for. */
  const restartBeats = (memory: DeckMemory): number =>
    memory.settings.sync && hold === 'beat' ? 1 : 0;

  /** Starts decks on the tunes they hold, leaving the mix's tempo. */
  function startHeld(
    starts: readonly { readonly deck: DeckId; readonly from: StartFrom }[],
    beats: number,
  ): void {
    for (const { deck } of starts) takeDevice(deck);
    outputs.apply();
    dj.mix({ kind: 'start', starts, beats, keepTempo: true });
  }

  /** Whether the deck can be given its output now. A borrower has to have kept its loan. */
  const canStart = (id: DeckId): boolean =>
    decks.get(id)?.settings.borrows ? outputs.holds(id) : outputs.openFor(id) !== null;

  function pause(id: DeckId): void {
    const memory = decks.get(id);
    if (memory === undefined || dj.stands(id)?.state !== 'playing') return;
    // A restart still to come would bring the deck back.
    cancelOwnStart(id);
    dj.mix({ kind: 'pause', deck: id });
    memory.restarted = null;
  }

  function resume(id: DeckId, wait: number): void {
    const memory = decks.get(id);
    const stands = dj.stands(id);
    if (memory === undefined || stands?.state !== 'paused') return;
    if (stands.waiting !== null || memory.pending !== null || !canStart(id)) return;
    const top = memory.restarted === stands.tag;
    startHeld([{ deck: id, from: top ? 'top' : 'here' }], top ? wait : 0);
  }

  function restart(id: DeckId): void {
    const memory = decks.get(id);
    const stands = dj.stands(id);
    if (memory === undefined || stands === null || memory.pending !== null) return;
    if (stands.state === 'playing') {
      if (stands.waiting === null && canStart(id)) {
        startHeld([{ deck: id, from: 'top' }], restartBeats(memory));
      }
    } else if (stands.state === 'paused' && stands.waiting?.from !== 'next') {
      memory.restarted = stands.tag;
      // One already coming back in does so from the start.
      if (stands.waiting !== null) {
        startHeld([{ deck: id, from: 'top' }], restartBeats(memory));
      }
    }
  }

  function stop(deck: DeckId | null): void {
    const ids = deck === null ? [...decks.keys()] : decks.has(deck) ? [deck] : [];
    // Every start goes before any sound does, or the last to fall silent sets one off.
    for (const id of ids) letGo(id);
    for (const id of ids) {
      if (isPlayingOrPaused(dj.stands(id))) dj.mix({ kind: 'stop', deck: id });
    }
  }

  function play(from: 'top' | 'where-it-stopped'): void {
    const mix = mixDecks().flatMap((id) => {
      const memory = decks.get(id);
      const stands = dj.stands(id);
      return memory && stands ? [{ id, memory, stands }] : [];
    });
    if (mix.some(({ stands }) => stands.state === 'playing')) return;
    const free = mix.filter(
      ({ id, memory, stands }) =>
        stands.waiting === null && memory.pending === null && canStart(id),
    );
    let starts: { readonly deck: DeckId; readonly from: StartFrom }[];
    if (mix.some(({ stands }) => stands.state === 'paused')) {
      starts = free
        .filter(({ stands }) => stands.state === 'paused')
        .map(({ id, memory, stands }) => ({
          deck: id,
          from: memory.restarted === stands.tag ? 'top' : 'here',
        }));
    } else {
      starts = free
        .filter(
          ({ id, stands }) =>
            (stands.state === 'stopped' || stands.state === 'ended') &&
            lastPlayed.some((played) => played.deck === id && holdsClip(stands.tag, played.clip)),
        )
        .map(({ id, memory, stands }) => ({
          deck: id,
          from:
            from === 'top' || stands.state === 'ended' || memory.restarted === stands.tag
              ? 'top'
              : 'here',
        }));
    }
    if (starts.length > 0) startHeld(starts, 0);
  }

  function setRatio(clip: ClipId, ratio: TempoRatio | null): void {
    for (const load of loads.values()) {
      if (load.clip.id === clip) load.clip = { ...load.clip, ratio };
    }
    for (const [id, { pending }] of decks) {
      if (pending?.clip.id === clip) pending.clip = { ...pending.clip, ratio };
      const stands = dj.stands(id);
      if (stands && holdsClip(stands.tag, clip)) tellRatio(id, stands);
    }
  }

  /** Has the deck's tune count its beats as its clip now says. */
  function tellRatio(id: DeckId, stands: MixDeckPicture): void {
    const load = stands.tag === null ? undefined : loads.get(stands.tag);
    // A tune with no beat has no ratio to change.
    if (load === undefined || stands.ratio === null || load.ratio === load.clip.ratio) return;
    load.ratio = load.clip.ratio;
    dj.mix({ kind: 'ratio', deck: id, ratio: load.ratio });
  }

  function lead(deck: DeckId | null): void {
    if (deck !== null) {
      const stands = dj.stands(deck);
      if (stands?.state !== 'playing' || !stands.canLead || stands.apart) return;
    } else if (
      auto &&
      mixDecks().some((id) => {
        const stands = dj.stands(id);
        return stands?.state === 'playing' && stands.canLead;
      })
    ) {
      return;
    }
    dj.mix({ kind: 'lead', deck });
  }

  // -------------------------------------------------------------------------------------------
  // Arranging

  function handOver(carried: readonly Carry[], listed: ReadonlySet<DeckId>): void {
    const moves: Carry[] = [];
    const ejected: DeckId[] = [];
    for (const carry of carried) {
      const stands = dj.stands(carry.from);
      if (stands?.state !== 'playing' || stands.tag !== carry.tag) continue;
      const free = !moves.some((move) => move.to === carry.to);
      if (listed.has(carry.to) && free && outputs.holds(carry.to)) moves.push(carry);
      else ejected.push(carry.from);
    }
    // Before the hand-over: a deck whose own clip cannot move may be given another's.
    for (const id of ejected) ejectOwn(id);
    if (moves.length === 0) return;
    for (const { from, to } of moves) {
      cancelOwnStart(from);
      cancelOwnStart(to);
    }
    dj.mix({ kind: 'hand-over', moves: moves.map(({ from, to }) => ({ from, to })) });
  }

  function arrange(
    next: readonly EngineDeck[],
    moves: readonly ClipMove[],
    gone: readonly ClipId[],
  ): void {
    const listed = new Map<DeckId, EngineDeck>();
    for (const deck of next) if (!listed.has(deck.id)) listed.set(deck.id, deck);

    for (const clip of gone) {
      for (const [id, memory] of decks) {
        if (memory.held === clip) memory.held = null;
        dropWaiting(id, clip);
        if (holdsClip(dj.stands(id)?.tag, clip)) ejectOwn(id);
      }
    }
    lastPlayed = lastPlayed.filter((played) => !gone.includes(played.clip));

    const carried: Carry[] = [];
    for (const { clip, to } of moves) {
      lastPlayed = lastPlayed.filter((played) => played.clip !== clip || played.deck === to);
      for (const [id, memory] of decks) {
        if (id === to) continue;
        if (memory.held === clip) memory.held = null;
        dropWaiting(id, clip);
        // A deck gives up one playing clip to one deck: of two moves of it, the first listed stands.
        if (carried.some((carry) => carry.from === id)) continue;
        const stands = dj.stands(id);
        if (!stands?.tag || !holdsClip(stands.tag, clip)) continue;
        if (stands.state === 'playing') carried.push({ from: id, to, tag: stands.tag });
        else ejectOwn(id);
      }
    }

    for (const deck of listed.values()) {
      const memory = decks.get(deck.id);
      const before = memory?.settings;
      if (memory === undefined) {
        dj.send({ kind: 'add-deck', deck: deck.id });
        decks.set(deck.id, {
          settings: deck,
          pending: null,
          restarted: null,
          failure: null,
          held: null,
        });
      } else {
        memory.settings = deck;
      }
      const borrows = deck.borrows === true;
      if (borrows !== (before?.borrows === true)) {
        dj.mix({ kind: 'apart', deck: deck.id, on: borrows });
      }
      if (before?.sync !== deck.sync) dj.mix({ kind: 'follow', deck: deck.id, on: deck.sync });
      if (before?.muted !== deck.muted) dj.mix({ kind: 'mute', deck: deck.id, on: deck.muted });
    }

    const removed = [...decks.keys()].filter((id) => !listed.has(id));
    for (const id of removed) letGo(id);
    outputs.list([...listed.values()]);
    for (const { to } of carried) {
      const device = outputs.deviceOf(to);
      if (device !== null && !listed.get(to)?.borrows) outputs.takeBack(device);
    }
    reviewLoan();
    letGoWithoutDevice();
    outputs.apply(new Set(carried.map((carry) => carry.from)));
    handOver(carried, new Set(listed.keys()));
    outputs.apply();

    for (const id of removed) {
      dj.send({ kind: 'remove-deck', deck: id });
      outputs.forget(id);
      decks.delete(id);
    }
    lastPlayed = lastPlayed.filter((played) => decks.has(played.deck));

    const ordered = [...listed.keys()].flatMap((id) => {
      const memory = decks.get(id);
      return memory ? [[id, memory] as const] : [];
    });
    decks.clear();
    for (const [id, memory] of ordered) decks.set(id, memory);
  }

  // -------------------------------------------------------------------------------------------
  // What the mix reports

  function fail(id: DeckId, tag: string, reason: string | null): boolean {
    const memory = decks.get(id);
    const clip = clipOf(tag);
    if (memory === undefined || clip === undefined) return false;
    const why = reason ?? 'The tune stopped working.';
    memory.failure = { clip: clip.id, reason: why };
    shelf.broke(clip.tune, why);
    return true;
  }

  /** Lets go of what the picture says has broken, if it still stands there. */
  function dropBroken({ deck, state, tag, error, next }: MixDeckPicture): void {
    if (next?.state === 'failed') {
      const stands = dj.stands(deck);
      if (stands?.next?.tag === next.tag && fail(deck, next.tag, next.error)) letGo(deck);
    }
    if (state === 'failed' && tag !== null) {
      const stands = dj.stands(deck);
      if (stands?.state === 'failed' && stands.tag === tag && fail(deck, tag, error)) {
        ejectOwn(deck);
      }
    }
  }

  /** A silent deck keeps its tune, so that Play replays nothing, only while Play would bring it back. */
  function ejectIfDone({ deck, state, tag }: MixDeckPicture): void {
    if ((state !== 'stopped' && state !== 'ended') || tag === null) return;
    if (lastPlayed.some((played) => played.deck === deck && holdsClip(tag, played.clip))) return;
    const stands = dj.stands(deck);
    if (stands?.tag !== tag || (stands.state !== 'stopped' && stands.state !== 'ended')) return;
    if (stands.waiting !== null && stands.waiting.from !== 'next') return;
    dj.mix({ kind: 'eject', deck });
  }

  /** Forgets the tags neither the mix's decisions nor its last picture mention. */
  function forgetLoads(): void {
    const mentioned = new Set<string | null | undefined>();
    const standing = [...decks.keys()].map((id) => dj.stands(id));
    for (const deck of [...(picture?.decks ?? []), ...standing]) {
      mentioned.add(deck?.tag);
      mentioned.add(deck?.next?.tag);
      mentioned.add(deck?.waiting?.tag);
    }
    for (const tag of loads.keys()) if (!mentioned.has(tag)) loads.delete(tag);
  }

  function onPicture(next: MixPicture): void {
    picture = next;
    if (next.playing) {
      lastPlayed = next.decks.flatMap(({ deck, state, tag }) => {
        const clip = tag === null ? undefined : clipOf(tag);
        const owns = decks.get(deck) !== undefined && !decks.get(deck)?.settings.borrows;
        return owns && state === 'playing' && clip ? [{ deck, clip: clip.id }] : [];
      });
    }
    for (const deck of next.decks) {
      dropBroken(deck);
      const stands = dj.stands(deck.deck);
      if (deck.state === 'playing' && stands && stands.tag === deck.tag) {
        tellRatio(deck.deck, stands);
        // Not when the start is asked for: one cancelled while it waits still starts from the top.
        const memory = decks.get(deck.deck);
        if (memory && stands.state === 'playing') memory.restarted = null;
        const clip = deck.tag === null ? undefined : clipOf(deck.tag);
        if (memory && clip && !memory.settings.borrows) memory.held = clip.id;
      }
      ejectIfDone(deck);
    }
    forgetLoads();
    deps.onChange();
  }

  function onStarted({ deck, tag, lineAtMs, beatAtMs, atMs }: MixStarted): void {
    const load = loads.get(tag);
    const device = outputs.deviceOf(deck);
    if (load === undefined || device === null) return;
    deps.onStarted({ device, lineAtMs, landsAtMs: beatAtMs ?? atMs, frameMs: load.frameMs });
  }

  function onReport(message: MixReport): void {
    if (disposed) return;
    if (message.kind === 'mix') onPicture(message);
    else onStarted(message);
  }

  // -------------------------------------------------------------------------------------------

  function run(command: EngineCommand): void {
    switch (command.kind) {
      case 'arrange':
        arrange(command.decks, command.moves, command.gone);
        break;
      case 'mix':
        auto = command.auto;
        hold = command.hold;
        dj.mix({ kind: 'auto-lead', on: auto });
        dj.mix({ kind: 'hold', what: hold });
        break;
      case 'tempo':
        dj.mix({ kind: 'tempo', bpm: command.bpm });
        break;
      case 'lead':
        lead(command.deck);
        break;
      case 'give-tune':
        shelf.give(command.sidHash, command.bytes);
        break;
      case 'ready-tunes':
        shelf.want(command.tunes);
        break;
      case 'launch':
        launch(command.starts, command.wait);
        break;
      case 'cancel':
        letGo(command.deck);
        break;
      case 'pause':
        pause(command.deck);
        break;
      case 'resume':
        resume(command.deck, command.wait);
        break;
      case 'restart':
        restart(command.deck);
        break;
      case 'stop':
        stop(command.deck);
        break;
      case 'play':
        play(command.from);
        break;
      case 'ratio':
        setRatio(command.clip, command.ratio);
        break;
    }
  }

  const deckFacts = () =>
    [...decks].map(([id, { settings, pending, failure, held }]) => ({
      id,
      device: outputs.deviceOf(id),
      borrows: settings.borrows === true,
      output: outputs.stateOf(id),
      unready: pending?.clip ?? null,
      failure,
      held,
    }));

  return {
    handle(command) {
      if (disposed) return;
      attempt(command.kind, () => run(command));
      deps.onChange();
    },

    get state() {
      return engineStateOf(picture, deckFacts(), clipOf, lastPlayed);
    },

    takeTunes: (all) => shelf.take(all),

    progressAt(nowMs) {
      const order = [...decks].map(([id, { restarted, held }]) => ({ id, restarted, held }));
      return progressOf(nowMs, picture, order, clipOf, dj);
    },

    devicesChanged() {
      if (disposed) return;
      attempt('a change of devices', () => {
        reviewLoan();
        letGoWithoutDevice();
        outputs.apply();
      });
      deps.onChange();
    },

    deviceLost(id) {
      if (disposed) return;
      attempt('a lost device', () => {
        outputs.takeBack(id);
        const owner = outputs.ownerOf(id);
        if (owner !== null) {
          letGo(owner);
          if (isPlayingOrPaused(dj.stands(owner))) dj.mix({ kind: 'stop', deck: owner });
        }
        outputs.drop(id);
      });
      deps.onChange();
    },

    lend(id, giveUp) {
      if (disposed) return null;
      let lent: OpenDevice | null = null;
      attempt('a loan', () => {
        const open = devices.available(id);
        if (open === null || ownerBusy(id)) return;
        outputs.lend({ device: id, deck: null, giveUp });
        outputs.apply();
        lent = open;
      });
      return lent;
    },

    giveBack(id) {
      if (disposed) return;
      attempt('a return', () => {
        const loan = outputs.borrower;
        if (loan?.deck !== null || loan.device !== id) return;
        outputs.release();
        outputs.apply();
      });
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      shelf.dispose();
      dj.dispose();
    },
  };
}
