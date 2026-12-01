import { defineConfig } from '@playwright/test';

/**
 * Uses the installed Google Chrome by default (no browser download).
 * E2E_BROWSER_CHANNEL=bundled uses Playwright's own Chromium instead
 * (install it once with `pnpm --filter e2e exec playwright install chromium`).
 */
const channel = process.env.E2E_BROWSER_CHANNEL ?? 'chrome';

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  workers: 3,
  timeout: 50_000,
  outputDir: './test-results',
  reporter: [['list'], ['./src/layout-reporter.ts']],
  use: {
    ...(channel === 'bundled' ? {} : { channel }),
    launchOptions: {
      // Software WebGL for the phantom-beam corridor in headless Chrome.
      args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'],
    },
  },
});
