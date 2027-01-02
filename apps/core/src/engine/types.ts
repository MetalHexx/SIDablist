/**
 * The engine's contract. It knows decks, devices, tunes and clips; a clip is a tune playing, with
 * an id and the voices it uses. What is reported is what is heard when it is sent, and a command
 * about something that is no longer so does nothing.
 */
import type { DeviceId } from '../model/index.js';

export type DeckId = string;
export type ClipId = string;

/** One subtune of one file, by the hash of its bytes. `subtune` counts from 1 and is always given. */
export interface TuneKey {
  readonly sidHash: string;
  readonly subtune: number;
}

/** One of the chip's three voices. */
export type Voice = 0 | 1 | 2;

/** A clip's tempo against the mix's. `half`: its beat lasts two of the mix's (70 against 140). `double`: half of one. */
export type TempoRatio = 'half' | 'normal' | 'double';

/** What Sync holds: the mix's tempo and its beat, or its tempo only. */
export type TempoHold = 'beat' | 'tempo';

export const BPM_MIN = 40;
export const BPM_MAX = 240;

export interface EngineClip {
  readonly id: ClipId;
  readonly tune: TuneKey;
  readonly voices: readonly Voice[];
  /** The ratio the clip keeps; null leaves it to Sync, which takes the one nearest the clip's own speed. */
  readonly ratio: TempoRatio | null;
}

/** A deck and its settings, all of them the interface's to choose. */
export interface EngineDeck {
  readonly id: DeckId;
  /** The one device it plays on, or none. */
  readonly device: DeviceId | null;
  readonly sync: boolean;
  readonly muted: boolean;
  /**
   * A deck that borrows plays on a device another deck may own, only while that one is idle, and gives it up the moment
   * its owner is launched. It stands apart from the mix: it never leads or follows, is never what Play brings back, and
   * the others are "in silence" while it alone plays. The Developer panel's player is one.
   */
  readonly borrows?: true;
}

export interface ClipMove {
  readonly clip: ClipId;
  readonly to: DeckId;
}

export interface EngineStart {
  readonly deck: DeckId;
  readonly clip: EngineClip;
}

export type EngineCommand =
  /**
   * The decks there are now, left to right, and what became of clips in the same change. Taken whole, so two clips may
   * change places. Sent on connect and after every change that could matter; sending it when nothing changed is harmless.
   * In this order:
   * 1. Each clip in `gone` stops at once if it plays or is paused, no longer waits, and is not what Play brings back.
   * 2. Each clip in `moves`: playing, it carries on from the same place on the deck it moved to, taking the lead with it
   *    if it had it; paused, waiting or stopped, it is let go and becomes idle, and stops nothing there.
   * 3. A deck not listed is gone, and what still plays there stops. A deck whose device changed carries on playing on
   *    the new one. Sync and mute take effect. Order alone changes nothing in the sound.
   * 4. Moved clips land. Whatever plays there and loses a voice stops. Two moved to one deck: the first listed carries on.
   *    A deck with no device ready: the clip lands stopped.
   * Clips the engine does not know are ignored, so list every clip that left or changed deck, playing or not.
   * Two decks naming one device: the first listed keeps it, the other has none (a deck that borrows is not counted).
   */
  | {
      readonly kind: 'arrange';
      readonly decks: readonly EngineDeck[];
      readonly moves: readonly ClipMove[];
      readonly gone: readonly ClipId[];
    }
  /** Auto, and what Sync holds. On connect and when either changes. */
  | { readonly kind: 'mix'; readonly auto: boolean; readonly hold: TempoHold }
  /** The mix's BPM. Changes the leader's tempo and never the lead. Held to what the leader can reach (`bpmReach`). */
  | { readonly kind: 'tempo'; readonly bpm: number }
  /**
   * Takes the lead for a deck, or for the mixer (null). A deck must be playing something that can lead. The mixer's is
   * ignored while Auto is on and a deck that can lead plays.
   */
  | { readonly kind: 'lead'; readonly deck: DeckId | null }
  /** A tune's bytes, before anything names it. Without them the engine asks storage by the hash. */
  | { readonly kind: 'give-tune'; readonly sidHash: string; readonly bytes: Uint8Array }
  /**
   * Every tune to have ready to launch, soonest wanted first. Replaces the last list: a tune left out, that nothing
   * plays, may be forgotten with its bytes, so give it again before naming it again.
   */
  | { readonly kind: 'ready-tunes'; readonly tunes: readonly TuneKey[] }
  /**
   * Starts clips together, one for a deck, on the next line of `wait` beats; 0 starts at the moment it arrives. The first
   * listed is the leftmost. On each deck it replaces what waits, and leaves what plays alone until it takes over; the
   * clip a deck plays already starts again from the top. On a paused deck it takes the paused clip's place.
   * With nothing playing they start at once and the beat starts with the leftmost that has one. So does what waits when
   * everything that played stops.
   * A clip whose tune is still being scanned goes on its own, later, on the next such line once it is ready; the rest do
   * not wait for it. A line too close to make is let go for the next. A deck with no device ready is left out. A clip
   * its deck's device cannot play, or whose tune fails, is reported as that deck's `failure` and starts nothing.
   */
  | { readonly kind: 'launch'; readonly starts: readonly EngineStart[]; readonly wait: number }
  /** What waits on the deck no longer does. A paused clip coming back in stays paused. */
  | { readonly kind: 'cancel'; readonly deck: DeckId }
  /** Silent at once, keeping the place last heard. A launch that waits there still waits. Only on a playing deck. */
  | { readonly kind: 'pause'; readonly deck: DeckId }
  /**
   * A paused deck plays on from its place: beat hold waits for the beat, tempo hold does not. A clip sent back to its
   * start comes in as a launch of `wait` beats does. Ignored while another clip waits there.
   */
  | { readonly kind: 'resume'; readonly deck: DeckId; readonly wait: number }
  /**
   * The clip goes back to its start: on the next beat when the deck is synced and holds the beat, otherwise at once.
   * Paused, it moves and stays paused. Ignored while another clip waits there.
   */
  | { readonly kind: 'restart'; readonly deck: DeckId }
  /** Silent at once, and nothing waits: one deck, or every deck there is, paused and borrowing ones too (null). */
  | { readonly kind: 'stop'; readonly deck: DeckId | null }
  /**
   * The main Play. Ignored while a deck plays. With clips only paused, they carry on from where they are, whatever `from`
   * says. Otherwise what `EngineState.again` lists starts together, from the top or from where each stopped. The
   * BPM stays.
   */
  | { readonly kind: 'play'; readonly from: 'top' | 'where-it-stopped' }
  /** The ratio a clip keeps changed (a press of ½ or 2×, or one taken back). Heard at once if it plays. */
  | { readonly kind: 'ratio'; readonly clip: ClipId; readonly ratio: TempoRatio | null };

