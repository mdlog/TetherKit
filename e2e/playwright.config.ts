import { defineConfig } from '@playwright/test';

/**
 * Uses the installed Google Chrome by default (no browser download).
 * E2E_BROWSER_CHANNEL=bundled uses Playwright's own Chromium instead
 * (install it once with `pnpm --filter e2e exec playwright install chromium`).
 */
const channel = process.env.E2E_BROWSER_CHANNEL ?? 'chrome';
const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  // CI runners are slower and have fewer cores.
  workers: ci ? 2 : 3,
  timeout: ci ? 120_000 : 50_000,
  outputDir: './test-results',
  reporter: [['list'], ['./src/layout-reporter.ts']],
  use: {
    ...(channel === 'bundled' ? {} : { channel }),
    launchOptions: {
      // Software WebGL for the phantom-beam corridor in headless Chrome.
      // WebRtcHideLocalIpsWithMdns off: P2P host candidates work on runners without mDNS.
      args: [
        '--enable-unsafe-swiftshader',
        '--use-angle=swiftshader',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
      ],
    },
  },
});
