<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import { ALL_LABEL, ALL_NODE, nodeKey, type TreeNodeInfo } from '@live-sid/core';
  import type { TreeItem } from './collection-view.svelte.js';
  import BrowseTree from './BrowseTree.svelte';

  function node(
    grouping: TreeNodeInfo['ref']['grouping'],
    path: string[],
    label: string,
    count: number,
    extra: Partial<TreeNodeInfo> = {},
  ): TreeNodeInfo {
    return {
      ref: { grouping, path },
      label,
      count,
      hasChildren: path.length === 0,
      offline: false,
      ...extra,
    };
  }

  function item(
    info: TreeNodeInfo,
    level = 0,
    parent: TreeNodeInfo | null = null,
    expanded = false,
  ): TreeItem {
    return {
      key: nodeKey(info.ref),
      info,
      level,
      parentKey: parent === null ? null : nodeKey(parent.ref),
      expanded,
    };
  }

  const ALL = node(ALL_NODE.grouping, [], ALL_LABEL, 61722, { hasChildren: false });
  const COMPOSERS = node('composers', [], 'Composers', 61722);
  const GROUPS = node('groups', [], 'Groups', 61722);
  const YEARS = node('years', [], 'Years', 61000);
  const COVERS = node('covers', [], 'Covers', 4210);
  const BPM = node('bpm', [], 'BPM', 52000);
  const KEY = node('key', [], 'Key', 51000);
  const LENGTH = node('length', [], 'Length', 61722);
  const CHIP = node('chip', [], 'Chip', 61722);
  const HVSC = node('sources', ['s1'], 'HVSC', 61722);
  const ARCHIVE = node('sources', ['s2'], 'Archive', 1200, { offline: true });

  const ROOTS = [ALL, COMPOSERS, GROUPS, YEARS, COVERS, BPM, KEY, LENGTH, CHIP, HVSC, ARCHIVE];

  const DEPECHE = node('covers', ['Depeche Mode'], 'Depeche Mode', 183, { hasChildren: true });
  const SONGS = node('covers', ['Depeche Mode', 'Songs'], 'Depeche Mode Songs', 5);
  const ERASURE = node('covers', ['Erasure'], 'Erasure', 12);

  const { Story } = defineMeta({
    title: 'Browser/BrowseTree',
    component: BrowseTree,
    args: {
      items: ROOTS.map((root) => item(root)),
      selected: null,
      onselect: fn(),
      onexpand: fn(),
    },
  });
</script>

{#snippet stage(args: ComponentProps<typeof BrowseTree>)}
  <div class="stage">
    <BrowseTree {...args} />
  </div>
{/snippet}

<Story
  name="Groupings in blocks"
  template={stage}
  play={async ({ canvas }) => {
    const tree = canvas.getByRole('tree', { name: 'Collection' });
    await expect(canvas.getAllByRole('treeitem')).toHaveLength(11);
    await expect(canvas.getAllByRole('treeitem')[0]).toHaveAccessibleName('All, 61,722');
    await expect(canvas.getByRole('treeitem', { name: 'Composers, 61,722' })).toBeInTheDocument();
    await expect(canvas.getByRole('treeitem', { name: 'HVSC, 61,722' })).toBeInTheDocument();
    const rules = tree.querySelectorAll('[role="none"][aria-hidden="true"]');
    await expect(rules).toHaveLength(2);
    await expect(rules[0]).toHaveTextContent('');
    await expect(rules[1]).toHaveTextContent('Sources');
  }}
/>

<Story
  name="All at the top"
  args={{ selected: nodeKey(ALL.ref) }}
  template={stage}
  play={async ({ canvas, args }) => {
    const all = canvas.getByRole('treeitem', { name: 'All, 61,722' });
    await expect(all).toHaveAttribute('aria-selected', 'true');
    await expect(all).not.toHaveAttribute('aria-expanded');
    // All is held at the top while the groupings scroll under it.
    await expect(canvas.getByRole('tree', { name: 'Collection' })).toHaveAttribute('data-stuck');
    await userEvent.click(all);
    await expect(args.onselect).toHaveBeenLastCalledWith(nodeKey(ALL.ref));
  }}
/>

<Story
  name="Sources alone"
  args={{ items: [item(HVSC), item(ARCHIVE)] }}
  template={stage}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Sources', { ignore: '[hidden]' })).toBeVisible();
    const folders = canvas.getAllByRole('treeitem');
    await expect(folders).toHaveLength(2);
    for (const folder of folders) await expect(folder).toHaveAccessibleDescription('Sources');
  }}
/>

<Story
  name="No sources"
  args={{ items: [item(COMPOSERS), item(BPM)] }}
  template={stage}
  play={async ({ canvas }) => {
    const tree = canvas.getByRole('tree', { name: 'Collection' });
    await expect(canvas.queryByText('Sources')).toBeNull();
    await expect(tree.querySelectorAll('[role="none"][aria-hidden="true"]')).toHaveLength(1);
  }}
/>

<Story
  name="Offline source"
  template={stage}
  play={async ({ canvas }) => {
    const offline = canvas.getByRole('treeitem', { name: 'Archive, Offline, 1,200' });
    await expect(offline).toHaveAttribute('data-muted');
    await expect(canvas.getByRole('treeitem', { name: 'HVSC, 61,722' })).not.toHaveAttribute(
      'data-muted',
    );
  }}
/>

<Story
  name="Opened node"
  args={{
    items: [
      item(COMPOSERS),
      item(COVERS, 0, null, true),
      item(DEPECHE, 1, COVERS, true),
      item(SONGS, 2, DEPECHE),
      item(ERASURE, 1, COVERS),
      item(BPM),
    ],
    selected: nodeKey(DEPECHE.ref),
  }}
  template={stage}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('treeitem', { name: 'Covers, 4,210' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(canvas.getByRole('treeitem', { name: 'Depeche Mode, 183' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(canvas.getByRole('treeitem', { name: 'Depeche Mode Songs, 5' })).toHaveAttribute(
      'aria-level',
      '3',
    );
    await expect(canvas.getByRole('treeitem', { name: 'Composers, 61,722' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  }}
/>

<Story
  name="Selecting and opening"
  template={stage}
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('treeitem', { name: 'Years, 61,000' }));
    await expect(args.onselect).toHaveBeenLastCalledWith(nodeKey(YEARS.ref));
    await userEvent.click(
      canvas
        .getByRole('treeitem', { name: 'Covers, 4,210' })
        .querySelector<HTMLElement>('[data-chevron]')!,
    );
    await expect(args.onexpand).toHaveBeenLastCalledWith(nodeKey(COVERS.ref), true);
  }}
/>

<style>
  @layer components {
    .stage {
      inline-size: var(--size-list-max);
      block-size: var(--size-dialog-h);
    }
  }
</style>
