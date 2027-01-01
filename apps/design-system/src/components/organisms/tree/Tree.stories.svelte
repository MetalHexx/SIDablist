<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { Attachment } from 'svelte/attachments';
  import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
  import { TREE_ROW_HEIGHT_PX } from '../../../styling/tokens/sizes.js';
  import type { IconName } from '../../atoms/icon/Icon.svelte';
  import Tree, { type TreeRow } from './Tree.svelte';

  type Node =
    | { id: string; separator: true; label?: string }
    | {
        id: string;
        label: string;
        icon?: IconName;
        count?: string;
        tag?: string;
        muted?: boolean;
        stuck?: boolean;
        children?: Node[];
      };

  const LIBRARY: Node[] = [
    {
      id: 'artists',
      label: 'Artists',
      icon: 'users',
      count: '3,402',
      children: [
        {
          id: 'dm',
          label: 'Depeche Mode',
          count: '183',
          children: [
            { id: 'violator', label: 'Violator', count: '9' },
            { id: 'music', label: 'Music for the Masses', count: '10' },
          ],
        },
        { id: 'eurythmics', label: 'Eurythmics', count: '96' },
        { id: 'fairlight', label: 'Fairlight', count: '12', tag: 'Offline', muted: true },
        { id: 'gary', label: 'Gary Numan', count: '54' },
      ],
    },
    {
      id: 'years',
      label: 'Years',
      icon: 'calendar',
      count: '42',
      children: [
        { id: '1988', label: '1988', count: '812' },
        { id: '1989', label: '1989', count: '905' },
      ],
    },
    { id: 'sep', separator: true },
    {
      id: 'folders',
      label: 'Folders',
      icon: 'folder',
      count: '3',
      children: [{ id: 'music-folder', label: 'Music', count: '1,204' }],
    },
  ];

  const HEADED: Node[] = [
    { id: 'pinned', separator: true, label: 'Pinned' },
    { id: 'starred', label: 'Starred', icon: 'disc', count: '18' },
    { id: 'on-disk', separator: true, label: 'On disk' },
    { id: 'downloads', label: 'Downloads', icon: 'folder', count: '204' },
  ];

  const BIG: Node[] = [
    {
      id: 'big',
      label: 'Big',
      icon: 'disc',
      count: '5,000',
      children: Array.from({ length: 5000 }, (_, index) => ({
        id: `tune-${index + 1}`,
        label: `Tune ${String(index + 1).padStart(4, '0')}`,
      })),
    },
  ];

  const ALL: Node = { id: 'all', label: 'All', icon: 'list', count: '61,722', stuck: true };

  function flatten(
    nodes: readonly Node[],
    open: readonly string[],
    level = 0,
    parentId: string | null = null,
  ): TreeRow[] {
    return nodes.flatMap((node): TreeRow[] => {
      if ('separator' in node) {
        const { id, label } = node;
        return [{ kind: 'separator', id, ...(label ? { label } : {}) }];
      }
      const { children, ...item } = node;
      const expanded = open.includes(node.id);
      return [
        { kind: 'item', ...item, parentId, level, expandable: !!children, expanded },
        ...(children && expanded ? flatten(children, open, level + 1, node.id) : []),
      ];
    });
  }

  const { Story } = defineMeta({
    title: 'Organisms/Tree',
    component: Tree,
    args: { label: 'Library', onselect: fn(), onexpand: fn() },
  });
</script>

