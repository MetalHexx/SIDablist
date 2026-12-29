import { lstat } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';

const SECTIONS = ['DEMOS', 'GAMES', 'MUSICIANS'] as const;
const DOCUMENTS = 'DOCUMENTS';
const STIL = 'STIL.txt';
const SONGLENGTHS = 'Songlengths.md5';
const RELEASE = 'HVSC.txt';

/** An HVSC root found on this machine, and how a source's relative paths map into it. */
export interface HvscRoot {
  /** The root's folder. */
  readonly dir: string;
  readonly stilFile: string;
  readonly songlengthsFile: string;
  /** `HVSC.txt`, or `null` when the root has none. */
  readonly releaseFile: string | null;
  /**
   * A source place at `strip/rest` (any place, when `strip` is empty) is at `/` + `add` + `/rest`
   * in HVSC. A root beneath the source has an empty `add`, and one the source sits inside has an
   * empty `strip`.
   */
  readonly strip: string;
  readonly add: string;
}

async function isKind(path: string, kind: 'file' | 'directory'): Promise<boolean> {
  try {
    const info = await lstat(path);
    return kind === 'file' ? info.isFile() : info.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Whether `dir` is an HVSC root: `DOCUMENTS/STIL.txt` and `DOCUMENTS/Songlengths.md5` beside at
 * least one of `DEMOS`, `GAMES` and `MUSICIANS`. The folder's own name counts for nothing. Looks at
 * those entries and nothing else, and follows no symlink to a document.
 */
async function probe(dir: string): Promise<Omit<HvscRoot, 'strip' | 'add'> | null> {
  const documents = join(dir, DOCUMENTS);
  const stilFile = join(documents, STIL);
  const songlengthsFile = join(documents, SONGLENGTHS);
  if (!(await isKind(stilFile, 'file')) || !(await isKind(songlengthsFile, 'file'))) return null;
  let hasSection = false;
  for (const section of SECTIONS) {
    if (await isKind(join(dir, section), 'directory')) {
      hasSection = true;
      break;
    }
  }
  if (!hasSection) return null;
  const releaseFile = join(documents, RELEASE);
  return {
    dir,
    stilFile,
    songlengthsFile,
    releaseFile: (await isKind(releaseFile, 'file')) ? releaseFile : null,
  };
}

/**
 * The HVSC roots at or beneath a source's folder, from the folders its walk visited (relative to
 * the source, `/`-separated, the root itself left out). Only a folder that has a `DOCUMENTS` and a
 * section among the visited ones is looked into.
 */
export async function findRootsBeneath(
  sourceDir: string,
  folders: ReadonlySet<string>,
): Promise<HvscRoot[]> {
  const found: HvscRoot[] = [];
  const candidates = ['', ...folders];
  for (const candidate of candidates) {
    const at = (name: string): string => (candidate === '' ? name : `${candidate}/${name}`);
    if (!folders.has(at(DOCUMENTS)) || !SECTIONS.some((section) => folders.has(at(section)))) {
      continue;
    }
    const root = await probe(
      candidate === '' ? sourceDir : join(sourceDir, ...candidate.split('/')),
    );
    if (root) found.push({ ...root, strip: candidate, add: '' });
  }
  return found;
}

/**
 * The HVSC root a source sits inside, nearest ancestor first, or none. The source's own folder is
 * not an ancestor of itself: `findRootsBeneath` covers a source that is a root.
 */
export async function findRootAbove(sourceDir: string): Promise<HvscRoot | null> {
  for (let dir = dirname(sourceDir); dir !== sourceDir; dir = dirname(dir)) {
    const root = await probe(dir);
    if (root) {
      return { ...root, strip: '', add: relative(dir, sourceDir).split(sep).join('/') };
    }
    if (dirname(dir) === dir) break;
  }
  return null;
}
