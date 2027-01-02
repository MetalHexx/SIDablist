/**
 * The four sets of Session View's blueprint: its made-up tunes, the devices, and what plays in each
 * state. For stories and tests.
 */
import { ALL_VOICES, type Device, type DeviceId } from '@live-sid/core';
import {
  FACTORY_COLORS,
  NEW_PLAYED,
  SET_VERSION,
  addDeck,
  addTrack,
  colorTrack,
  findDeck,
  findTrack,
  foldTrack,
  landClips,
  removeTrack,
  renameTrack,
  type Arrangement,
  type ColorPlace,
  type Cursor,
  type DeckId,
  type LaunchWait,
  type SetDocument,
  type SetTune,
  type SlotRef,
  type TrackId,
} from '@live-sid/core/set';

export interface ScriptedTune {
  readonly sidHash: string;
  readonly title: string;
  readonly composer: string;
  /** Who wrote what it covers, or empty. */
  readonly artist: string;
  readonly year: number;
  /** Null: no beat. */
  readonly bpm: number | null;
  readonly key: string;
  readonly chip: '6581' | '8580';
  readonly subtunes: number;
  readonly sids: number;
  /** Seconds before the repeat point. */
  readonly intro: number;
  /** Seconds of one lap. */
  readonly lap: number;
  /** `unknown`: neither a repeat nor an end was found. */
  readonly turn: 'repeats' | 'ends' | 'unknown';
}

/** A set, the devices it is played on, and what to have it doing. */
export interface ScriptedSet {
  readonly set: SetDocument;
  readonly devices: readonly Device[];
  /** Switched on and not plugged in. */
  readonly missing: readonly DeviceId[];
  /** The clips to start, with how far in each stands. */
  readonly playing: readonly {
    readonly at: SlotRef;
    readonly seconds: number;
    readonly lap: number;
  }[];
  /** Launched over what plays, to wait for a line that does not come by itself. */
  readonly waiting: readonly SlotRef[];
  readonly lead: DeckId | null;
  readonly cursor: Cursor | null;
}

