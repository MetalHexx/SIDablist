<script lang="ts">
  import { FormRow, Switch } from '@live-sid/design-system';

  interface Props {
    developerMode: boolean;
    ondeveloper: (on: boolean) => void;
  }

  let { developerMode, ondeveloper }: Props = $props();
</script>

<h3 class="heading">Developer</h3>
<FormRow label="Developer mode" for="settings-developer-mode">
  {#snippet control()}
    <Switch id="settings-developer-mode" checked={developerMode} onchange={ondeveloper} />
  {/snippet}
</FormRow>

<style>
  @layer components {
    .heading {
      margin-block-end: var(--space-5);
      font-size: var(--text-title);
      font-weight: var(--weight-strong);
    }
  }
</style>
