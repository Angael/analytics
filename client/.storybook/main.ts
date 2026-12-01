import type { StorybookConfig } from '@storybook/html-vite'

// Dev-only playground for the feedback dialog and error capture. Not part of the published package (only dist/ is).
const config: StorybookConfig = {
  stories: ['../stories/*.stories.ts'],
  framework: { name: '@storybook/html-vite', options: {} },
}
export default config