// Title, composer, original artist, year, BPM or 0, key, chip, subtunes, SIDs, intro, lap, turn.
const ROWS: readonly (readonly [
  string,
  string,
  string,
  number,
  number,
  string,
  ScriptedTune['chip'],
  number,
  number,
  number,
  number,
  'r' | 'e' | 'u',
])[] = [
  ['Ace II', 'Rob Hubbard', '', 1987, 126, '4A', '6581', 1, 1, 8, 122, 'r'],
  ['Arkanoid', 'Martin Galway', '', 1987, 120, '8A', '6581', 21, 1, 4, 96, 'r'],
  [
    'Auf Wiedersehen Monty',
    'Rob Hubbard & Ben Daglish',
    '',
    1987,
    132,
    '5A',
    '6581',
    16,
    1,
    12,
    204,
    'r',
  ],
  ['Bionic Commando', 'Tim Follin', '', 1988, 117, '2A', '6581', 11, 1, 0, 168, 'r'],
  ['Comic Bakery', 'Martin Galway', '', 1986, 150, '9B', '6581', 13, 1, 6, 118, 'r'],
  ['Commando', 'Rob Hubbard', '', 1985, 142, '6A', '6581', 19, 1, 14, 176, 'r'],
  ['Crazy Comets', 'Rob Hubbard', '', 1985, 128, '7A', '6581', 17, 1, 9, 190, 'r'],
  ['Cybernoid', 'Jeroen Tel', '', 1988, 125, '8A', '6581', 2, 1, 15, 150, 'r'],
  ['Cybernoid II', 'Jeroen Tel', '', 1988, 136, '10A', '6581', 1, 1, 11, 214, 'r'],
  ['Deflektor', 'Ben Daglish', '', 1987, 118, '3A', '6581', 9, 1, 0, 132, 'r'],
  ['Delta', 'Rob Hubbard', '', 1987, 70, '5A', '6581', 13, 1, 32, 380, 'r'],
  ['Driller', 'Matt Gray', '', 1987, 0, '1A', '6581', 1, 1, 44, 520, 'r'],
  ['Game Over', 'Martin Galway', '', 1987, 134, '11A', '6581', 14, 1, 8, 142, 'r'],
  ["Ghouls 'n' Ghosts", 'Tim Follin', '', 1989, 72, '4A', '6581', 8, 1, 0, 226, 'r'],
  ['Glider Rider', 'David Whittaker', '', 1986, 124, '9A', '6581', 4, 1, 5, 110, 'r'],
  ['Green Beret', 'Martin Galway', '', 1986, 130, '6A', '6581', 12, 1, 18, 164, 'r'],
  [
    'International Karate',
    'Rob Hubbard',
    'Ryuichi Sakamoto',
    1986,
    112,
    '8A',
    '6581',
    10,
    1,
    26,
    590,
    'r',
  ],
  ['Knucklebusters', 'Rob Hubbard', '', 1986, 138, '2A', '6581', 15, 1, 20, 940, 'u'],
  ['Krakout', 'Ben Daglish', '', 1987, 122, '7B', '6581', 10, 1, 3, 88, 'r'],
  [
    'The Last Ninja',
    'Ben Daglish & Anthony Lees',
    '',
    1987,
    104,
    '5A',
    '6581',
    11,
    1,
    16,
    248,
    'r',
  ],
  ['Last Ninja 2', 'Matt Gray', '', 1988, 110, '6A', '6581', 13, 1, 24, 262, 'r'],
  ['Lazy Jones', 'David Whittaker', '', 1984, 144, '8B', '6581', 21, 1, 0, 74, 'r'],
  ['Lightforce', 'Rob Hubbard', '', 1986, 126, '9A', '6581', 4, 1, 28, 232, 'r'],
  ['Master of Magic', 'Rob Hubbard', '', 1985, 0, '4A', '6581', 3, 1, 0, 210, 'e'],
  ['Monty on the Run', 'Rob Hubbard', '', 1985, 146, '7A', '6581', 19, 1, 10, 330, 'r'],
  ['Mutants', 'Fred Gray', '', 1987, 116, '3A', '6581', 4, 1, 22, 196, 'r'],
  ['Myth', 'Jeroen Tel', '', 1989, 108, '5A', '6581', 6, 1, 13, 174, 'r'],
  ['Ocean Loader 2', 'Martin Galway', '', 1987, 140, '10B', '6581', 1, 1, 0, 188, 'r'],
  ['Parallax', 'Martin Galway', '', 1986, 121, '1A', '6581', 6, 1, 48, 620, 'r'],
  ['R-Type', 'Chris Hülsbeck', '', 1988, 135, '11A', '6581', 13, 1, 12, 156, 'r'],
  [
    'Rambo: First Blood Part II',
    'Martin Galway',
    'Jerry Goldsmith',
    1985,
    141,
    '6A',
    '6581',
    18,
    1,
    17,
    202,
    'r',
  ],
  ['Reflections', 'Thomas Mogensen (DRAX)', '', 2013, 128, '8A', '8580', 1, 2, 0, 240, 'r'],
  ['Sanxion', 'Rob Hubbard', '', 1986, 123, '4A', '6581', 3, 1, 20, 290, 'r'],
  ['Spellbound', 'Rob Hubbard', '', 1986, 114, '2A', '6581', 9, 1, 7, 310, 'r'],
  ['Terra Cresta', 'Martin Galway', '', 1986, 148, '9A', '6581', 15, 1, 0, 92, 'r'],
  ['The Great Giana Sisters', 'Chris Hülsbeck', '', 1987, 129, '5A', '6581', 7, 1, 8, 146, 'r'],
  ['Thing on a Spring', 'Rob Hubbard', '', 1985, 152, '12B', '6581', 10, 1, 6, 166, 'r'],
  ['Times of Lore', 'Martin Galway', '', 1988, 90, '4A', '6581', 12, 1, 30, 454, 'r'],
  ['Trap', 'Ben Daglish', '', 1986, 133, '7A', '6581', 8, 1, 40, 700, 'r'],
  ['Turbo OutRun', 'Jeroen Tel', '', 1989, 131, '6A', '6581', 5, 1, 10, 184, 'r'],
  ['W.A.R.', 'Rob Hubbard', '', 1986, 119, '3A', '6581', 13, 1, 15, 275, 'r'],
  ['Wizball', 'Martin Galway', '', 1987, 125, '8A', '6581', 9, 1, 19, 178, 'r'],
  ['Zoids', 'Rob Hubbard', 'Synergy', 1986, 68, '1A', '6581', 2, 1, 0, 356, 'r'],
];

