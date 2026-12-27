<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import StepIndicator from './StepIndicator.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/StepIndicator',
    component: StepIndicator,
    args: { steps: ['Load', 'Play', 'Compare'], current: null },
  });
</script>

<Story
  name="None current"
  play={async ({ canvas, canvasElement }) => {
    await expect(canvas.getAllByRole('listitem')).toHaveLength(3);
    await expect(canvasElement.querySelector('[aria-current]')).toBeNull();
  }}
/>

<Story
  name="First"
  args={{ current: 0 }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('listitem', { current: 'step' })).toHaveTextContent('Load');
  }}
/>

<Story
  name="Second"
  args={{ current: 1 }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('listitem', { current: 'step' })).toHaveTextContent('Play');
  }}
/>

<Story
  name="Last"
  args={{ current: 2 }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('listitem', { current: 'step' })).toHaveTextContent('Compare');
  }}
/>

<Story name="Second (light)" globals={{ theme: 'light' }} args={{ current: 1 }} />
