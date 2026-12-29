/** The groupings the collection index keeps, in the order the tree shows them. */
export const GROUPINGS = [
  'composers',
  'groups',
  'years',
  'covers',
  'bpm',
  'key',
  'length',
  'chip',
  'sources',
] as const;

export type Grouping = (typeof GROUPINGS)[number];

/** One level of a node's path: `value` is the id the UI echoes back, `label` is what the tree shows. */
export interface PathStep {
  readonly value: string;
  readonly label: string;
}

/** A node's path from its grouping's root, ancestors first. Membership of a leaf includes its ancestors. */
export interface NodePath {
  readonly grouping: Grouping;
  readonly steps: readonly PathStep[];
}

/** What the membership rules read of one tune. Gathered by the index store; no rule touches storage. */
export interface TuneFacts {
  readonly title: string;
  readonly composer: string;
  readonly released: string;
  readonly clock: string | null;
  readonly songs: number | null;
  readonly startSong: number;
  readonly chipModel: string | null;
  readonly sidCount: number | null;
  readonly fm: boolean;
  /** Every subtune's STIL AUTHOR, empty where there is none. */
  readonly stilAuthors: readonly string[];
  /** Every cover of every subtune, in subtune then position order. */
  readonly covers: readonly {
    readonly subtune: number;
    readonly artist: string;
    readonly song: string;
  }[];
  /** Derived BPM and key of each scanned subtune. */
  readonly scans: readonly {
    readonly subtune: number;
    readonly bpm: number | null;
    readonly camelot: string | null;
  }[];
  /** Per subtune, in ms. */
  readonly lengthsMs: ReadonlyMap<number, number | null>;
  /** Source name plus the relative folder of the tune's first place, or '' without a place. */
  readonly folder: string;
  /** The `folders` row of the tune's first place, or null without a place. */
  readonly folderId: number | null;
  /** The file name of the tune's first place, or '' without a place. */
  readonly fileName: string;
}

/**
 * The values `tunes` keeps for sorting; text is lower-cased so ordering ignores case. A composer or
 * artist that is not `known` is ''. A tune with no known header title sorts its title by the file
 * name.
 */
export interface SortKeys {
  readonly title: string;
  readonly composer: string;
  readonly artist: string;
  readonly year: string;
  readonly group: string;
  readonly folder: string;
  readonly length: number | null;
  readonly bpm: number | null;
  readonly key: number | null;
  readonly chip: string;
  readonly clock: string;
  readonly subtunes: number | null;
  readonly sids: number | null;
  /** The nodes the tune is in that have a bit, as the sum of their bits; see `memberBit`. */
  readonly members: number;
  /** The `folders` row of the tune's first place: the folder its place is under, for Sources. */
  readonly folderId: number | null;
}

const UNKNOWN = '<?>';

/** `text` trimmed, or null when it says nothing: blank, or `<?>`, HVSC's mark for not known. */
export const known = (text: string): string | null => {
  const trimmed = text.trim();
  return trimmed === '' || trimmed === UNKNOWN ? null : trimmed;
};

const YEAR_TOKEN = /^[0-9?]{4}$/;

/** The leading token of a release when it has the shape of a year (`198?` included), else ''. */
export function yearText(released: string): string {
  const token = released.trim().split(/\s+/, 1)[0] ?? '';
  return YEAR_TOKEN.test(token) ? token : '';
}

/** The release after its leading year token; the whole release when it has none. */
export function groupOf(released: string): string | null {
  const text = released.trim();
  const token = yearText(text);
  return known(token === '' ? text : text.slice(token.length));
}

/** The year, only when the leading token is four digits. */
export function yearOf(released: string): string | null {
  const token = yearText(released);
  return /^\d{4}$/.test(token) ? token : null;
}

export function bpmBucket(bpm: number): PathStep {
  if (bpm < 80) return { value: '<80', label: 'Under 80' };
  if (bpm >= 160) return { value: '160+', label: '160 and over' };
  const low = Math.floor(bpm / 10) * 10;
  return { value: String(low), label: `${low}–${low + 9}` };
}

/** Null when the tune has no length: it is in no length node. */
export function lengthBucket(lengthMs: number | null): PathStep | null {
  if (lengthMs === null) return null;
  if (lengthMs < 30_000) return { value: '<0:30', label: 'Under 0:30' };
  if (lengthMs < 120_000) return { value: '0:30', label: '0:30–2:00' };
  if (lengthMs < 300_000) return { value: '2:00', label: '2:00–5:00' };
  return { value: '>5:00', label: 'Over 5:00' };
}

const CHIP_LABELS: Readonly<Record<string, string>> = {
  '6581': '6581',
  '8580': '8580',
  '2': '2 SIDs',
  '3': '3 SIDs',
  '4+': '4 SIDs or more',
  fm: 'FM',
};

const chipStep = (value: string): PathStep => ({ value, label: CHIP_LABELS[value] ?? value });

function chipSteps(facts: TuneFacts): PathStep[] {
  const steps: PathStep[] = [];
  const count = facts.sidCount ?? 0;
  if (count === 1) {
    if (facts.chipModel === 'mos6581' || facts.chipModel === 'any') steps.push(chipStep('6581'));
    if (facts.chipModel === 'mos8580' || facts.chipModel === 'any') steps.push(chipStep('8580'));
  } else if (count === 2 || count === 3) {
    steps.push(chipStep(String(count)));
  } else if (count >= 4) {
    steps.push(chipStep('4+'));
  }
  if (facts.fm) steps.push(chipStep('fm'));
  return steps;
}

/**
 * The leaf paths a tune belongs under in every grouping but Sources (which is membership of places,
 * not tunes). Each tune is also a member of every ancestor of these paths.
 */
