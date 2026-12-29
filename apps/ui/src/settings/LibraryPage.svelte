<script lang="ts">
  import {
    COLUMNS,
    COLUMN_LABELS,
    GROUPINGS,
    GROUPING_LABELS,
    type ColumnId,
    type GroupingId,
    type LibrarySettings,
    type SourceInfo,
  } from '@live-sid/core';
  import { Button, FormRow, Icon, SegmentedControl, Switch } from '@live-sid/design-system';
  import SourceList from './library/SourceList.svelte';

  interface Props {
    sources: readonly SourceInfo[];
    library: LibrarySettings;
    onadd: () => void;
    onremove: (id: string) => void;
    ongrouping: (id: GroupingId, on: boolean) => void;
    oncolumn: (id: ColumnId, on: boolean) => void;
  }

  let { sources, library, onadd, onremove, ongrouping, oncolumn }: Props = $props();

  const SECTIONS = [
    { value: 'sources', label: 'Sources' },
    { value: 'browse', label: 'Browse by' },
    { value: 'columns', label: 'Columns' },
  ];

  /** Groupings whose figures arrive only once a tune has been played. */
  const AFTER_FIRST_PLAY: readonly GroupingId[] = ['bpm', 'key'];

  let section = $state('sources');

  const groupingColumns = [GROUPINGS.slice(0, 5), GROUPINGS.slice(5)];
  const columnColumns = [COLUMNS.slice(0, 7), COLUMNS.slice(7)];
</script>

<div class="page">
  <SegmentedControl label="Library sections" options={SECTIONS} bind:value={section} />

  <div class="pane" role="group" aria-label="Sources" hidden={section !== 'sources'}>
    <div class="add">
      <p class="note">Folders are read where they are and watched for changes.</p>
      <Button size="sm" variant="outline" onclick={onadd}>
        <Icon name="plus" />
        Add folder
      </Button>
    </div>
    <SourceList {sources} {onremove} />
  </div>

  <div class="pane" role="group" aria-label="Browse by" hidden={section !== 'browse'}>
    <div class="columns">
      {#each groupingColumns as ids, index (index)}
        <div class="rows">
          {#each ids as id (id)}
            <FormRow
              layout="inline"
              label={GROUPING_LABELS[id]}
              for={`settings-grouping-${id}`}
              description={AFTER_FIRST_PLAY.includes(id) ? 'after first play' : ''}
            >
              {#snippet control(describedby)}
                <Switch
                  {...describedby}
                  id={`settings-grouping-${id}`}
                  checked={library.groupings[id]}
                  onchange={(on) => ongrouping(id, on)}
                />
              {/snippet}
            </FormRow>
          {/each}
        </div>
      {/each}
    </div>
  </div>

  <div class="pane" role="group" aria-label="Columns" hidden={section !== 'columns'}>
    <div class="columns">
      {#each columnColumns as ids, index (index)}
        <div class="rows">
          {#each ids as id (id)}
            <FormRow
              layout="inline"
              label={COLUMN_LABELS[id]}
              for={`settings-column-${id}`}
              description={id === 'title' ? 'always shown' : ''}
            >
              {#snippet control(describedby)}
                <Switch
                  {...describedby}
                  id={`settings-column-${id}`}
                  checked={library.columns[id]}
                  disabled={id === 'title'}
                  onchange={(on) => oncolumn(id, on)}
                />
              {/snippet}
            </FormRow>
          {/each}
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  @layer components {
    .page {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--space-6);
      padding-inline: var(--space-3);
    }

    .pane {
      align-self: stretch;
    }

    .add {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-4);
      margin-block-end: var(--space-3);
    }

    .note {
      color: var(--muted-foreground);
      font-size: var(--text-small);
    }

    .columns {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-items: start;
      column-gap: var(--space-8);
    }
  }
</style>
