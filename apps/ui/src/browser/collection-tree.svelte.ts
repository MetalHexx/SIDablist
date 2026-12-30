import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { nodeKey, type NodeGrouping, type NodeRef, type TreeNodeInfo } from '@live-sid/core';

/** One visible row of the Browse tree. `key` is `nodeKey` of the node's ref. */
export interface TreeItem {
  readonly key: string;
  readonly info: TreeNodeInfo;
  readonly level: number;
  readonly parentKey: string | null;
  readonly expanded: boolean;
}

interface TreeEntry {
  readonly key: string;
  readonly info: TreeNodeInfo;
  readonly parentKey: string | null;
}

/** A tree as storage answered it, not yet on screen. */
export interface FetchedTree {
  readonly roots: readonly TreeEntry[];
  readonly children: readonly (readonly [key: string, list: readonly TreeEntry[]])[];
  /** The nodes whose children were held when it was asked for. */
  readonly held: readonly string[];
  /** The nodes that could not be asked about and have no children of this search to keep. */
  readonly failed: readonly string[];
  has(key: string): boolean;
}

export interface CollectionTreeOptions {
  tree(node: NodeRef | null, search: string | null): Promise<readonly TreeNodeInfo[]>;
  /** The search every question carries. */
  search: () => string | null;
  /** Whether a grouping's nodes are listed. Read reactively. All always is. */
  shows: (grouping: Exclude<NodeGrouping, 'all'>) => boolean;
  onerror: (error: unknown) => void;
}

function toEntries(infos: readonly TreeNodeInfo[], parentKey: string | null): readonly TreeEntry[] {
  return infos.map((info) => ({ key: nodeKey(info.ref), info, parentKey }));
}