export function membershipOf(facts: TuneFacts): NodePath[] {
  const paths = new Map<string, NodePath>();
  const add = (grouping: Grouping, ...steps: PathStep[]): void => {
    const key = `${grouping}\0${steps.map((step) => step.value).join('\0')}`;
    if (!paths.has(key)) paths.set(key, { grouping, steps });
  };
  const plain = (value: string): PathStep => ({ value, label: value });

  for (const name of [facts.composer, ...facts.stilAuthors]) {
    const composer = known(name);
    if (composer !== null) add('composers', plain(composer));
  }

  const group = groupOf(facts.released);
  if (group !== null) add('groups', plain(group));

  const year = yearOf(facts.released);
  if (year !== null) add('years', plain(year));

  for (const cover of facts.covers) {
    const artist = known(cover.artist);
    if (artist === null) continue;
    add('covers', plain(artist));
    const song = known(cover.song);
    if (song !== null) add('covers', plain(artist), { value: song.toLowerCase(), label: song });
  }

  for (const scan of facts.scans) {
    if (scan.bpm !== null) add('bpm', bpmBucket(scan.bpm));
    if (scan.camelot !== null) add('key', plain(scan.camelot));
  }

  const length = lengthBucket(facts.lengthsMs.get(facts.startSong) ?? null);
  if (length !== null) add('length', length);

  for (const step of chipSteps(facts)) add('chip', step);

  return [...paths.values()];
}

/** The fixed order of the buckets of the groupings that have only buckets. */
export const BUCKET_ORDER: Readonly<Partial<Record<Grouping, readonly string[]>>> = {
  bpm: ['<80', '80', '90', '100', '110', '120', '130', '140', '150', '160+'],
  key: Array.from(
    { length: 24 },
    (_, index) => `${Math.floor(index / 2) + 1}${index % 2 === 0 ? 'A' : 'B'}`,
  ),
  length: ['<0:30', '0:30', '2:00', '>5:00'],
  chip: ['6581', '8580', '2', '3', '4+', 'fm'],
};

/**
 * The nodes whose membership is also kept as a bit of `tunes.sk_members`: each grouping's root, then
 * each bucket of BPM, key, length and chip. A page of one of them is read off the sort index by
 * testing the bit, with no look at the member table. 52 bits: the sum of them is still an exact number.
 */
export const MEMBER_NODES: readonly {
  readonly grouping: Grouping;
  /** The bucket id, or null for the grouping's root. */
  readonly value: string | null;
  readonly bit: number;
}[] = [
  ...GROUPINGS.filter((grouping) => grouping !== 'sources').map((grouping) => ({
    grouping,
    value: null,
  })),
  ...(['bpm', 'key', 'length', 'chip'] as const).flatMap((grouping) =>
    BUCKET_ORDER[grouping]!.map((value) => ({ grouping, value })),
  ),
].map((node, index) => ({ ...node, bit: 2 ** index }));

const BITS: ReadonlyMap<string, number> = new Map(
  MEMBER_NODES.map(({ grouping, value, bit }) => [`${grouping}\0${value ?? ''}`, bit]),
);

/** The bit of the node at `path` in `grouping` (a root when it is empty), or null when it has none. */
export function memberBit(grouping: Grouping, path: readonly string[]): number | null {
  return path.length > 1 ? null : (BITS.get(`${grouping}\0${path[0] ?? ''}`) ?? null);
}

function memberBits(paths: readonly NodePath[]): number {
  const bits = new Set<number>();
  for (const { grouping, steps } of paths) {
    const bucket = steps.length === 1 ? memberBit(grouping, [steps[0]!.value]) : null;
    for (const bit of [memberBit(grouping, []), bucket]) if (bit !== null) bits.add(bit);
  }
  let sum = 0;
  for (const bit of bits) sum += bit;
  return sum;
}

/** Camelot order: 1A, 1B, 2A, … 12B. Null for anything that is not a Camelot key. */
export function camelotRank(camelot: string | null): number | null {
  const match = /^(\d{1,2})([AB])$/i.exec(camelot ?? '');
  if (match === null) return null;
  return Number(match[1]) * 2 + (match[2]!.toUpperCase() === 'B' ? 1 : 0);
}

/** Text as a sort key holds it. */
export const sortText = (text: string): string => text.trim().toLowerCase();

/**
 * `covers`, given in subtune then position order, with the start subtune's moved to the front: the
 * order a file's artists are listed in, and the first known one of which it sorts by.
 */
export const startFirst = <T extends { readonly subtune: number }>(
  covers: readonly T[],
  startSong: number,
): T[] =>
  [...covers].sort((a, b) => Number(b.subtune === startSong) - Number(a.subtune === startSong));

/** `paths` is `membershipOf(facts)`, when the caller has it already. */
export function sortKeysOf(
  facts: TuneFacts,
  paths: readonly NodePath[] = membershipOf(facts),
): SortKeys {
  const artist = startFirst(facts.covers, facts.startSong).find(
    (cover) => known(cover.artist) !== null,
  )?.artist;
  const start = facts.scans.find((scan) => scan.subtune === facts.startSong);
  return {
    title: sortText(known(facts.title) ?? facts.fileName),
    composer: sortText(known(facts.composer) ?? ''),
    artist: sortText(artist ?? ''),
    year: yearText(facts.released),
    group: sortText(groupOf(facts.released) ?? ''),
    folder: sortText(facts.folder),
    length: facts.lengthsMs.get(facts.startSong) ?? null,
    bpm: start?.bpm ?? null,
    key: camelotRank(start?.camelot ?? null),
    chip: facts.chipModel ?? '',
    clock: facts.clock ?? '',
    subtunes: facts.songs,
    sids: facts.sidCount,
    members: memberBits(paths),
    folderId: facts.folderId,
  };
}
