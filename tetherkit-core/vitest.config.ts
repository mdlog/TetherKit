import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Vitest replaces CSS with an empty string by default; the UI-kit stylesheet is read as
    // text (`?raw`) by tests that check its rules.
    css: { include: [/tetherkit\.css/] },
  },
});
