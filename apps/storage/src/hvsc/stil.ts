import { linesOf } from './lines.js';

/** One TITLE with its ARTIST: a tune another tune quotes. */
export interface StilCover {
  readonly song: string;
  readonly album: string | null;
  /** `m:ss` or `m:ss-m:ss`, where in the tune the cover plays. */
  readonly timestamp: string | null;
  readonly artist: string;
}

export interface StilSubtune {
  /** 1-based; 0 holds the fields that sit before any `(#n)`, which belong to the whole file. */
  readonly subtune: number;
  readonly author: string | null;
  readonly name: string | null;
  readonly comment: string | null;
  /** A medley is several, in the order the entry lists them. */
  readonly covers: readonly StilCover[];
}

/** One STIL entry. A `path` ending in `/` is a folder's, and carries a folder-wide comment only. */
export interface StilEntry {
  readonly path: string;
  readonly subtunes: readonly StilSubtune[];
}

interface Draft {
  author: string | null;
  name: string | null;
  comment: string | null;
  covers: {
    song: string;
    album: string | null;
    timestamp: string | null;
    artist: string;
    hasArtist: boolean;
  }[];
}

type Field = 'NAME' | 'AUTHOR' | 'TITLE' | 'ARTIST' | 'COMMENT';

const FIELDS: ReadonlySet<string> = new Set<Field>([
  'NAME',
  'AUTHOR',
  'TITLE',
  'ARTIST',
  'COMMENT',
]);
const FIELD_LINE = /^\s*([A-Za-z]+):\s?(.*)$/;
const SUBTUNE_LINE = /^\(#(\d+)\)$/;
const CONTINUATION = '         ';
const TIMESTAMP = /\s*\((\d+:\d{2}(?:-\d+:\d{2})?)\)$/;
const ALBUM = /^(.*?)\s*\[from (.+)\]$/;

/** `song [from album] (m:ss)`: the album and the timestamp are optional, and the song may hold parentheses. */
export function parseTitle(text: string): {
  song: string;
  album: string | null;
  timestamp: string | null;
} {
  let rest = text.trim();
  let timestamp: string | null = null;
  const stamped = TIMESTAMP.exec(rest);
  if (stamped) {
    timestamp = stamped[1]!;
    rest = rest.slice(0, stamped.index).trim();
  }
  const albumed = ALBUM.exec(rest);
  if (albumed) return { song: albumed[1]!.trim(), album: albumed[2]!.trim(), timestamp };
  return { song: rest, album: null, timestamp };
}

const newDraft = (): Draft => ({ author: null, name: null, comment: null, covers: [] });
const hasData = (draft: Draft): boolean =>
  draft.author !== null || draft.name !== null || draft.comment !== null || draft.covers.length > 0;

/**
 * The entries of a STIL text, in file order, per `STIL.faq` sections 4 to 4.4. Lines starting `#`
 * are comments, a blank line ends an entry, and a field it does not know is passed over with its
 * continuation lines. The text is expected decoded already; this never throws.
 */
export function* parseStil(text: string): Generator<StilEntry> {
  let path = null as string | null;
  let drafts = new Map<number, Draft>();
  let current: Draft = newDraft();
  let field = null as Field | null;
  let titleText = '';

  const open = (next: string): void => {
    path = next;
    drafts = new Map();
    current = newDraft();
    drafts.set(0, current);
    field = null;
  };
  const finish = (): StilEntry | null => {
    if (path === null) return null;
    const subtunes: StilSubtune[] = [...drafts]
      .filter(([, draft]) => hasData(draft))
      .sort(([a], [b]) => a - b)
      .map(([subtune, draft]) => ({
        subtune,
        author: draft.author,
        name: draft.name,
        comment: draft.comment,
        covers: draft.covers.map(({ song, album, timestamp, artist }) => ({
          song,
          album,
          timestamp,
          artist,
        })),
      }));
    const entry = subtunes.length > 0 ? { path, subtunes } : null;
    path = null;
    field = null;
    return entry;
  };
  const lastCover = () => current.covers[current.covers.length - 1];

  const start = (name: Field, value: string): void => {
    field = name;
    switch (name) {
      case 'NAME':
        current.name = value;
        break;
      case 'AUTHOR':
        current.author = value;
        break;
      case 'COMMENT':
        current.comment = current.comment === null ? value : `${current.comment}\n${value}`;
        break;
      case 'TITLE':
        titleText = value;
        current.covers.push({ ...parseTitle(value), artist: '', hasArtist: false });
        break;
      case 'ARTIST': {
        const cover = lastCover();
        if (cover && !cover.hasArtist) {
          cover.artist = value;
          cover.hasArtist = true;
        } else {
          current.covers.push({
            song: '',
            album: null,
            timestamp: null,
            artist: value,
            hasArtist: true,
          });
        }
        break;
      }
    }
  };
  const extend = (name: Field, value: string): void => {
    const cover = lastCover();
    switch (name) {
      case 'NAME':
        current.name = `${current.name ?? ''} ${value}`.trim();
        break;
      case 'AUTHOR':
        current.author = `${current.author ?? ''} ${value}`.trim();
        break;
      case 'COMMENT':
        current.comment = `${current.comment ?? ''} ${value}`.trim();
        break;
      case 'TITLE':
        titleText = `${titleText} ${value}`;
        if (cover) Object.assign(cover, parseTitle(titleText));
        break;
      case 'ARTIST':
        if (cover) cover.artist = `${cover.artist} ${value}`.trim();
        break;
    }
  };

  for (const line of linesOf(text)) {
    if (line.startsWith('#')) continue;
    if (line.trim() === '') {
      const done = finish();
      if (done) yield done;
      continue;
    }
    if (line.startsWith('/')) {
      const done = finish();
      if (done) yield done;
      open(line.trim());
      continue;
    }
    if (path === null) continue;
    const subtune = line.startsWith('(') ? SUBTUNE_LINE.exec(line.trim()) : null;
    if (subtune) {
      const number = Number(subtune[1]);
      current = drafts.get(number) ?? newDraft();
      drafts.set(number, current);
      field = null;
      continue;
    }
    if (line.startsWith(CONTINUATION)) {
      if (field) extend(field, line.trim());
      continue;
    }
    const found = FIELD_LINE.exec(line);
    const name = found?.[1]!.toUpperCase();
    if (found && name !== undefined && FIELDS.has(name)) {
      start(name as Field, found[2]!.trim());
    } else {
      field = null;
    }
  }
  const last = finish();
  if (last) yield last;
}