/** The commands of the moment: an interface sends them as they happen, and none is sent again when playback restarts. */
export type LiveCommand = Exclude<
  EngineCommand,
  { readonly kind: 'arrange' | 'mix' | 'give-tune' | 'ready-tunes' }
>;

/** A clip a deck plays or is paused on. */
export interface EngineClipState extends EngineClip {
  readonly status: 'playing' | 'paused';
  /** The ratio it plays at, kept or guessed: what a press of ½ or 2× starts from. */
  readonly playsAt: TempoRatio;
}

/** A clip that will start by itself. */
export interface EngineWaitingClip extends EngineClip {
  /** `ready`: its tune is being scanned or loaded. `line`: it waits for its moment. */
  readonly until: 'ready' | 'line';
}

export interface EngineDeckState {
  readonly id: DeckId;
  readonly device: DeviceId | null;
  readonly borrows: boolean;
  /** `ready` can be launched. `missing`: its device is off, unplugged, held by another program or still opening. */
  readonly output: 'none' | 'missing' | 'ready';
  /** What it plays or is paused on. At most one while every clip uses every voice, but never assume so. */
  readonly clips: readonly EngineClipState[];
  /**
   * The clip it played last, kept once that has stopped or ended, until another plays here or it leaves the deck. Null
   * while `clips` is not empty, and always on a deck that borrows.
   */
  readonly held: ClipId | null;
  /**
   * What is about to start. The same clip can be in both lists: launched again from the top, or paused and coming back
   * in. Which playing clips it will end is `losesVoice(clips, it)`, worked out and never reported.
   */
  readonly waiting: readonly EngineWaitingClip[];
  /** The speed it plays at now, as its own BPM: 70 for a 70 BPM tune at half time against 140. Null with no beat. */
  readonly bpm: number | null;
  /** False while it has the mix's tempo and is off the beat, or cannot keep up: Sync dims. True otherwise. */
  readonly onBeat: boolean;
  /**
   * What its controls can do now. `sync`: false only while it holds a tune with no beat, or out of reach at any ratio.
   * `lead`: it plays something that can. `halve`, `double`: it is synced or leading and the press is within reach.
   */
  readonly can: {
    readonly sync: boolean;
    readonly lead: boolean;
    readonly halve: boolean;
    readonly double: boolean;
  };
  /** The last clip that failed to start or play here, and why, until the next launch on this deck. */
  readonly failure: { readonly clip: ClipId; readonly reason: string } | null;
}

