<script lang="ts">
  import {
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
    /** Playback's report for this device; Test follows it and nothing else. */
    state: DeviceState | undefined;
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

  let { device, state, deviceTypes, test, onupdate, ontest }: Props = $props();

  const uid = $props.id();
  const typeOptions = $derived([
    { value: NO_TYPE, label: 'None' },
    ...deviceTypes.map((type) => ({ value: type.id, label: type.label })),
  ]);
  // Overridden while typing; follows the device again when its name changes.
  let draft = $derived(device.name);
  const testing = $derived(test !== null && test.device === device.id);
  // Stop stays reachable while a test runs, whatever playback reports meanwhile.
  const testDisabled = $derived(state !== 'available' && !testing);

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
      <TextField id={`${uid}-name`} bind:value={draft} onchange={commitName} />
    {/snippet}
  </FormRow>
  <FormRow label="Output" for={`${uid}-output`}>
    {#snippet control()}
      <div id={`${uid}-output`} class="anchor">
        <Readout value={device.output} label="Output" />
      </div>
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
  <FormRow label="Clock" for={`${uid}-clock`}>
    {#snippet control()}
      <div id={`${uid}-clock`} class="anchor">
        <SegmentedControl
          label="Clock"
          options={CLOCK_OPTIONS}
          value={device.clock}
          onchange={setClock}
        />
      </div>
    {/snippet}
  </FormRow>
  <FormRow label="Chips" for={`${uid}-chips`}>
    {#snippet control()}
      <div id={`${uid}-chips`} class="anchor">
        <ChipList chips={device.chips} onchange={setChips} />
      </div>
    {/snippet}
  </FormRow>
  <FormRow label="Test" for={`${uid}-test`}>
    {#snippet control()}
      <div id={`${uid}-test`} class="anchor">
        <Button variant="secondary" disabled={testDisabled} onclick={() => ontest(!testing)}>
          {testing ? 'Stop' : 'Test'}
        </Button>
        {#if testing}
          <StepIndicator steps={TEST_STEPS} current={test?.step ?? null} />
        {/if}
      </div>
    {/snippet}
  </FormRow>
</div>

<style>
  @layer components {
    .anchor {
      display: contents;
    }

    .details {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      padding: var(--space-5);
    }
  }
</style>