const TURNS = { r: 'repeats', e: 'ends', u: 'unknown' } as const;

export const TUNES: readonly ScriptedTune[] = ROWS.map(
  ([title, composer, artist, year, bpm, key, chip, subtunes, sids, intro, lap, turn]) => ({
    sidHash: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    title,
    composer,
    artist,
    year,
    bpm: bpm === 0 ? null : bpm,
    key,
    chip,
    subtunes,
    sids,
    intro,
    lap,
    turn: TURNS[turn],
  }),
);

const DEVICE_NAMES = [
  'Breadbin',
  'C64C',
  'SX-64',
  'C128',
  'Breadbin 2',
  'C64C 2',
  'C128D',
  'Reloaded',
] as const;

function device(name: string): Device {
  return {
    id: name.toLowerCase().replaceAll(' ', '-'),
    output: name,
    name,
    type: null,
    clock: 'pal',
    chips: ['6581'],
    on: true,
  };
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('the blueprint lost what it made');
  return value;
}

/** A set being put together with the pure edits of a set. */
function sketch() {
  let made = 0;
  const newId = () => `bp${++made}`;
  let arranged: Arrangement = { decks: [], colorsTaken: 0 };
  let tracks = 0;
  const tunes: Record<string, SetTune> = {};

  return {
    /** A deck with no tracks. */
    deck(on: Device | null): DeckId {
      arranged = addDeck(arranged, on, newId);
      const deck = must(arranged.decks.at(-1));
      for (const { id } of deck.tracks) arranged = removeTrack(arranged, id);
      return deck.id;
    },
    /** Takes the next factory color, and `Track N` unless named. */
    track(deck: DeckId, name?: string): TrackId {
      arranged = addTrack(arranged, deck, newId);
      const { id } = must(findDeck(arranged, deck)?.tracks.at(-1));
      const color = must(FACTORY_COLORS[tracks % FACTORY_COLORS.length]);
      tracks += 1;
      arranged = colorTrack(renameTrack(arranged, id, name ?? `Track ${tracks}`), id, color);
      return id;
    },
    colorOf(track: TrackId): ColorPlace {
      return must(findTrack(arranged, track)).track.color;
    },
    /** In the track's color unless another is given. */
    put(track: TrackId, row: number, title: string, color?: ColorPlace): SlotRef {
      const tune = must(TUNES.find((candidate) => candidate.title === title));
      const { sidHash, sids } = tune;
      tunes[sidHash] = {
        sidHash,
        bytes: new Uint8Array([TUNES.indexOf(tune)]),
        title,
        fileName: `${sidHash}.sid`,
        sids,
        fm: false,
      };
      const at = { track, row };
      const clip = {
        id: newId(),
        tune: { sidHash, subtune: 1 },
        voices: ALL_VOICES,
        ratio: null,
        name: title,
        color: color ?? must(findTrack(arranged, track)).track.color,
      };
      arranged = landClips(arranged, [{ clip, at }]);
      return at;
    },
    fold(track: TrackId): void {
      arranged = foldTrack(arranged, track, true);
    },
    set(bpm: number, launchWait: LaunchWait = NEW_PLAYED.launchWait): SetDocument {
      return {
        version: SET_VERSION,
        arranged,
        played: { ...NEW_PLAYED, bpm, launchWait },
        tunes,
      };
    },
  };
}

/** Two devices, a deck each, and nothing placed. */
export function fresh(): ScriptedSet {
  const s = sketch();
  const devices = DEVICE_NAMES.slice(0, 2).map(device);
  for (const on of devices) s.track(s.deck(on));
  return {
    set: s.set(120),
    devices,
    missing: [],
    playing: [],
    waiting: [],
    lead: null,
    cursor: null,
  };
}

