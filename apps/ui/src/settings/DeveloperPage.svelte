<script lang="ts">
  import { FormRow, Switch } from '@live-sid/design-system';

  interface Props {
    developerMode: boolean;
    ondeveloper: (on: boolean) => void;
  }

  let { developerMode, ondeveloper }: Props = $props();
</script>

<div class="rows">
  <FormRow label="Dev Mode" for="settings-developer-mode">
    {#snippet control()}
      <Switch id="settings-developer-mode" checked={developerMode} onchange={ondeveloper} />
    {/snippet}
  </FormRow>
</div>

<style>
  @layer components {
    .rows {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      padding-block-start: var(--space-5);
    }
  }
</style>
