<script lang="ts">
  import { Button, Card, Icon, Lamp, Readout } from '@live-sid/design-system';

  interface Props {
    /** What is selected; App passes "Nothing selected" when nothing is. */
    title: string | null;
    /** Empty or null when there is nothing to add to the title. */
    subtitle: string | null;
    status: 'stopped' | 'starting' | 'playing' | 'failed';
    statusText: string;
    /** Null before there is a position to show. */
    elapsedMs: number | null;
    canPlay: boolean;
    onplay: () => void;
    onstop: () => void;
  }

  let { title, subtitle, status, statusText, elapsedMs, canPlay, onplay, onstop }: Props = $props();

  const active = $derived(status === 'playing' || status === 'starting');
  const lamp = $derived(
    status === 'playing' ? 'playing' : status === 'starting' ? 'warning' : 'off',
  );
  const lampLabel = $derived(
    status === 'playing'
      ? 'Playing'
      : status === 'starting'
        ? 'Starting'
        : status === 'failed'
          ? 'Failed'
          : 'Stopped',
  );

  /** Whole seconds as `m:ss`; a dash before there is a position. */
  const elapsed = $derived.by(() => {
    if (elapsedMs === null) return '—';
    const seconds = Math.floor(elapsedMs / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });
</script>

<Card>
  <div class="head">
    <p class="title">{title}</p>
    {#if subtitle}<p class="subtitle">{subtitle}</p>{/if}
  </div>
  <div class="transport">
    <Button
      size="sm"
      variant="outline"
      disabled={active || !canPlay}
      aria-label="Play selected tune"
      onclick={onplay}
    >
      <Icon name="play" />Play
    </Button>
    <Button
      size="sm"
      variant={active ? 'default' : 'outline'}
      disabled={!active}
      aria-label="Stop player"
      onclick={onstop}
    >
      <Icon name="stop" />Stop
    </Button>
  </div>
  <div class="status">
    <Lamp state={lamp} label={lampLabel} size="sm" />
    <span class="text" role="status">{statusText}</span>
    <Readout value={elapsed} label="Elapsed" />
  </div>
</Card>

<style>
  @layer components {
    .head {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      min-inline-size: 0;
    }

    .title {
      font-size: var(--text-body);
      font-weight: var(--weight-medium);
      color: var(--foreground);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .subtitle {
      font-size: var(--text-small);
      color: var(--muted-foreground);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .transport {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: var(--space-2);
      margin-block: var(--space-3);

      --icon-size: var(--size-icon-sm);
    }

    .status {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-inline-size: 0;
    }

    .text {
      flex: 1;
      min-inline-size: 0;
      font-size: var(--text-small);
      color: var(--muted-foreground);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
</style>