/** Two decks playing, a third tune waiting to take over, and its slot selected. */
export function mix(): ScriptedSet {
  const s = sketch();
  const devices = DEVICE_NAMES.slice(0, 2).map(device);
  const [breadbin, c64c] = devices;
  const a = s.deck(must(breadbin));
  const a1 = s.track(a);
  const a2 = s.track(a);
  const b = s.deck(must(c64c));
  const b1 = s.track(b);
  const b2 = s.track(b);
  const b3 = s.track(b);
  const commando = s.put(a1, 0, 'Commando');
  s.put(a1, 1, 'Monty on the Run');
  s.put(a1, 6, 'Ocean Loader 2');
  s.put(a2, 3, 'Wizball');
  s.put(a2, 4, 'Driller', s.colorOf(a1));
  const cybernoid = s.put(b1, 0, 'Cybernoid');
  const rType = s.put(b2, 1, 'R-Type');
  s.put(b1, 2, 'Zoids', 45);
  s.put(b2, 4, 'Rambo: First Blood Part II');
  s.put(b3, 5, 'The Great Giana Sisters');
  return {
    set: s.set(138, 16),
    devices,
    missing: [],
    playing: [
      { at: commando, seconds: 96, lap: 0 },
      { at: cybernoid, seconds: 142, lap: 1 },
    ],
    waiting: [rType],
    lead: a,
    cursor: { at: 'slot', ...rType },
  };
}

/** Three decks of eight, eight tracks two of them folded, and rows far past the view. */
export function long(): ScriptedSet {
  const s = sketch();
  const devices = DEVICE_NAMES.map(device);
  const decks = devices.slice(0, 3).map((on) => s.deck(on));
  const homes = [0, 1, 0, 0, 2, 1, 1, 2];
  const names = [
    'Hubbard',
    'Galway',
    'Daglish & Gray',
    'Jeroen Tel',
    'Half time',
    'Openers',
    'Track 7',
    'Closers, long ones and leftovers',
  ];
  const tracks = names.map((name, i) => s.track(must(decks[must(homes[i])]), name));
  const playable = TUNES.filter((tune) => tune.sids === 1);
  tracks.forEach((track, i) => {
    for (let row = 0; row < 58; row++) {
      if ((row * 7 + i * 5 + (row >> 2)) % 9 >= 6) continue;
      const tune = must(playable[(row * 11 + i * 17) % playable.length]);
      const other =
        (row * 3 + i) % 8 === 0
          ? must(FACTORY_COLORS[(row + i) % 13]) + 14 * ((row % 3) - 1)
          : undefined;
      s.put(track, row, tune.title, other);
    }
  });
  const at = (i: number, row: number, title: string, seconds: number, lap: number) => ({
    at: s.put(must(tracks[i]), row, title),
    seconds,
    lap,
  });
  const playing = [
    at(0, 4, 'Commando', 61, 2),
    at(1, 23, 'Green Beret', 120, 0),
    at(4, 22, 'Delta', 210, 0),
  ];
  s.fold(must(tracks[3]));
  s.fold(must(tracks[4]));
  return {
    set: s.set(140),
    devices,
    missing: [],
    playing,
    waiting: [],
    lead: must(decks[0]),
    cursor: { at: 'slot', track: must(tracks[1]), row: 24 },
  };
}

/** One deck playing, one with no device and one whose device is not there. */
export function noDevice(): ScriptedSet {
  const s = sketch();
  const devices = DEVICE_NAMES.slice(0, 3).map(device);
  const [breadbin, , sx64] = devices;
  const a = s.deck(must(breadbin));
  const a1 = s.track(a);
  const b = s.track(s.deck(null));
  const c = s.track(s.deck(must(sx64)));
  const lightforce = s.put(a1, 0, 'Lightforce');
  s.put(a1, 1, 'Master of Magic');
  s.put(a1, 2, 'Knucklebusters');
  s.put(b, 0, 'Turbo OutRun');
  s.put(b, 1, 'Crazy Comets');
  s.put(c, 0, 'Sanxion');
  s.put(c, 2, 'Trap');
  return {
    set: s.set(126),
    devices,
    missing: [must(sx64).id],
    playing: [{ at: lightforce, seconds: 40, lap: 0 }],
    waiting: [],
    lead: a,
    cursor: { at: 'track', track: b },
  };
}
