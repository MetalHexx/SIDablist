import type { DatabaseSync } from 'node:sqlite';
import {
  membershipOf,
  sortKeysOf,
  type Grouping,
  type NodePath,
  type PathStep,
  type SortKeys,
  type TuneFacts,
} from './groupings.js';

export interface IndexStore {
  /**
   * Recomputes each tune's membership in every node and its sort keys, and diffs them against what
   * is stored: members are added or removed and each node's count moves with them, a node whose count
   * reaches 0 goes. Runs inside the caller's transaction and does not begin or commit one; a hash
   * with no tune row loses all its membership.
   */
  reindex(hashes: readonly string[]): void;
  /** Drops every node and member, for when every tune goes at once. Also in the caller's transaction. */
  clear(): void;
}

/** The parent of a grouping's top-level nodes. */
export const TOP_LEVEL = 0;
/**
 * The parent of a grouping's root node (value ''), which every tune the grouping holds is a member
 * of, so a grouping's whole membership is one node to count and to page through. Sources has none.
 */
export const GROUPING_ROOT = -1;

const text = (value: unknown): string => String(value ?? '');
const maybeNumber = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

/** Keeps the index nodes, who is under them, and each node's count, on `db`. */
export function createIndexStore(db: DatabaseSync): IndexStore {
  const selectNode = db.prepare(
    'SELECT id FROM index_nodes WHERE grouping = ? AND parent = ? AND value = ?',
  );
  const insertNode = db.prepare(
    'INSERT INTO index_nodes (grouping, parent, value, label, count) VALUES (?, ?, ?, ?, 0)',
  );
  const insertRoot = db.prepare(
    "INSERT INTO index_nodes (grouping, parent, value, label, count) VALUES (?, ?, '', '', 0)",
  );
  const addToCount = db.prepare('UPDATE index_nodes SET count = count + ? WHERE id = ?');
  const dropEmptyNode = db.prepare('DELETE FROM index_nodes WHERE id = ? AND count <= 0');
  const selectMembers = db.prepare('SELECT node, place FROM index_members WHERE sid_hash = ?');
  const insertMember = db.prepare(
    'INSERT INTO index_members (node, sid_hash, place) VALUES (?, ?, ?)',
  );
  const deleteMember = db.prepare(
    'DELETE FROM index_members WHERE node = ? AND sid_hash = ? AND place = ?',
  );

  const selectTune = db.prepare('SELECT * FROM tunes WHERE sid_hash = ?');
  const selectSubtunes = db.prepare(
    'SELECT subtune, length_ms, stil_composer FROM subtunes WHERE sid_hash = ? ORDER BY subtune',
  );
  const selectCovers = db.prepare(
    'SELECT subtune, song, artist FROM subtune_covers WHERE sid_hash = ? ORDER BY subtune, position',
  );
  const selectScans = db.prepare(
    'SELECT subtune, bpm, camelot FROM scan_records WHERE sid_hash = ? ORDER BY subtune',
  );
  const selectPlaces = db.prepare(
    `SELECT places.id AS id, places.path AS path, places.source AS source, sources.name AS name,
       places.folder AS folder_id, places.file_name AS file_name
     FROM places JOIN sources ON sources.id = places.source
     WHERE places.sid_hash = ? AND places.read_state = 'read' ORDER BY places.id`,
  );
  const updateSortKeys = db.prepare(
    `UPDATE tunes SET sk_title = ?, sk_composer = ?, sk_artist = ?, sk_year = ?, sk_group = ?,
       sk_folder = ?, sk_length = ?, sk_bpm = ?, sk_key = ?, sk_chip = ?, sk_clock = ?,
       sk_subtunes = ?, sk_sids = ?, sk_members = ?, sk_folder_id = ? WHERE sid_hash = ?`,
  );

  /** The id of the node at the end of `steps`, creating it and any ancestors that are missing. */
  function ensurePath(grouping: Grouping, steps: readonly PathStep[], chain: number[]): void {
    let parent = TOP_LEVEL;
    for (const step of steps) {
      const found = selectNode.get(grouping, parent, step.value);
      parent =
        found === undefined
          ? Number(insertNode.run(grouping, parent, step.value, step.label).lastInsertRowid)
          : Number(found['id']);
      chain.push(parent);
    }
  }

  function ensureGroupingRoot(grouping: Grouping): number {
    const found = selectNode.get(grouping, GROUPING_ROOT, '');
    return found === undefined
      ? Number(insertRoot.run(grouping, GROUPING_ROOT).lastInsertRowid)
      : Number(found['id']);
  }

  function factsOf(hash: string, tune: Record<string, unknown>): TuneFacts {
    const subtunes = selectSubtunes.all(hash);
    const places = selectPlaces.all(hash);
    const first = places[0];
    const folderPath =
      first === undefined ? '' : text(first['path']).split('/').slice(0, -1).join('/');
    return {
      // An unreadable tune's stored title is the name of a file that may be gone by now.
      title: Number(tune['readable']) === 1 ? text(tune['title']) : '',
      composer: text(tune['composer']),
      released: text(tune['released']),
      clock: tune['clock'] === null ? null : text(tune['clock']),
      songs: maybeNumber(tune['songs']),
      startSong: Number(tune['start_song'] ?? 1),
      chipModel: tune['chip_model'] === null ? null : text(tune['chip_model']),
      sidCount: maybeNumber(tune['sid_count']),
      fm: Number(tune['fm']) === 1,
      stilAuthors: subtunes.flatMap((row) =>
        row['stil_composer'] === null ? [] : [text(row['stil_composer'])],
      ),
      covers: selectCovers.all(hash).map((row) => ({
        subtune: Number(row['subtune']),
        artist: text(row['artist']),
        song: text(row['song']),
      })),
      scans: selectScans.all(hash).map((row) => ({
        subtune: Number(row['subtune']),
        bpm: maybeNumber(row['bpm']),
        camelot: row['camelot'] === null ? null : text(row['camelot']),
      })),
      lengthsMs: new Map(
        subtunes.map((row) => [Number(row['subtune']), maybeNumber(row['length_ms'])]),
      ),
      folder:
        first === undefined
          ? ''
          : `${text(first['name'])}${folderPath === '' ? '' : `/${folderPath}`}`,
      folderId: first === undefined ? null : Number(first['folder_id']),
      fileName: first === undefined ? '' : text(first['file_name']),
    };
  }

  /** Every `(node, place)` the hash belongs under, ancestors included. Place 0 is a tune's own. */
  function desiredMembers(
    hash: string,
    tune: Record<string, unknown> | undefined,
  ): Map<string, [number, number]> {
    const wanted = new Map<string, [number, number]>();
    const want = (node: number, place: number): void => {
      wanted.set(`${node}:${place}`, [node, place]);
    };
    if (tune !== undefined) {
      const facts = factsOf(hash, tune);
      const paths: NodePath[] = membershipOf(facts);
      const groupings = new Set<Grouping>();
      for (const path of paths) {
        const chain: number[] = [];
        ensurePath(path.grouping, path.steps, chain);
        for (const node of chain) want(node, 0);
        groupings.add(path.grouping);
      }
      for (const grouping of groupings) want(ensureGroupingRoot(grouping), 0);
      const keys = sortKeysOf(facts, paths);
      const stored: Record<keyof SortKeys, unknown> = {
        title: tune['sk_title'],
        composer: tune['sk_composer'],
        artist: tune['sk_artist'],
        year: tune['sk_year'],
        group: tune['sk_group'],
        folder: tune['sk_folder'],
        length: tune['sk_length'],
        bpm: tune['sk_bpm'],
        key: tune['sk_key'],
        chip: tune['sk_chip'],
        clock: tune['sk_clock'],
        subtunes: tune['sk_subtunes'],
        sids: tune['sk_sids'],
        members: tune['sk_members'],
        folderId: tune['sk_folder_id'],
      };
      // Each key is in two indexes, so a write that changes nothing is not free.
      if ((Object.keys(stored) as (keyof SortKeys)[]).some((key) => stored[key] !== keys[key])) {
        updateSortKeys.run(
          keys.title,
          keys.composer,
          keys.artist,
          keys.year,
          keys.group,
          keys.folder,
          keys.length,
          keys.bpm,
          keys.key,
          keys.chip,
          keys.clock,
          keys.subtunes,
          keys.sids,
          keys.members,
          keys.folderId,
          hash,
        );
      }
    }
    for (const place of selectPlaces.all(hash)) {
      const folders = text(place['path']).split('/').slice(0, -1);
      const steps: PathStep[] = [
        { value: text(place['source']), label: text(place['name']) },
        ...folders.map((name) => ({ value: name, label: name })),
      ];
      const chain: number[] = [];
      ensurePath('sources', steps, chain);
      for (const node of chain) want(node, Number(place['id']));
    }
    return wanted;
  }

  function reindexOne(hash: string): void {
    const tune = selectTune.get(hash);
    const wanted = desiredMembers(hash, tune);
    const emptied: number[] = [];
    for (const row of selectMembers.all(hash)) {
      const node = Number(row['node']);
      const place = Number(row['place']);
      if (wanted.delete(`${node}:${place}`)) continue;
      deleteMember.run(node, hash, place);
      addToCount.run(-1, node);
      emptied.push(node);
    }
    for (const [node, place] of wanted.values()) {
      insertMember.run(node, hash, place);
      addToCount.run(1, node);
    }
    for (const node of emptied) dropEmptyNode.run(node);
  }

  return {
    reindex(hashes) {
      for (const hash of hashes) reindexOne(hash);
    },

    clear() {
      db.exec('DELETE FROM index_members; DELETE FROM index_nodes');
    },
  };
}
