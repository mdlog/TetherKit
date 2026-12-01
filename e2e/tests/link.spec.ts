/**
 * Taps made while the phone is linking (controller-reliability Req 1, 2, 12.3), on tether-deck
 * with P2P blocked so the link has to fall back to the relay. Run with `pnpm test:link`.
 */
import type { Page } from '@playwright/test';
import { joinUrl, openHost, openPhone, waitForHostLink } from '../src/layout';
import { expect, test } from '../src/fixtures';

const APP = 'tether-deck';

function deckUrl(): string {
  const deck = process.env.E2E_DECK_URL;
  if (!deck) throw new Error('E2E_DECK_URL is not set (global setup did not run).');
  return deck;
}

function hostSlide(host: Page) {
  return host.locator('.deck-toolbar__count');
}

test('a NEXT tap made while linking reaches the desktop exactly once, and the phone says so', async ({ browser }) => {
  test.setTimeout(process.env.CI ? 120_000 : 60_000);
  const deck = deckUrl();
  const host = await openHost(browser, `${deck}/`, APP);
  await expect(hostSlide(host.page)).toHaveText('1/5');

  const phone = await openPhone(browser, { blockP2P: true });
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
  await expect(hostSlide(host.page)).toHaveText('1/5');

  // The link comes up over the relay: the tap is sent once.
  await waitForHostLink(host.page, /RELAY/);
  await expect(hostSlide(host.page)).toHaveText('2/5', { timeout: 10_000 });
  await expect(phone.getByRole('status').filter({ hasText: 'Sent 1 queued tap' })).toBeVisible();
  await expect(nextButton).not.toHaveClass(/tk-awaiting-link/);
  await expect(phone.getByRole('button', { name: /^HOLD TO LASER/ })).toBeEnabled();

  // Exactly once: nothing else arrives later.
  await phone.waitForTimeout(1500);
  await expect(hostSlide(host.page)).toHaveText('2/5');
});
