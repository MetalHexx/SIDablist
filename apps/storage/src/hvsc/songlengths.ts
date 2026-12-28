import { linesOf } from './lines.js';

/** What `Songlengths.md5` says of one file. */
export interface SonglengthEntry {
  /** Lowercase hex MD5. */
  readonly md5: string;
  /** The HVSC path from the `; /path.sid` line before it, or `''` when there was none. */
  readonly path: string;
  /** One length in milliseconds per subtune, in order. */
  readonly lengthsMs: readonly number[];
}

const LENGTH = /^(\d+):(\d{1,2})(?:\.(\d{1,3}))?(?:\([A-Za-z]\))?$/;
const ENTRY = /^([0-9a-fA-F]{32})=(.*)$/;
const PATH_COMMENT = /^;\s*(\/.*?)\s*$/;

/** `m:ss`, `m:ss.SSS`, either with an `(X)` attribute suffix, as milliseconds; `null` when it is neither. */
export function parseLength(token: string): number | null {
  const found = LENGTH.exec(token);
  if (!found) return null;
  const fraction = found[3] === undefined ? 0 : Number(found[3].padEnd(3, '0'));
  return Number(found[1]) * 60_000 + Number(found[2]) * 1000 + fraction;
}

/**
 * The entries of a `Songlengths.md5` text, in file order. A line that is not a section header, a
 * `; /path` comment or `<md5>=<lengths>` with every length readable is passed over.
 */
export function* parseSonglengths(text: string): Generator<SonglengthEntry> {
  let path = '';
  for (const line of linesOf(text)) {
    const comment = PATH_COMMENT.exec(line);
    if (comment) {
      path = comment[1]!;
      continue;
    }
    const entry = ENTRY.exec(line);
    if (!entry) continue;
    const entryPath = path;
    path = '';
    const lengths = entry[2]!.trim().split(/\s+/).filter(Boolean).map(parseLength);
    if (lengths.length === 0 || lengths.includes(null)) continue;
    yield { md5: entry[1]!.toLowerCase(), path: entryPath, lengthsMs: lengths as number[] };
  }
}
