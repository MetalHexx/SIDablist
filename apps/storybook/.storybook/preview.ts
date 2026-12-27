import type { Decorator, Preview } from '@storybook/svelte-vite';
import '@live-sid/design-system/styles.css';
import { applyTheme, themeById } from '@live-sid/design-system/theming';

/** Applies the toolbar's theme through the same `applyTheme` the app uses. */
const withTheme: Decorator = (story, context) => {
  applyTheme(themeById(String(context.globals.theme)));
  return story();
};

const preview: Preview = {
  decorators: [withTheme],
  globalTypes: {
    theme: {
      description: 'Theme',
      toolbar: {
        title: 'Theme',
        icon: 'circlehollow',
        dynamicTitle: true,
        items: [
          { value: 'dark', title: 'Dark' },
          { value: 'light', title: 'Light' },
        ],
      },
    },
  },
  initialGlobals: { theme: 'dark' },
  parameters: {
    a11y: { test: 'error' },
  },
};

export default preview;
