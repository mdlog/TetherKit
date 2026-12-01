/**
 * Taps made while the phone is linking (controller-reliability Req 1, 2, 12.3) and the desktop's
 * "Link details" (Req 6.5), on tether-deck with P2P blocked so the link has to fall back to the
 * relay. Run with `pnpm test:link`.
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { joinUrl, openHost, openPhone, waitForHostLink } from '../src/layout';
import { expect, test } from '../src/fixtures';

const APP = 'tether-deck';
const SHOTS = fileURLToPath(new URL('../screenshots/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });

function deckUrl(): string {
  const deck = process.env.E2E_DECK_URL;
  if (!deck) throw new Error('E2E_DECK_URL is not set (global setup did not run).');
  return deck;
}

function hostSlide(host: Page) {
  return host.locator('.deck-toolbar__count');
}

/**
 * Records every text the page's status regions show. "Sent 1 queued tap" is up for only 1.5 s, and on
 * a slow CI runner the desktop checks before it take longer than that.
 */
const RECORD_NOTICES = `
  window.__notices = new Set();
  new MutationObserver(() => {
    for (const el of document.querySelectorAll('[role="status"]')) {
      const text = (el.textContent || '').trim();
      if (text) window.__notices.add(text);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
`;

function noticesShown(page: Page): Promise<string[]> {
  return page.evaluate('[...window.__notices]') as Promise<string[]>;
}

test('a NEXT tap made while linking reaches the desktop exactly once, and the phone says so', async ({ browser }) => {
  test.setTimeout(process.env.CI ? 120_000 : 60_000);
  const deck = deckUrl();
  const host = await openHost(browser, `${deck}/`, APP);
  await expect(hostSlide(host.page)).toHaveText('1/5');

  const phone = await openPhone(browser, { blockP2P: true });
  await phone.addInitScript({ content: RECORD_NOTICES });
  await phone.goto(joinUrl(deck, host.room));
  await phone.getByRole('button', { name: 'Connect & Enable Sensors' }).click();

  // Still linking: P2P is blocked, and the relay fallback takes about 4 s.
  const badge = phone.locator('.tk-statusbar .tk-badge');
  await expect(badge).toHaveText(/LINKING/, { timeout: 15_000 });
  const nextButton = phone.getByRole('button', { name: /NEXT/ });
  await expect(nextButton).toHaveClass(/tk-awaiting-link/);
  await expect(nextButton).toHaveAttribute('aria-describedby', /.+/);
  await expect(phone.getByRole('button', { name: /^HOLD TO LASER/ })).toBeDisabled();
  await expect(phone.getByRole('button', { name: /^HOLD TO LASER/ })).toContainText('waiting for link');

  await nextButton.click();
  await expect(phone.getByRole('status').filter({ hasText: 'Linking… 1 tap queued' })).toBeVisible();
  await phone.screenshot({ path: `${SHOTS}link-phone-queued.png` });
  await expect(hostSlide(host.page)).toHaveText('1/5');

  // The link comes up over the relay: the tap is sent once.
  await waitForHostLink(host.page, /RELAY/);
  // The desktop says why within 1 s of the fallback (Req 6.5).
  const details = host.page.getByRole('button', { name: 'Link details' });
  await details.click();
  await expect(details).toHaveAttribute('aria-expanded', 'true');
  await expect(host.page.locator('.tk-hud__details')).toContainText(/RELAY: .+ \(decided by (desktop|phone)\)/, { timeout: 1000 });
  await host.page.screenshot({ path: `${SHOTS}link-host-details.png` });
  await expect(hostSlide(host.page)).toHaveText('2/5', { timeout: 10_000 });
  await expect.poll(async () => (await noticesShown(phone)).some((t) => t.includes('Sent 1 queued tap'))).toBe(true);
  await expect(nextButton).not.toHaveClass(/tk-awaiting-link/);
  await expect(phone.getByRole('button', { name: /^HOLD TO LASER/ })).toBeEnabled();

  // Exactly once: nothing else arrives later.
  await phone.waitForTimeout(1500);
  await expect(hostSlide(host.page)).toHaveText('2/5');
});

test('a tap queued while the link never comes up expires after 6 s, the phone says so, and the desktop never gets it', async ({ browser }) => {
  test.setTimeout(process.env.CI ? 120_000 : 60_000);
  const deck = deckUrl();
  const host = await openHost(browser, `${deck}/`, APP);
  await expect(hostSlide(host.page)).toHaveText('1/5');

  // P2P is blocked and every relay frame on the phone's socket is dropped, in both directions:
  // signaling still works, but no link can come up, so the queued tap must expire (Req 2.4).
  const phone = await openPhone(browser, { blockP2P: true });
  const isRelayFrame = (message: string | Buffer) => {
    try {
      return (JSON.parse(String(message)) as { t?: string }).t === 'relay_frame';
    } catch {
      return false;
    }
  };
  await phone.routeWebSocket(/\/tether-signal/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      if (!isRelayFrame(message)) server.send(message);
    });
    server.onMessage((message) => {
      if (!isRelayFrame(message)) ws.send(message);
    });
  });
  await phone.goto(joinUrl(deck, host.room));
  await phone.getByRole('button', { name: 'Connect & Enable Sensors' }).click();
  await expect(phone.locator('.tk-statusbar .tk-badge')).toHaveText(/LINKING/, { timeout: 15_000 });

  const queuedAt = Date.now();
  await phone.getByRole('button', { name: /NEXT/ }).click();
  await expect(phone.getByRole('status').filter({ hasText: 'Linking… 1 tap queued' })).toBeVisible();
  const expired = phone.getByRole('status').filter({ hasText: '1 tap was not sent: the link took too long' });
  await expect(expired).toBeVisible({ timeout: 15_000 });
  expect(Date.now() - queuedAt).toBeGreaterThanOrEqual(5500);
  await phone.screenshot({ path: `${SHOTS}link-phone-expired.png` });
  await expect(phone.getByRole('button', { name: /NEXT/ })).toHaveClass(/tk-awaiting-link/);
  await expect(hostSlide(host.page)).toHaveText('1/5');
});
