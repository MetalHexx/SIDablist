export type SourceId = string;
export type SourceStatus = 'reading' | 'watching' | 'offline';

export interface SourceInfo {
  readonly id: SourceId;
  readonly kind: 'folder';
  readonly name: string;
  readonly path: string;
  readonly status: SourceStatus;
  readonly read: number;
  readonly total: number;
  /** Places read beneath the source: readable or not, a duplicate once per place. The same figure as its Sources node's count. */
  readonly tunes: number;
}

export type GroupingId =
  'composers' | 'groups' | 'years' | 'covers' | 'bpm' | 'key' | 'length' | 'chip' | 'sources';

/** Browse panel order. */
export const GROUPINGS: readonly GroupingId[] = [
  'composers',
  'groups',
  'years',
  'covers',
  'bpm',
  'key',
  'length',
  'chip',
  'sources',
];

export const GROUPING_LABELS: Readonly<Record<GroupingId, string>> = {
  composers: 'Composers',
  groups: 'Groups',
  years: 'Years',
  covers: 'Covers',
  bpm: 'BPM',
  key: 'Key',
  length: 'Length',
  chip: 'Chip',
  sources: 'Sources',
};

/** The groupings as the Library settings page lays them out. */
export const GROUPING_BLOCKS: readonly (readonly GroupingId[])[] = [
  ['composers', 'groups', 'years', 'covers'],
  ['bpm', 'key', 'length', 'chip'],
  ['sources'],
];

export type ColumnId =
  | 'title'
  | 'composer'
  | 'artist'
  | 'year'
  | 'length'
  | 'bpm'
  | 'key'
  | 'chip'
  | 'clock'
  | 'subtunes'
  | 'sids'
  | 'group'
  | 'folder';

/** Table order and settings order. */
export const COLUMNS: readonly ColumnId[] = [
  'title',
  'composer',
  'artist',
  'year',
  'length',
  'bpm',
  'key',
  'chip',
  'clock',
  'subtunes',
  'sids',
  'group',
  'folder',
];

export const COLUMN_LABELS: Readonly<Record<ColumnId, string>> = {
  title: 'Title',
  composer: 'Composer',
  artist: 'Original artist',
  year: 'Year',
  length: 'Length',
  bpm: 'BPM',
  key: 'Key',
  chip: 'Chip',
  clock: 'Clock',
  subtunes: 'Subtunes',
  sids: 'SIDs',
  group: 'Group',
  folder: 'Folder',
};

/** A grouping, or `all`: the whole collection, which no setting switches off. */
export type NodeGrouping = GroupingId | 'all';

/**
 * A node of the Browse tree. `path` by grouping: `composers`, `groups` and `years` are `[value]`;
 * `covers` is `[artist]` or `[artist, song]`; `bpm` is `[bucket]` (`'<80'`, `'80'`, `'90'` ... `'150'`,
 * `'160+'`); `key` is `[camelot]`; `length` is `[bucket]` (`'<0:30'`, `'0:30'`, `'2:00'`, `'>5:00'`);
 * `chip` is `['6581' | '8580' | '2' | '3' | '4+' | 'fm']`; `sources` is `[sourceId, ...folder names]`.
 * A grouping root has an empty path, and `all` has no other.
 */
export interface NodeRef {
  readonly grouping: NodeGrouping;
  readonly path: readonly string[];
}

/** Every tune once. `tree(null)` lists it first. */
export const ALL_NODE: NodeRef = { grouping: 'all', path: [] };
export const ALL_LABEL = 'All';

export interface TreeNodeInfo {
  readonly ref: NodeRef;
  readonly label: string;
  readonly count: number;
  readonly hasChildren: boolean;
  readonly offline: boolean;
}

export type SortDirection = 'ascending' | 'descending';

export interface RowSort {
  readonly column: ColumnId;
  readonly direction: SortDirection;
}

export interface RowsQuery {
  readonly node: NodeRef;
  /** What is typed, as typed. Null, or text `parseSearch` reads as null, is browsing. */
  readonly search: string | null;
  /** Null is best match. Only a search has one: browsing with null is not a rows query. */
  readonly sort: RowSort | null;
  readonly offset: number;
  readonly limit: number;
}

export interface FileRow {
  /** Unique in a result: `sidHash` under All and the groupings, `${place}` under Sources. */
  readonly rowKey: string;
  readonly sidHash: string;
  readonly place: number;
  readonly fileName: string;
  /** The header title, else the file name. */
  readonly title: string;
  readonly composer: string;
  readonly artist: string;
  readonly year: string;
  readonly group: string;
  readonly folder: string;
  /** The start subtune's. */
  readonly lengthMs: number | null;
  readonly bpm: number | null;
  readonly musicalKey: string | null;
  readonly chipModel: '6581' | '8580' | 'any' | null;
  readonly clock: 'pal' | 'ntsc' | 'any' | null;
  readonly subtunes: number;
  readonly startSubtune: number;
  readonly sids: number;
  readonly fm: boolean;
  readonly readable: boolean;
}

export interface RowsPage {
  readonly total: number;
  readonly rows: readonly FileRow[];
  /** No tune has every plain word, so these have some of them. False when browsing. */
  readonly partial: boolean;
}

export interface SubtuneRow {
  readonly subtune: number;
  readonly title: string;
  readonly artist: string;
  readonly lengthMs: number | null;
  readonly bpm: number | null;
  readonly musicalKey: string | null;
}

export interface TuneSelection {
  readonly sidHash: string;
  /** `null` is the file, which plays its start subtune. */
  readonly subtune: number | null;
  /** The file's start subtune, from 1. */
  readonly startSubtune: number;
  readonly title: string;
  readonly fileTitle: string;
  readonly fileName: string;
  readonly subtunes: number;
  readonly sids: number;
  readonly fm: boolean;
  readonly readable: boolean;
}

export interface LibrarySettings {
  readonly groupings: Readonly<Record<GroupingId, boolean>>;
  readonly columns: Readonly<Record<ColumnId, boolean>>;
}
