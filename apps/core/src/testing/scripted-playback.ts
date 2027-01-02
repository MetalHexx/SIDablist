/**
 * The playback end of an engine link with no sound and no time. It keeps what the engine's contract
 * promises about what plays and waits, and reports after every command. A line is reached only when
 * `reachLine` says so. For specs, stories and measuring tools.
 */
import {
  BPM_MAX,
  BPM_MIN,
  IDLE_ENGINE,
  losesVoice,
  type ClipId,
  type ClipMove,
  type DeckId,
  type EngineClip,
  type EngineCommand,
  type EngineDeck,
  type EngineDeckState,
  type EngineProgress,
  type EngineState,
  type EngineTune,
  type TempoRatio,
  type TuneKey,
} from '../engine/index.js';
import type { Link } from '../messages/link.js';
import type { PlaybackInbound, PlaybackOutbound } from '../messages/messages.js';
import type { Device, DeviceId } from '../model/types.js';

export interface ScriptedPlayback {
  readonly received: readonly PlaybackInbound[];
  playing(): readonly { readonly deck: DeckId; readonly clip: ClipId }[];
  /** Whatever waits for its line starts now. */
  reachLine(): void;
  /** Reports the state with these fields replaced. */
  say(part: Partial<EngineState>): void;
  progress(progress: EngineProgress): void;
}

interface Loaded {
  readonly clip: EngineClip;
  readonly status: 'playing' | 'paused';
}

interface Waiting {
  readonly clip: EngineClip;
  readonly until: 'ready' | 'line';
}

interface Deck {
  settings: EngineDeck;
  clips: readonly Loaded[];
  waiting: readonly Waiting[];
  failure: EngineDeckState['failure'];
  held: ClipId | null;
}

/** A clip that played when anything last did, and where. */
interface Played {
  readonly deck: DeckId;
  readonly clip: EngineClip;
}

function readyTune(tune: TuneKey): EngineTune {
  const facts = { lengthFrames: 3000, repeatFrame: 0, frameMs: 20, bpm: 120 };
  return { tune, status: 'ready', facts };
}

function isPlaying(deck: Deck): boolean {
  return deck.clips.some((held) => held.status === 'playing');
}

/** The clip starts on the deck, which gives up whatever loses a voice to it. */
function land(deck: Deck, clip: EngineClip): void {
  const staying = deck.clips.filter((held) => losesVoice([held.clip], clip).length === 0);
  deck.clips = [...staying, { clip, status: 'playing' }];
  if (!deck.settings.borrows) deck.held = clip.id;
}

function startWaiting(deck: Deck): void {
  for (const { clip, until } of deck.waiting) if (until === 'line') land(deck, clip);
  deck.waiting = deck.waiting.filter((next) => next.until !== 'line');
}

function silence(deck: Deck): void {
  deck.clips = [];
  deck.waiting = [];
}

