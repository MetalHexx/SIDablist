<script lang="ts">
  import {
    MAX_DEVICE_NAME,
    TEST_STEPS,
    type ChipModel,
    type Clock,
    type Device,
    type DevicePatch,
    type DeviceState,
    type DeviceTypeInfo,
  } from '@live-sid/core';
  import {
    Button,
    FormRow,
    Readout,
    SegmentedControl,
    Select,
    StepIndicator,
    TextField,
  } from '@live-sid/design-system';
  import ChipList from './ChipList.svelte';

  interface Props {
    device: Device;
    /** Playback's report for this device; Test needs it `available`. */
    state: DeviceState | undefined;
    /** Whether a deck on this device plays, is paused or waits: Test may not take it then. */
    busy: boolean;
    deviceTypes: readonly DeviceTypeInfo[];
    /** The test playback reports, whichever device it is on. */
    test: { readonly device: string; readonly step: number | null } | null;
    onupdate: (patch: DevicePatch) => void;
    ontest: (on: boolean) => void;
  }

  const CLOCK_OPTIONS = [
    { value: 'pal', label: 'PAL' },
    { value: 'ntsc', label: 'NTSC' },
  ];
  const NO_TYPE = '';

  let { device, state, busy, deviceTypes, test, onupdate, ontest }: Props = $props();

  const uid = $props.id();
  const typeOptions = $derived([
    { value: NO_TYPE, label: 'None' },
    ...deviceTypes.map((type) => ({ value: type.id, label: type.label })),
  ]);
  // Overridden while typing; follows the device again when its name changes.
  let draft = $derived(device.name);
  const testing = $derived(test !== null && test.device === device.id);
  // Stop stays reachable while a test runs, whatever playback reports meanwhile.
  const testDisabled = $derived((state !== 'available' || busy) && !testing);

  function commitName() {
    const name = draft.trim();
    if (name === '') draft = device.name;
    else if (name !== device.name) onupdate({ name });
  }

  function setClock(value: string) {
    const clock: Clock | undefined = value === 'pal' || value === 'ntsc' ? value : undefined;
    if (clock !== undefined) onupdate({ clock });
  }

  function setChips(chips: readonly ChipModel[]) {
    onupdate({ chips });
  }
</script>

<div class="details">
  <FormRow label="Name" for={`${uid}-name`}>
    {#snippet control()}
      <TextField
        id={`${uid}-name`}
        maxlength={MAX_DEVICE_NAME}
        bind:value={draft}
        onchange={commitName}
      />
    {/snippet}
  </FormRow>
  <FormRow label="Output" for={`${uid}-output`}>
    {#snippet control()}
      <Readout id={`${uid}-output`} value={device.output} />
    {/snippet}
  </FormRow>
  <FormRow label="Type" for={`${uid}-type`}>
    {#snippet control()}
      <Select
        id={`${uid}-type`}
        options={typeOptions}
        value={device.type ?? NO_TYPE}
        onchange={(value) => onupdate({ type: value === NO_TYPE ? null : value })}
      />
    {/snippet}
  </FormRow>
  <FormRow label="Clock">
    {#snippet control()}
      <SegmentedControl
        label="Clock"
        options={CLOCK_OPTIONS}
        value={device.clock}
        onchange={setClock}
      />
    {/snippet}
  </FormRow>
  <ChipList chips={device.chips} onchange={setChips} />
  <FormRow label="Test">
    {#snippet control()}
      <Button variant="secondary" disabled={testDisabled} onclick={() => ontest(!testing)}>
        {testing ? 'Stop' : 'Test'}
      </Button>
      {#if testing}
        <StepIndicator steps={TEST_STEPS} current={test?.step ?? null} />
      {/if}
    {/snippet}
  </FormRow>
</div>

<style>
  @layer components {
    .details {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      padding: var(--space-5);
    }
  }
</style>