<script lang="ts">
  const KEYS = [
    'closed',
    'open',
    'selected',
    'chevron',
    'arrows',
    'edges',
    'branches',
    'activate',
    'typeahead',
    'muted',
    'separators',
    'headings',
    'large',
    'scrolled',
    'stuck',
    'stuckKeys',
    'pane',
    'takenKey',
  ] as const;
  type Key = (typeof KEYS)[number];

  /** Takes Enter and Space before the tree hears them, as an app's own shortcuts would. */
  const takeKeys: Attachment<HTMLElement> = (node) => {
    const take = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') event.preventDefault();
    };
    node.addEventListener('keydown', take, true);
    return () => node.removeEventListener('keydown', take, true);
  };

  let open = $state<Record<Key, string[]>>({
    closed: [],
    open: ['artists', 'dm'],
    selected: ['artists'],
    chevron: [],
    arrows: ['artists'],
    edges: ['artists', 'years'],
    branches: [],
    activate: [],
    typeahead: ['artists'],
    muted: ['artists'],
    separators: [],
    headings: [],
    large: ['big'],
    scrolled: ['big'],
    stuck: ['big'],
    stuckKeys: ['big'],
    pane: [],
    takenKey: [],
  });
  let chosen = $state<Record<Key, string | null>>({
    closed: null,
    open: null,
    selected: 'eurythmics',
    chevron: null,
    arrows: null,
    edges: null,
    branches: null,
    activate: null,
    typeahead: null,
    muted: null,
    separators: null,
    headings: null,
    large: null,
    scrolled: null,
    stuck: 'all',
    stuckKeys: null,
    pane: null,
    takenKey: null,
  });

  function toggle(key: Key, id: string, expanded: boolean) {
    open[key] = expanded ? [...open[key], id] : open[key].filter((openId) => openId !== id);
  }
</script>

{#snippet harness(
  key: Key,
  args: {
    label: string;
    onselect?: ((id: string) => void) | undefined;
    onexpand?: ((id: string, expanded: boolean) => void) | undefined;
    onleave?: (() => void) | undefined;
  },
  nodes: Node[] = LIBRARY,
)}
  <div class="stage">
    <Tree
      label={args.label}
      rows={flatten(nodes, open[key])}
      bind:selected={chosen[key]}
      onselect={args.onselect}
      onexpand={(id, expanded) => {
        toggle(key, id, expanded);
        args.onexpand?.(id, expanded);
      }}
      onleave={args.onleave}
    />
  </div>
{/snippet}

<Story
  name="Closed roots"
  play={async ({ canvas }) => {
    const items = canvas.getAllByRole('treeitem');
    await expect(items).toHaveLength(3);
    for (const item of items) await expect(item).toHaveAttribute('aria-expanded', 'false');
    await expect(canvas.getByRole('treeitem', { name: 'Artists, 3,402' })).toHaveAttribute(
      'aria-level',
      '1',
    );
  }}
