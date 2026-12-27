<script lang="ts">
  import { ListAndDetail } from '@live-sid/design-system';
</script>

<!-- The device list and its detail arrive with the device pages. -->
<ListAndDetail>
  {#snippet list()}
    <p class="empty">No devices yet.</p>
  {/snippet}
  {#snippet emptyDetail()}
    <p class="empty">Select a device.</p>
  {/snippet}
</ListAndDetail>

<style>
  @layer components {
    .empty {
      color: var(--muted-foreground);
    }
  }
</style>
