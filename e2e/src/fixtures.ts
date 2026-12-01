/**
 * `test` with a guard that fails the test on any uncaught page error or console error in
 * any page the test opens (pairing-security Req 12, design "Every spec gets a fixture").
 * Tests create their own browser contexts, so the guard wraps `browser.newContext`.
 */
import { test as base, expect, type BrowserContext } from '@playwright/test';

export { expect };

export const test = base.extend<{ allowConsoleErrors: RegExp[]; pageErrorGuard: void }>({
  /** Console errors a test expects, for example a WebSocket the test itself blocks. */
  allowConsoleErrors: [[], { option: true }],
  pageErrorGuard: [
    async ({ browser, allowConsoleErrors }, use) => {
      const errors: string[] = [];
      const watch = (context: BrowserContext) => {
        context.on('page', (page) => {
          page.on('pageerror', (error) => errors.push(`${page.url()} pageerror: ${error.message}`));
          page.on('console', (message) => {
            if (message.type() !== 'error') return;
            const text = message.text();
            if (allowConsoleErrors.some((pattern) => pattern.test(text))) return;
            errors.push(`${page.url()} console.error: ${text}`);
          });
        });
      };
      const original = browser.newContext.bind(browser);
      browser.newContext = async (...args: Parameters<typeof original>) => {
        const context = await original(...args);
        watch(context);
        return context;
      };
      try {
        await use();
      } finally {
        browser.newContext = original;
      }
      expect(errors, 'page or console errors').toEqual([]);
    },
    { auto: true },
  ],
});
