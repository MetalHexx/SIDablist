<script lang="ts">
  import {
    GROUPING_BLOCKS,
    GROUPING_LABELS,
    type GroupingId,
    type NodeGrouping,
  } from '@live-sid/core';
  import { Tree, type IconName, type TreeRow } from '@live-sid/design-system';
  import type { TreeItem } from './collection-view.svelte.js';
  import { formatCount } from './format.js';

  interface Props {
    /** The tree in display order, as the collection view lists it. */
    items: readonly TreeItem[];
    /** The key of the selected node. */
    selected: string;
    onselect: (key: string) => void;
    onexpand: (key: string, expanded: boolean) => void;
    /** Right arrow leaves the tree for what is beside it; Enter then opens and closes. */
    onleave?: (() => void) | undefined;
  }

  let { items, selected, onselect, onexpand, onleave }: Props = $props();

  let tree: ReturnType<typeof Tree> | undefined;

  /** Focuses the selected node. */
  export function focus(): void {
    tree?.focus();
  }

  const ICONS: Readonly<Record<Exclude<GroupingId, 'sources'>, IconName>> = {
    composers: 'user',
    groups: 'users',
    years: 'calendar',
    covers: 'disc',
    bpm: 'pulse',
    key: 'key',
    length: 'ruler',
    chip: 'chip',
  };

  const BLOCK_OF = new Map<NodeGrouping, number>(
    GROUPING_BLOCKS.flatMap((block, at) => block.map((grouping) => [grouping, at] as const)),
  );

  /** All, folders, grouping roots and the songs under Covers carry an icon; every other node is text. */
  function iconOf({ info }: TreeItem): IconName | undefined {
    const { grouping, path } = info.ref;
    if (grouping === 'all') return 'list';
    if (grouping === 'sources') return info.offline ? 'folder-off' : 'folder';
    if (grouping === 'covers' && path.length === 2) return 'note';
    return path.length === 0 ? ICONS[grouping] : undefined;
  }

  function rowOf(item: TreeItem): TreeRow {
    const { info } = item;
    const icon = iconOf(item);
    return {
      kind: 'item',
      id: item.key,
      parentId: item.parentKey,
      level: item.level,
      label: info.label,
      ...(icon ? { icon } : {}),
      count: formatCount(info.count),
      ...(info.offline && item.level === 0 ? { tag: 'Offline' } : {}),
      ...(info.offline ? { muted: true } : {}),
      // All stays in reach however far the tree has scrolled.
      ...(info.ref.grouping === 'all' ? { stuck: true } : {}),
      expandable: info.hasChildren,
      expanded: item.expanded,
    };
  }

  /**
   * The items as rows, with a rule between one block of groupings and the next. The source folders'
   * block is headed, even when nothing is above it.
   */
  const rows = $derived.by(() => {
    const list: TreeRow[] = [];
    let block: number | undefined;
    for (const item of items) {
      if (item.level === 0) {
        const { grouping } = item.info.ref;
        const next = BLOCK_OF.get(grouping);
        const heading = grouping === 'sources' ? { label: GROUPING_LABELS.sources } : undefined;
        if (next !== block && (block !== undefined || heading))
          list.push({ kind: 'separator', id: `rule-${next}`, ...heading });
        block = next;
      }
      list.push(rowOf(item));
    }
    return list;
  });
</script>

<Tree bind:this={tree} {rows} label="Collection" {selected} {onselect} {onexpand} {onleave} />
