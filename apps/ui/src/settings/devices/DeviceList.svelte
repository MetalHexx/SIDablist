<script lang="ts">
  import type { DeviceEntry, DeviceId, DeviceState } from '@live-sid/core';
  import { Badge, SelectableList, Switch, type BadgeVariant } from '@live-sid/design-system';

  interface Props {
    entries: readonly DeviceEntry[];
    /** Playback's report per switched-on device. The only source of a row's state. */
    states: Readonly<Record<DeviceId, DeviceState>>;
    selected: DeviceId | null;
    onswitch: (output: string, on: boolean) => void;
    onselect: (id: DeviceId) => void;
  }

  interface Item {
    id: string;
    disabled: boolean;
    entry: DeviceEntry;
    /** The user's name for the device, or the output's own for an output with none. */
    name: string;
    state: DeviceState | undefined;
  }

  let { entries, states, selected, onswitch, onselect }: Props = $props();

  const STATE_BADGES: Readonly<Record<DeviceState, { variant: BadgeVariant; label: string }>> = {
    available: { variant: 'ok', label: 'Available' },
    missing: { variant: 'missing', label: 'Missing' },
    'in-use': { variant: 'destructive', label: 'In use' },
  };

  const items = $derived<Item[]>(
    entries.map((entry) => ({
      id: entry.device?.id ?? entry.output,
      disabled: entry.device?.on !== true,
      entry,
      name: entry.device?.name ?? entry.output,
      state: entry.device?.on === true ? states[entry.device.id] : undefined,
    })),
  );
</script>

{#snippet row(item: Item)}
  <span class="entry" data-missing={item.state === 'missing' ? '' : undefined}>
    <span class="name">{item.name}</span>
    {#if item.name !== item.entry.output}
      <span class="output">{item.entry.output}</span>
    {/if}
    {#if item.state !== undefined}
      <Badge variant={STATE_BADGES[item.state].variant}>{STATE_BADGES[item.state].label}</Badge>
    {/if}
  </span>
{/snippet}

{#snippet trailing(item: Item)}
  <Switch
    label={item.entry.output}
    checked={item.entry.device?.on === true}
    onchange={(on) => onswitch(item.entry.output, on)}
  />
{/snippet}

<SelectableList {items} {selected} label="Devices" {row} {trailing} {onselect} />
{#if entries.length === 0}
  <p class="empty">No MIDI outputs found.</p>
{/if}

<style>
  @layer components {
    .entry {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--space-1);
      min-inline-size: 0;
      max-inline-size: 100%;
      padding-block: var(--space-2);
    }

    .entry[data-missing] {
      padding-inline: var(--space-2);
      border: var(--size-line) dashed var(--border);
      border-radius: var(--radius-md);
    }

    .name {
      overflow-wrap: anywhere;
      font-weight: var(--weight-medium);
    }

    .output {
      overflow-wrap: anywhere;
      font-size: var(--text-small);
    }

    .empty {
      padding: var(--space-4);
      color: var(--muted-foreground);
    }
  }
</style>