>
  {#snippet template(args)}
    {@render harness('closed', args)}
  {/snippet}
</Story>

<Story
  name="Open roots"
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('treeitem', { name: 'Artists, 3,402' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const artist = canvas.getByRole('treeitem', { name: 'Depeche Mode, 183' });
    await expect(artist).toHaveAttribute('aria-level', '2');
    await expect(artist).toHaveAttribute('aria-setsize', '4');
    await expect(artist).toHaveAttribute('aria-posinset', '1');
    await expect(artist).toHaveAttribute('aria-expanded', 'true');
    await expect(canvas.getByRole('treeitem', { name: 'Violator, 9' })).toHaveAttribute(
      'aria-level',
      '3',
    );
    await expect(canvas.getByRole('treeitem', { name: 'Eurythmics, 96' })).not.toHaveAttribute(
      'aria-expanded',
    );
  }}
>
  {#snippet template(args)}
    {@render harness('open', args)}
  {/snippet}
</Story>

<Story
  name="Selected"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('treeitem', { name: 'Eurythmics, 96' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.click(canvas.getByRole('treeitem', { name: 'Gary Numan, 54' }));
    await expect(canvas.getByRole('treeitem', { name: 'Gary Numan, 54' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(canvas.getByRole('treeitem', { name: 'Eurythmics, 96' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    await expect(args.onselect).toHaveBeenLastCalledWith('gary');
  }}
>
  {#snippet template(args)}
    {@render harness('selected', args)}
  {/snippet}
</Story>

<Story
  name="Chevron toggles"
  play={async ({ canvas, canvasElement, args }) => {
    const chevron = canvasElement.querySelector(
      '[data-id="artists"] [data-chevron]',
    ) as HTMLElement;
    await userEvent.click(chevron);
    await expect(args.onexpand).toHaveBeenLastCalledWith('artists', true);
    await expect(canvas.getByRole('treeitem', { name: 'Artists, 3,402' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(canvas.getByRole('treeitem', { name: 'Artists, 3,402' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    await userEvent.click(chevron);
    await expect(canvas.getByRole('treeitem', { name: 'Artists, 3,402' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  }}
>
  {#snippet template(args)}
    {@render harness('chevron', args)}
  {/snippet}
</Story>

<Story
  name="Muted item with a tag"
  play={async ({ canvas }) => {
    const item = canvas.getByRole('treeitem', { name: 'Fairlight, Offline, 12' });
    await expect(within(item).getByText('Offline')).toBeInTheDocument();
    await expect(within(item).queryByRole('button')).toBeNull();
  }}
>
  {#snippet template(args)}
    {@render harness('muted', args)}
  {/snippet}
</Story>

<Story
  name="Separators"
  play={async ({ canvas, canvasElement }) => {
    await expect(canvas.getAllByRole('treeitem')).toHaveLength(3);
    const separators = canvasElement.querySelectorAll('[role="none"]');
    await expect(separators).toHaveLength(1);
    await expect(separators[0]).not.toHaveAttribute('tabindex');
    const last = canvas.getByRole('treeitem', { name: 'Folders, 3' });
    await expect(last).toHaveAttribute('aria-setsize', '3');
    await expect(last).toHaveAttribute('aria-posinset', '3');
    canvas.getByRole('treeitem', { name: 'Years, 42' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(last).toHaveFocus());
  }}
>
  {#snippet template(args)}
    {@render harness('separators', args)}
  {/snippet}
</Story>

<Story
  name="Labelled separators"
  play={async ({ canvas, canvasElement }) => {
    // Each heading is there twice: the one drawn, and the hidden one that describes the items.
    await expect(canvas.getByText('Pinned', { ignore: '[hidden]' })).toBeVisible();
    await expect(canvas.getByText('On disk', { ignore: '[hidden]' })).toBeVisible();
    await expect(canvas.getAllByRole('treeitem')).toHaveLength(2);
    const separators = canvasElement.querySelectorAll('[role="none"][aria-hidden="true"]');
    await expect(separators).toHaveLength(2);
    for (const separator of separators) {
      await expect(separator).not.toHaveAttribute('tabindex');
      await expect(separator.getBoundingClientRect().height).toBe(TREE_ROW_HEIGHT_PX);
    }
    const first = canvas.getByRole('treeitem', { name: 'Starred, 18' });
    const last = canvas.getByRole('treeitem', { name: 'Downloads, 204' });
    await expect(first).toHaveAttribute('aria-setsize', '2');
    await expect(first).toHaveAccessibleDescription('Pinned');
    await expect(last).toHaveAccessibleDescription('On disk');
    await userEvent.tab();
    await expect(first).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    await expect(first).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(last).toHaveFocus());
    await userEvent.keyboard('{Home}');
    await waitFor(() => expect(first).toHaveFocus());
    await userEvent.keyboard('o');
    await expect(first).toHaveFocus();
  }}
>
  {#snippet template(args)}
    {@render harness('headings', args, HEADED)}
  {/snippet}
</Story>

<Story
  name="Arrow keys"
  play={async ({ canvas }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('treeitem', { name: 'Artists, 3,402' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    const artist = canvas.getByRole('treeitem', { name: 'Depeche Mode, 183' });
    await waitFor(() => expect(artist).toHaveFocus());
    await expect(artist).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowUp}');
    await waitFor(() =>
      expect(canvas.getByRole('treeitem', { name: 'Artists, 3,402' })).toHaveFocus(),
    );
    await expect(artist).toHaveAttribute('aria-selected', 'false');
    await userEvent.keyboard('{ArrowUp}');
    await expect(canvas.getByRole('treeitem', { name: 'Artists, 3,402' })).toHaveFocus();
  }}
>
  {#snippet template(args)}
    {@render harness('arrows', args)}
  {/snippet}
</Story>

<Story
  name="Home and End"
  play={async ({ canvas }) => {
    await userEvent.tab();
    await userEvent.keyboard('{End}');
    await waitFor(() => expect(canvas.getByRole('treeitem', { name: 'Folders, 3' })).toHaveFocus());
    await userEvent.keyboard('{Home}');
    await waitFor(() =>
      expect(canvas.getByRole('treeitem', { name: 'Artists, 3,402' })).toHaveFocus(),
    );
  }}
>
  {#snippet template(args)}
    {@render harness('edges', args)}
  {/snippet}
</Story>

<Story
  name="Right and Left"
  play={async ({ canvas }) => {
    const root = () => canvas.getByRole('treeitem', { name: 'Artists, 3,402' });
    await userEvent.tab();
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() => expect(root()).toHaveAttribute('aria-expanded', 'true'));
    await expect(root()).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() =>
      expect(canvas.getByRole('treeitem', { name: 'Depeche Mode, 183' })).toHaveFocus(),
    );
    await userEvent.keyboard('{ArrowLeft}');
    await waitFor(() => expect(root()).toHaveFocus());
    await userEvent.keyboard('{ArrowLeft}');
    await waitFor(() => expect(root()).toHaveAttribute('aria-expanded', 'false'));
  }}
>
  {#snippet template(args)}
    {@render harness('branches', args)}
  {/snippet}
</Story>

<Story
  name="Beside another pane"
  args={{ onleave: fn() }}
  play={async ({ canvas, args }) => {
    const root = () => canvas.getByRole('treeitem', { name: 'Artists, 3,402' });
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(root()).toHaveAttribute('aria-expanded', 'true'));
    await userEvent.keyboard('{ArrowRight}');
    await expect(args.onleave).toHaveBeenCalledTimes(1);
    await expect(root()).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(root()).toHaveAttribute('aria-expanded', 'false'));
  }}
>
  {#snippet template(args)}
    {@render harness('pane', args)}
  {/snippet}
</Story>

<Story
  name="Enter and Space"
  play={async ({ canvas, args }) => {
    canvas.getByRole('treeitem', { name: 'Years, 42' }).focus();
    await userEvent.keyboard('{Enter}');
    await expect(canvas.getByRole('treeitem', { name: 'Years, 42' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(args.onselect).toHaveBeenLastCalledWith('years');
    canvas.getByRole('treeitem', { name: 'Folders, 3' }).focus();
    await userEvent.keyboard(' ');
    await expect(canvas.getByRole('treeitem', { name: 'Folders, 3' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(canvas.getByRole('treeitem', { name: 'Years, 42' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
  }}
>
  {#snippet template(args)}
    {@render harness('activate', args)}
  {/snippet}
</Story>

<Story
  name="A key taken elsewhere"
  args={{ onleave: fn() }}
  play={async ({ canvas, args }) => {
    const root = canvas.getByRole('treeitem', { name: 'Artists, 3,402' });
    root.focus();
    await userEvent.keyboard('{Enter} ');
    await expect(args.onselect).not.toHaveBeenCalled();
    await expect(args.onexpand).not.toHaveBeenCalled();
    await expect(root).toHaveAttribute('aria-selected', 'false');
  }}
>
  {#snippet template(args)}
    <div {@attach takeKeys}>
      {@render harness('takenKey', args)}
    </div>
  {/snippet}
</Story>

<Story
  name="Typeahead"
  play={async ({ canvas }) => {
    await userEvent.tab();
    await userEvent.keyboard('g');
    await waitFor(() =>
      expect(canvas.getByRole('treeitem', { name: 'Gary Numan, 54' })).toHaveFocus(),
    );
    await userEvent.keyboard('f');
    await waitFor(() => expect(canvas.getByRole('treeitem', { name: 'Folders, 3' })).toHaveFocus());
    await userEvent.keyboard('f');
    await waitFor(() =>
      expect(canvas.getByRole('treeitem', { name: 'Fairlight, Offline, 12' })).toHaveFocus(),
    );
  }}
>
  {#snippet template(args)}
    {@render harness('typeahead', args)}
  {/snippet}
</Story>

<Story
  name="Large expanded node"
  play={async ({ canvas }) => {
    const rendered = () => canvas.getAllByRole('treeitem').length;
    await expect(rendered()).toBeGreaterThan(5);
    await expect(rendered()).toBeLessThan(60);
    await expect(canvas.getByRole('treeitem', { name: 'Tune 0001' })).toHaveAttribute(
      'aria-setsize',
      '5000',
    );
    await userEvent.tab();
    await userEvent.keyboard('{End}');
    const last = () => canvas.getByRole('treeitem', { name: 'Tune 5000' });
    await waitFor(() => expect(last()).toHaveFocus());
    await expect(last()).toHaveAttribute('aria-posinset', '5000');
    await expect(rendered()).toBeLessThan(60);
    await userEvent.keyboard('{Home}');
    await waitFor(() => expect(canvas.getByRole('treeitem', { name: 'Big, 5,000' })).toHaveFocus());
  }}
>
  {#snippet template(args)}
    {@render harness('large', args, BIG)}
  {/snippet}
</Story>

<Story
  name="Focused item scrolled out of the window"
  play={async ({ canvas }) => {
    const tree = canvas.getByRole('tree', { name: 'Library' });
    canvas.getByRole('treeitem', { name: 'Big, 5,000' }).focus();
    tree.scrollTop = 40_000;
    await waitFor(() => expect(canvas.queryByRole('treeitem', { name: 'Tune 0001' })).toBeNull());
    await expect(canvas.getAllByRole('treeitem').length).toBeLessThan(60);
    await expect(canvas.getByRole('treeitem', { name: 'Big, 5,000' })).toHaveFocus();
    tree.scrollTop = 0;
    await waitFor(() => expect(canvas.getByRole('treeitem', { name: 'Tune 0001' })).toBeVisible());
  }}
>
  {#snippet template(args)}
    {@render harness('scrolled', args, BIG)}
  {/snippet}
</Story>

<Story
  name="Stuck row, scrolled"
  play={async ({ canvas }) => {
    const tree = canvas.getByRole('tree', { name: 'Library' });
    const all = canvas.getByRole('treeitem', { name: 'All, 61,722' });
    await expect(all).toHaveAttribute('aria-posinset', '1');
    await expect(all).toHaveAttribute('aria-setsize', '2');
    const top = all.getBoundingClientRect().top;
    tree.scrollTop = 40_000;
    await waitFor(() => expect(canvas.queryByRole('treeitem', { name: 'Tune 0001' })).toBeNull());
    await expect(all).toBeVisible();
    await expect(all.getBoundingClientRect().top).toBe(top);
    await userEvent.click(all);
    await expect(all).toHaveFocus();
  }}
>
  {#snippet template(args)}
    {@render harness('stuck', args, [ALL, ...BIG])}
  {/snippet}
</Story>

<Story
  name="Stuck row, walked by keyboard"
  play={async ({ canvas, args }) => {
    const tree = canvas.getByRole('tree', { name: 'Library' });
    const item = (name: string) => canvas.getByRole('treeitem', { name });
    const tune = (number: number) => item(`Tune ${String(number).padStart(4, '0')}`);
    const clearOfAll = (row: HTMLElement) => {
      const { top, bottom } = row.getBoundingClientRect();
      expect(top).toBeGreaterThanOrEqual(item('All, 61,722').getBoundingClientRect().bottom);
      expect(bottom).toBeLessThanOrEqual(tree.getBoundingClientRect().bottom);
    };

    await userEvent.tab();
    await expect(item('All, 61,722')).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(item('Big, 5,000')).toHaveFocus());
    await userEvent.keyboard('{ArrowUp}');
    await waitFor(() => expect(item('All, 61,722')).toHaveFocus());
    await expect(args.onselect).toHaveBeenLastCalledWith('all');

    // Down past the foot of the viewport, then back up under the stuck row.
    for (let step = 0; step < 20; step++) await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(tune(19)).toHaveFocus());
    clearOfAll(tune(19));
    for (let step = 0; step < 15; step++) await userEvent.keyboard('{ArrowUp}');
    await waitFor(() => expect(tune(4)).toHaveFocus());
    clearOfAll(tune(4));

    await userEvent.keyboard('{End}');
    await waitFor(() => expect(tune(5000)).toHaveFocus());
    clearOfAll(tune(5000));
    await userEvent.keyboard('{Home}');
    await waitFor(() => expect(item('All, 61,722')).toHaveFocus());
    await expect(item('All, 61,722')).toHaveAttribute('aria-selected', 'true');
  }}
>
  {#snippet template(args)}
    {@render harness('stuckKeys', args, [ALL, ...BIG])}
  {/snippet}
</Story>

<style>
  @layer components {
    .stage {
      inline-size: var(--size-list-max);
      block-size: var(--size-list-max);
      border: var(--size-line) solid var(--border);
    }
  }
</style>