/** Answers the link as playback would. */
export function createScriptedPlayback(
  link: Link<PlaybackInbound, PlaybackOutbound>,
  options: {
    /** Switched-on devices it reports missing; the rest are available. Read each time it is used. */
    readonly missing?: readonly DeviceId[];
    /** By default every tune is ready, at 120 BPM, 3,000 frames repeating from 0. */
    readonly tuneFor?: (tune: TuneKey) => EngineTune;
  } = {},
): ScriptedPlayback {
  const missing = options.missing ?? [];
  const tuneFor = options.tuneFor ?? readyTune;
  const received: PlaybackInbound[] = [];
  let decks: Deck[] = [];
  let lastPlayed: readonly Played[] = [];
  /** Null until it is told which are switched on: until then every device named is there. */
  let switchedOn: readonly DeviceId[] | null = null;
  let bpm = IDLE_ENGINE.bpm;
  let lead: DeckId | null = null;
  let auto = false;

  const deckOf = (id: DeckId): Deck | undefined => decks.find((deck) => deck.settings.id === id);
  /** Whether the mix plays: a deck that borrows stands apart from it. */
  const anyPlaying = (): boolean => decks.some((d) => !d.settings.borrows && isPlaying(d));

  /** The deck's device is there, and no deck listed before it holds it. */
  function hasOutput(deck: Deck): boolean {
    const { device, borrows } = deck.settings;
    if (device === null || missing.includes(device)) return false;
    if (switchedOn !== null && !switchedOn.includes(device)) return false;
    return (
      borrows === true ||
      decks.find((d) => !d.settings.borrows && d.settings.device === device) === deck
    );
  }

  function beatOf(clip: EngineClip): number | null {
    const tune = tuneFor(clip.tune);
    return tune.status === 'ready' ? tune.facts.bpm : null;
  }

  function deckState(deck: Deck): EngineDeckState {
    const { id, device, borrows } = deck.settings;
    const clips = deck.clips.map(({ clip, status }) => ({
      ...clip,
      status,
      playsAt: clip.ratio ?? 'normal',
    }));
    const [first] = clips;
    const beat = first ? beatOf(first) : null;
    return {
      id,
      device,
      borrows: borrows === true,
      output: device === null ? 'none' : hasOutput(deck) ? 'ready' : 'missing',
      clips,
      held: clips.length > 0 ? null : deck.held,
      waiting: deck.waiting.map(({ clip, until }) => ({ ...clip, until })),
      bpm: beat,
      onBeat: true,
      can: {
        sync: !first || beat !== null,
        lead: beat !== null && isPlaying(deck),
        halve: beat !== null && first.playsAt !== 'half',
        double: beat !== null && first.playsAt !== 'double',
      },
      failure: deck.failure,
    };
  }

  function state(): EngineState {
    return {
      bpm,
      bpmReach: { min: BPM_MIN, max: BPM_MAX },
      lead,
      decks: decks.map(deckState),
      again: anyPlaying() ? [] : lastPlayed.map(({ deck, clip }) => ({ deck, clip: clip.id })),
    };
  }

  function report(): void {
    link.send({ kind: 'engine-state', state: state() });
  }

  /**
   * After a change: what waits starts when everything that played has stopped (but not on a deck
   * just paused), and `again` keeps this moment if anything plays.
   */
  function settle(wasPlaying: boolean, paused: DeckId | null = null): void {
    if (wasPlaying && !anyPlaying()) {
      for (const deck of decks) if (deck.settings.id !== paused) startWaiting(deck);
    }
    if (!decks.some((deck) => deck.settings.id === lead && isPlaying(deck))) lead = null;
    if (!anyPlaying()) return;
    lastPlayed = decks.flatMap((deck) =>
      deck.settings.borrows
        ? []
        : deck.clips.flatMap(({ clip, status }) =>
            status === 'playing' ? [{ deck: deck.settings.id, clip }] : [],
          ),
    );
  }

  function arrange(
    next: readonly EngineDeck[],
    moves: readonly ClipMove[],
    gone: readonly ClipId[],
  ): void {
    const stays = ({ clip }: { readonly clip: EngineClip }): boolean => !gone.includes(clip.id);
    for (const deck of decks) {
      deck.clips = deck.clips.filter(stays);
      deck.waiting = deck.waiting.filter(stays);
      if (deck.held !== null && gone.includes(deck.held)) deck.held = null;
    }
    lastPlayed = lastPlayed.filter(stays);

    // Every one is lifted off before any lands, so two may change places.
    const carried: { from: DeckId; to: DeckId; clip: EngineClip }[] = [];
    for (const { clip: id, to } of moves) {
      lastPlayed = lastPlayed.filter((played) => played.clip.id !== id || played.deck === to);
      for (const deck of decks) {
        if (deck.settings.id === to) continue;
        if (deck.held === id) deck.held = null;
        deck.waiting = deck.waiting.filter((entry) => entry.clip.id !== id);
        const held = deck.clips.find((entry) => entry.clip.id === id);
        if (held === undefined) continue;
        deck.clips = deck.clips.filter((entry) => entry !== held);
        if (held.status === 'playing') {
          carried.push({ from: deck.settings.id, to, clip: held.clip });
        }
      }
    }

    decks = next.map((settings) => {
      const deck = deckOf(settings.id);
      if (deck === undefined)
        return { settings, clips: [], waiting: [], failure: null, held: null };
      deck.settings = settings;
      return deck;
    });
    lastPlayed = lastPlayed.filter((played) => deckOf(played.deck) !== undefined);
    for (const deck of decks) if (!hasOutput(deck)) silence(deck);

    const landed = new Map<DeckId, readonly EngineClip[]>();
    for (const { from, to, clip } of carried) {
      const deck = deckOf(to);
      const there = landed.get(to) ?? [];
      // The first listed carries on.
      if (!deck || !hasOutput(deck) || losesVoice(there, clip).length > 0) continue;
      land(deck, clip);
      landed.set(to, [...there, clip]);
      if (lead === from) lead = to;
    }
  }

  function launch(
    starts: readonly { readonly deck: DeckId; readonly clip: EngineClip }[],
    wait: number,
  ): void {
    const atOnce = wait === 0 || !anyPlaying();
    const launched = new Set<Deck>();
    for (const { deck: id, clip } of starts) {
      const deck = deckOf(id);
      if (!deck || !hasOutput(deck) || launched.has(deck)) continue;
      launched.add(deck);
      const tune = tuneFor(clip.tune);
      deck.failure = tune.status === 'failed' ? { clip: clip.id, reason: tune.reason } : null;
      const until = tune.status === 'ready' ? 'line' : 'ready';
      deck.waiting = tune.status === 'failed' ? [] : [{ clip, until }];
    }
    if (atOnce) for (const deck of launched) startWaiting(deck);
  }

  /** Paused clips carry on; otherwise what `again` lists starts. There is no place to start from. */
  function play(): void {
    if (anyPlaying()) return;
    const paused = decks.some((deck) => !deck.settings.borrows && deck.clips.length > 0);
    for (const deck of decks) {
      if (deck.settings.borrows || deck.waiting.length > 0 || !hasOutput(deck)) continue;
      if (paused) deck.clips = deck.clips.map(({ clip }) => ({ clip, status: 'playing' }));
      else {
        for (const played of lastPlayed) {
          if (played.deck === deck.settings.id) land(deck, played.clip);
        }
      }
    }
  }

  function setRatio(id: ClipId, ratio: TempoRatio | null): void {
    const kept = <T extends { readonly clip: EngineClip }>(entry: T): T =>
      entry.clip.id === id ? { ...entry, clip: { ...entry.clip, ratio } } : entry;
    for (const deck of decks) {
      deck.clips = deck.clips.map(kept);
      deck.waiting = deck.waiting.map(kept);
    }
    lastPlayed = lastPlayed.map(kept);
  }

  function takeLead(id: DeckId | null): void {
    const canLead = (deck: Deck): boolean =>
      !deck.settings.borrows &&
      deck.clips.some(({ clip, status }) => status === 'playing' && beatOf(clip) !== null);
    if (id === null) {
      if (!auto || !decks.some(canLead)) lead = null;
    } else if (decks.some((deck) => deck.settings.id === id && canLead(deck))) {
      lead = id;
    }
  }

  function run(command: EngineCommand): void {
    const wasPlaying = anyPlaying();
    let paused: DeckId | null = null;
    switch (command.kind) {
      case 'arrange':
        arrange(command.decks, command.moves, command.gone);
        break;
      case 'mix':
        auto = command.auto;
        break;
      case 'tempo':
        bpm = Math.min(BPM_MAX, Math.max(BPM_MIN, command.bpm));
        break;
      case 'lead':
        takeLead(command.deck);
        break;
      case 'give-tune':
        return;
      case 'ready-tunes': {
        const tunes = command.tunes.map((tune) => tuneFor(tune));
        link.send({ kind: 'engine-tunes', tunes, all: true });
        return;
      }
      case 'launch':
        launch(command.starts, command.wait);
        break;
      case 'cancel': {
        const deck = deckOf(command.deck);
        if (deck) deck.waiting = [];
        break;
      }
      case 'pause': {
        const deck = deckOf(command.deck);
        if (deck) deck.clips = deck.clips.map(({ clip }) => ({ clip, status: 'paused' }));
        paused = command.deck;
        break;
      }
      case 'resume': {
        const deck = deckOf(command.deck);
        if (deck && deck.waiting.length === 0) {
          deck.clips = deck.clips.map(({ clip }) => ({ clip, status: 'playing' }));
        }
        break;
      }
      case 'restart':
        break;
      case 'stop':
        for (const deck of decks) {
          if (command.deck === null || deck.settings.id === command.deck) silence(deck);
        }
        break;
      case 'play':
        play();
        break;
      case 'ratio':
        setRatio(command.clip, command.ratio);
        break;
    }
    settle(wasPlaying, paused);
    report();
  }

  function takeDevices(devices: readonly Device[]): void {
    const wasPlaying = anyPlaying();
    switchedOn = devices.map((device) => device.id);
    link.send({
      kind: 'outputs',
      outputs: devices.map((device) => device.output),
      states: devices.map(({ id }) => ({
        device: id,
        state: missing.includes(id) ? 'missing' : 'available',
      })),
    });
    for (const deck of decks) if (!hasOutput(deck)) silence(deck);
    settle(wasPlaying);
    report();
  }

  link.onMessage((message) => {
    received.push(message);
    if (message.kind === 'devices') takeDevices(message.devices);
    else if (message.kind === 'engine') run(message.command);
  });

  return {
    received,
    playing: () =>
      decks.flatMap((deck) =>
        deck.clips.flatMap(({ clip, status }) =>
          status === 'playing' ? [{ deck: deck.settings.id, clip: clip.id }] : [],
        ),
      ),
    reachLine() {
      for (const deck of decks) startWaiting(deck);
      settle(false);
      report();
    },
    say(part) {
      bpm = part.bpm ?? bpm;
      if (part.lead !== undefined) lead = part.lead;
      link.send({ kind: 'engine-state', state: { ...state(), ...part } });
    },
    progress(progress) {
      link.send({ kind: 'engine-progress', progress });
    },
  };
}