export interface EngineState {
  /** The mix's BPM: what the leader plays at. */
  readonly bpm: number;
  /** How far the BPM can go now: the leader's reach, inside `BPM_MIN` to `BPM_MAX`. */
  readonly bpmReach: { readonly min: number; readonly max: number };
  /** Who sets the tempo; null is the mixer. */
  readonly lead: DeckId | null;
  /** In the order `arrange` gave them. */
  readonly decks: readonly EngineDeckState[];
  /**
   * What Play would bring back: the clips that were playing at the last moment anything was, where they were then. Empty
   * while something plays, and when there is nothing to bring back.
   */
  readonly again: readonly { readonly deck: DeckId; readonly clip: ClipId }[];
}

/** What progress and the no-beat icon need, from the tune's scan and never from HVSC's times. Frames are play calls. */
export interface TuneFacts {
  /** One turn: the intro and one lap, or the whole tune. Null when neither a repeat nor an end was found. */
  readonly lengthFrames: number | null;
  /** Where the end of a turn goes back to. Null when the tune ends, or nothing is known. */
  readonly repeatFrame: number | null;
  /** How long a frame lasts at the tune's own speed, in milliseconds. */
  readonly frameMs: number;
  /** The tune's own BPM. Null when no beat was found: it cannot sync or lead. */
  readonly bpm: number | null;
}

/** A tune the engine was asked to have ready, or to play. */
export type EngineTune =
  | { readonly tune: TuneKey; readonly status: 'scanning' }
  | { readonly tune: TuneKey; readonly status: 'ready'; readonly facts: TuneFacts }
  /** Its file or its scan failed, or it broke while playing. A launch tries it again. */
  | { readonly tune: TuneKey; readonly status: 'failed'; readonly reason: string };

/** By `tuneId`. */
export type EngineTunes = Readonly<Record<string, EngineTune>>;

/**
 * Where each playing or paused clip is, as heard when it was sent. Sent about ten times a second while anything plays,
 * and at once when working it out from the last would go wrong: a start, a lap, a jump, a pause, a change of speed.
 * Between two, the page adds `framesPerMs` for each millisecond since the last arrived, up to the end of the turn.
 */
export interface EngineProgress {
  readonly clips: readonly ClipProgress[];
}

export interface ClipProgress {
  readonly deck: DeckId;
  readonly clip: ClipId;
  /** In frames, fractional, on `TuneFacts`' basis: below `lengthFrames` when there is one, counting up when not. */
  readonly position: number;
  /** How many times it has gone back to its repeat point. */
  readonly lap: number;
  /** 0 while paused. */
  readonly framesPerMs: number;
}

export interface EngineInbound {
  readonly kind: 'engine';
  readonly command: EngineCommand;
}

export type EngineOutbound =
  /** On connect, and when it changes: at most once a report tick (16 ms). */
  | { readonly kind: 'engine-state'; readonly state: EngineState }
  /** Every tune on connect (`all`), then only those that changed. A tune no longer kept simply stops being mentioned. */
  | { readonly kind: 'engine-tunes'; readonly tunes: readonly EngineTune[]; readonly all: boolean }
  /** The fast path: never the snapshot. */
  | { readonly kind: 'engine-progress'; readonly progress: EngineProgress };

/** A tune an interface carries: its bytes, and the subtunes it wants ready. */
export interface HeldTune {
  readonly sidHash: string;
  readonly bytes: Uint8Array;
  readonly subtunes: readonly number[];
}

/**
 * The engine as the app core sees it. It keeps what an interface has declared (decks, Auto and the hold, the BPM, the
 * tunes) and says it all again when playback restarts, so an interface never handles a restart: `state` goes back to
 * everything stopped, and nothing resumes. Commands of the moment are lost while no playback is linked.
 */
export interface EngineClient {
  /** Replaced, never mutated. A deck, a list or a field that did not change keeps its identity. */
  readonly state: EngineState;
  /** Replaced, never mutated; a tune that did not change keeps its identity. */
  readonly tunes: EngineTunes;
  /** `state` or `tunes` changed. */
  subscribe(listener: () => void): () => void;
  /** Never changes `state`. */
  onProgress(listener: (progress: EngineProgress) => void): () => void;
  /** The decks after a change, left to right, with the clips that changed deck and those that left. */
  arrange(
    decks: readonly EngineDeck[],
    moves?: readonly ClipMove[],
    gone?: readonly ClipId[],
  ): void;
  /** The one deck of an interface with none of its own, beside those. */
  borrow(deck: { readonly id: DeckId; readonly device: DeviceId } | null): void;
  mix(mix: { readonly auto: boolean; readonly hold: TempoHold }): void;
  /**
   * The tunes to have ready, soonest wanted first, with their bytes. It gives the engine each file's bytes once, and
   * again after a restart or after a time out of the list.
   */
  readyTunes(tunes: readonly HeldTune[]): void;
  send(command: LiveCommand): void;
}