/** The Browse tree of the collection view: the nodes held, which are open, and how they are asked for. */
export function createCollectionTree(options: CollectionTreeOptions) {
  let roots = $state.raw<readonly TreeEntry[] | null>(null);
  /** The children of each node that was asked about. */
  const kids = new SvelteMap<string, readonly TreeEntry[]>();
  const expanded = new SvelteSet<string>();
  /** Bumps when replies still on their way are to be ignored. */
  let gen = 0;
  const loadingKids = new SvelteSet<string>();
  /** The search each list of children was asked with. */
  const searchOf = new WeakMap<readonly TreeEntry[], string | null>();

  function toChildren(
    infos: readonly TreeNodeInfo[],
    parentKey: string,
    search: string | null,
  ): readonly TreeEntry[] {
    const list = toEntries(infos, parentKey);
    searchOf.set(list, search);
    return list;
  }

  /** Every node held, by its key. */
  const index = $derived.by(() => {
    const entries: Record<string, TreeEntry | undefined> = Object.create(null);
    for (const entry of roots ?? []) entries[entry.key] = entry;
    for (const list of kids.values()) {
      for (const entry of list) entries[entry.key] = entry;
    }
    return entries;
  });

  const items = $derived.by(() => {
    const visible: TreeItem[] = [];
    if (roots === null) return visible;
    const walk = (list: readonly TreeEntry[], level: number, parentKey: string | null) => {
      for (const entry of list) {
        const open = entry.info.hasChildren && expanded.has(entry.key);
        visible.push({ key: entry.key, info: entry.info, level, parentKey, expanded: open });
        const children = open ? kids.get(entry.key) : undefined;
        if (children !== undefined) walk(children, level + 1, entry.key);
      }
    };
    walk(
      roots.filter(({ info }) => info.ref.grouping === 'all' || options.shows(info.ref.grouping)),
      0,
      null,
    );
    return visible;
  });

  async function loadKids(key: string) {
    const entry = index[key];
    if (entry === undefined || loadingKids.has(key)) return;
    const asked = gen;
    const search = options.search();
    loadingKids.add(key);
    try {
      const infos = await options.tree(entry.info.ref, search);
      if (asked !== gen || index[key] === undefined) return;
      kids.set(key, toChildren(infos, key, search));
    } catch (error) {
      if (asked !== gen) return;
      expanded.delete(key);
      // What is left from before may be of another search.
      kids.delete(key);
      options.onerror(error);
    } finally {
      if (asked === gen) loadingKids.delete(key);
    }
  }

  function toggle(key: string, open: boolean) {
    if (!open) {
      expanded.delete(key);
      return;
    }
    const entry = index[key];
    if (entry === undefined || !entry.info.hasChildren) return;
    expanded.add(key);
    if (!kids.has(key)) void loadKids(key);
  }

  /** The nodes whose children a tree needs: the open ones, and those on the way down to them and to `chosen`. */
  function wayDown(open: Iterable<string>, chosen: string): string[] {
    const wanted = [...open];
    for (const key of [...wanted, chosen]) {
      for (let up = index[key]?.parentKey; typeof up === 'string'; up = index[up]?.parentKey) {
        wanted.push(up);
      }
    }
    return wanted;
  }

  /**
   * Asks for the roots, then for the children of every node in `wanted`, level by level. It asks
   * nothing further once the replies are to be ignored. A node that could not be asked about is
   * reported, and keeps the children it had only if they were asked with the same search.
   */
  async function fetch(wanted: readonly string[]): Promise<FetchedTree> {
    const asked = gen;
    const search = options.search();
    const held = [...kids.keys()];
    const fresh = toEntries(await options.tree(null, search), null);
    const children: (readonly [string, readonly TreeEntry[]])[] = [];
    const failed: string[] = [];
    const descend = async (list: readonly TreeEntry[]): Promise<void> => {
      await Promise.all(
        list.map(async (entry) => {
          if (asked !== gen || !entry.info.hasChildren || !wanted.includes(entry.key)) return;
          const listed = await options.tree(entry.info.ref, search).then(
            (infos) => toChildren(infos, entry.key, search),
            (error: unknown) => {
              if (asked !== gen) return undefined;
              options.onerror(error);
              const last = kids.get(entry.key);
              if (last !== undefined && searchOf.get(last) === search) return last;
              failed.push(entry.key);
              return undefined;
            },
          );
          if (listed === undefined) return;
          children.push([entry.key, listed]);
          await descend(listed);
        }),
      );
    };
    await descend(fresh);
    const has = (key: string) =>
      [fresh, ...children.map(([, list]) => list)].some((list) =>
        list.some((entry) => entry.key === key),
      );
    return { roots: fresh, children, held, failed, has };
  }

  /** Forgets the children of a node that is no longer in the tree. */
  function dropUnreachable() {
    const reached: string[] = [];
    const visit = (list: readonly TreeEntry[]) => {
      for (const entry of list) {
        const children = kids.get(entry.key);
        if (children === undefined) continue;
        reached.push(entry.key);
        visit(children);
      }
    };
    visit(roots ?? []);
    for (const key of [...kids.keys()]) if (!reached.includes(key)) kids.delete(key);
  }

  /**
   * Swaps a fetched tree in. Children held before and not asked for again are forgotten, to be asked
   * for when their node opens.
   */
  function put(fetched: FetchedTree) {
    roots = fetched.roots;
    for (const [key, list] of fetched.children) kids.set(key, list);
    // Closed, so that opening it asks again.
    for (const key of fetched.failed) expanded.delete(key);
    for (const key of fetched.held) {
      if (fetched.children.some(([asked]) => asked === key)) continue;
      // Opened while the tree was on its way: what it shows stays until its own answer.
      if (expanded.has(key) && index[key]?.info.hasChildren) void loadKids(key);
      else kids.delete(key);
    }
    dropUnreachable();
    for (const key of [...expanded]) if (index[key] === undefined) expanded.delete(key);
  }

  /** Ignores every reply still on its way. */
  function forget() {
    gen++;
    loadingKids.clear();
  }

  return {
    /** The tree as displayed, in order, with the opened nodes' children in place. */
    get items(): readonly TreeItem[] {
      return items;
    },
    /** The keys of the open nodes. */
    get open(): ReadonlySet<string> {
      return expanded;
    },
    node: (key: string): TreeEntry | undefined => index[key],
    toggle,
    reopen(keys: Iterable<string>) {
      expanded.clear();
      for (const key of keys) expanded.add(key);
    },
    wayDown,
    fetch,
    put,
    forget,
    clear() {
      forget();
      roots = null;
      kids.clear();
      expanded.clear();
    },
  };
}
