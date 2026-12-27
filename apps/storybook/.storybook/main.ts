import type { StorybookConfig } from '@storybook/svelte-vite';

const config: StorybookConfig = {
  framework: '@storybook/svelte-vite',
  stories: ['../../design-system/src/**/*.stories.svelte', '../../ui/src/**/*.stories.svelte'],
  addons: ['@storybook/addon-a11y', '@storybook/addon-vitest'],
};

export default config;
