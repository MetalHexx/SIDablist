<script lang="ts">
  import type {
    DeviceEntry,
    DeviceId,
    DevicePatch,
    DeviceState,
    DeviceTypeInfo,
  } from '@live-sid/core';
  import { ListAndDetail } from '@live-sid/design-system';
  import DeviceDetails from './devices/DeviceDetails.svelte';
  import DeviceList from './devices/DeviceList.svelte';

  interface Props {
    entries: readonly DeviceEntry[];
    states: Readonly<Record<DeviceId, DeviceState>>;
    deviceTypes: readonly DeviceTypeInfo[];
    selectedDevice: DeviceId | null;
    /** Whether a deck on the shown device plays, is paused or waits. */
    busy: boolean;
    test: { readonly device: DeviceId; readonly step: number | null } | null;
    onswitch: (output: string, on: boolean) => void;
    onselect: (id: DeviceId) => void;
    onupdate: (id: DeviceId, patch: DevicePatch) => void;
    ontest: (id: DeviceId, on: boolean) => void;
  }

  let {
    entries,
    states,
    deviceTypes,
    selectedDevice,
    busy,
    test,
    onswitch,
    onselect,
    onupdate,
    ontest,
  }: Props = $props();

  const selected = $derived(
    entries.find((entry) => entry.device?.on === true && entry.device.id === selectedDevice)
      ?.device ?? null,
  );
</script>

{#snippet list()}
  <DeviceList {entries} {states} selected={selectedDevice} {onswitch} {onselect} />
{/snippet}

{#snippet detail()}
  {#if selected !== null}
    {#key selected.id}
      <DeviceDetails
        device={selected}
        state={states[selected.id]}
        {busy}
        {deviceTypes}
        {test}
        onupdate={(patch) => onupdate(selected.id, patch)}
        ontest={(on) => ontest(selected.id, on)}
      />
    {/key}
  {/if}
{/snippet}

{#snippet emptyDetail()}
  <p class="empty">Select a device.</p>
{/snippet}

<ListAndDetail {list} {emptyDetail} {...selected === null ? {} : { detail }} />

<style>
  @layer components {
    .empty {
      padding: var(--space-5);
      color: var(--muted-foreground);
    }
  }
</style>
