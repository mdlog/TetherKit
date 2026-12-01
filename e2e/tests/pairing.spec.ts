/**
 * Single-use pairing, end to end (pairing-security Req 12.1), on tether-deck, where a QR on
 * a projector is the real risk. Run with `pnpm test:pairing` from the repo root.
 */
import type { Page } from '@playwright/test';
import { joinUrl, openHost, openPhone, reopenPairing, waitForHostLink } from '../src/layout';
import { expect, test } from '../src/fixtures';

const APP = 'tether-deck';
const ROOM_CLAIMED_TEXT =
  "This desktop is already paired with another phone. To use this phone, choose 'Pair a different phone' on the desktop and scan the new code.";
const UNPAIRED_TEXT = 'The desktop paired a different phone. Scan the new code to reconnect this one.';
const NOT_FOUND_TEXT = 'Room not found or expired.';

function deckUrl(): string {
  const deck = process.env.E2E_DECK_URL;
  if (!deck) throw new Error('E2E_DECK_URL is not set (global setup did not run).');
  return deck;
}

async function connect(phone: Page): Promise<void> {
  await phone.getByRole('button', { name: 'Connect & Enable Sensors' }).click();
}

/** The deck controller (slides remote) is on screen. */
async function expectLinked(phone: Page): Promise<void> {
  await expect(phone.locator('.dc')).toBeVisible({ timeout: 20_000 });
}

/** No pairing secret is visible on the host: no QR, no code, no "Show QR", no "Copy link". */
async function expectNoSecretOnHost(host: Page): Promise<void> {
  await expect(host.locator('.tk-card__qr')).toHaveCount(0);
  await expect(host.locator('.tk-card__code')).toHaveCount(0);
  await expect(host.getByRole('button', { name: 'Show QR' })).toHaveCount(0);
  await expect(host.getByRole('button', { name: 'Copy link' })).toHaveCount(0);
}

test('a QR pairs one phone only, survives a reload, and can be handed to a different phone', async ({ browser }) => {
  test.setTimeout(process.env.CI ? 180_000 : 120_000);
  const deck = deckUrl();
  const host = await openHost(browser, `${deck}/`, APP);
  const firstQr = joinUrl(deck, host.room);

  // 1. The presenter's phone links, and the QR leaves the projector.
  const phone = await openPhone(browser);
  await phone.goto(firstQr);
  await connect(phone);
  await expectLinked(phone);
  await waitForHostLink(host.page, /P2P|RELAY/);
  await expectNoSecretOnHost(host.page);
  await expect(host.page.getByRole('button', { name: 'Pair a different phone' })).toBeVisible();

  // 2. Someone in the audience opens the same QR: refused, and the host is told.
  const intruder = await openPhone(browser);
  await intruder.goto(firstQr);
  await connect(intruder);
  await expect(intruder.getByRole('alert')).toHaveText(ROOM_CLAIMED_TEXT);
  await expect(host.page.getByRole('status').filter({ hasText: /^1 device was refused/ })).toBeVisible();
  await expectLinked(phone);

  // The phone goes away: the host stays compact and shows no QR.
  await phone.goto('about:blank');
  await expect(host.page.getByText('Phone disconnected, waiting for it to reconnect')).toBeVisible({ timeout: 10_000 });
  await expectNoSecretOnHost(host.page);

  // 3. The presenter's phone comes back and rejoins without scanning (its resume secret).
  await phone.goto(firstQr);
  await connect(phone);
  await expectLinked(phone);
  await waitForHostLink(host.page, /P2P|RELAY/);
  await phone.reload();
  await connect(phone);
  await expectLinked(phone);
  await waitForHostLink(host.page, /P2P|RELAY/);

  // 4. "Pair a different phone": the old phone is unpaired, a new phone links with the new QR,
  //    and the old QR is useless.
  const second = await reopenPairing(host, APP);
  expect(second.roomId).not.toBe(host.room.roomId);
  await expect(phone.getByRole('alert')).toHaveText(UNPAIRED_TEXT, { timeout: 10_000 });

  const newPhone = await openPhone(browser);
  await newPhone.goto(joinUrl(deck, second));
  await connect(newPhone);
  await expectLinked(newPhone);
  await waitForHostLink(host.page, /P2P|RELAY/);

  const stale = await openPhone(browser);
  await stale.goto(firstQr);
  await connect(stale);
  await expect(stale.getByRole('alert')).toContainText(NOT_FOUND_TEXT);
  await expect(host.page.getByRole('status').filter({ hasText: /^1 device was refused/ })).toBeVisible();
  await expectLinked(newPhone);
});
