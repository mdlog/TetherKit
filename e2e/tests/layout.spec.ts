/**
 * Phone controller layout guard: tether-protocol Req 13, phantom-beam Req 10, tether-deck Req 6,
 * and landscape (controller-reliability Req 4): every size in PHONE_SIZES and LANDSCAPE_SIZES.
 * Run with `pnpm test:layout` from the repo root.
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '../src/fixtures';
import { ROWS_ATTACHMENT, joinUrl, openHost, openPhone, reopenPairing, sweep, waitForHostLink, type LayoutRow } from '../src/layout';

const SHOTS = fileURLToPath(new URL('../screenshots/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });
const shot = (app: string) => (size: string) => `${SHOTS}${app}-${size}.png`;

function urls(): { deck: string; phantom: string } {
  const deck = process.env.E2E_DECK_URL;
  const phantom = process.env.E2E_PHANTOM_URL;
  if (!deck || !phantom) throw new Error('E2E_DECK_URL / E2E_PHANTOM_URL are not set (global setup did not run).');
  return { deck, phantom };
}

/** Attaches the measured rows for the results table, even if a later step of the test failed. */
async function attach(rows: LayoutRow[]): Promise<void> {
  await test.info().attach(ROWS_ATTACHMENT, { body: JSON.stringify(rows), contentType: 'application/json' });
}

function expectNoProblems(rows: LayoutRow[]): void {
  const failing = rows.filter((r) => r.fails.length > 0).map((r) => `${r.run} @ ${r.size}: ${r.fails.join('')} (${r.details[0]})`);
  expect(failing, 'layout problems').toEqual([]);
}

test('phantom-beam controller: P2P lobby, P2P hunt, RELAY hunt, result', async ({ browser }) => {
  // The hunt runs its full 60 s so the result screen (PLAY AGAIN) is checked too.
  test.setTimeout(240_000);
  const { phantom } = urls();
  const rows: LayoutRow[] = [];
  try {
    const host = await openHost(browser, `${phantom}/`, 'phantom-beam');
    const phone = await openPhone(browser);
    await phone.goto(joinUrl(phantom, host.room));
    await phone.getByRole('button', { name: 'Connect & Enable Sensors' }).click();
    await expect(phone.getByRole('button', { name: /^START HUNT/ })).toBeEnabled({ timeout: 20_000 });
    // Chrome has the Vibration API, so the haptic test names the motor (Req 13.5).
    await expect(phone.getByRole('button', { name: 'Test the vibration motor' })).toBeVisible();
    rows.push(...(await sweep(phone, 'phantom-beam · P2P · lobby', ['START HUNT'], shot('phantom-beam-lobby'))));

    // Start from the desktop, so a phone layout that hides START HUNT cannot stop the rest of the check.
    await host.page.getByRole('button', { name: 'START HUNT' }).click();
    await expect(phone.getByRole('button', { name: /^HOLD: UV SURGE/ })).toBeAttached({ timeout: 10_000 });
    rows.push(...(await sweep(phone, 'phantom-beam · P2P · hunt', ['HOLD: UV SURGE'])));
    await phone.context().close();

    // Same room, a different phone whose P2P is blocked: the QR is single-use, so the host pairs a
    // different phone first. The link falls back to the relay and the badge says RELAY.
    const next = await reopenPairing(host, 'phantom-beam');
    const relayPhone = await openPhone(browser, { blockP2P: true });
    await relayPhone.goto(joinUrl(phantom, next));
    await relayPhone.getByRole('button', { name: 'Connect & Enable Sensors' }).click();
    await waitForHostLink(host.page, /RELAY/);
    await expect(relayPhone.getByRole('button', { name: /^HOLD: UV SURGE/ })).toBeEnabled({ timeout: 15_000 });
    await expect(relayPhone.locator('.tk-statusbar .tk-badge')).toContainText('RELAY');
    rows.push(...(await sweep(relayPhone, 'phantom-beam · RELAY · hunt', ['HOLD: UV SURGE'], shot('phantom-beam-hunt'))));

    await expect(relayPhone.getByRole('button', { name: /^PLAY AGAIN/ })).toBeVisible({ timeout: 90_000 });
    rows.push(...(await sweep(relayPhone, 'phantom-beam · RELAY · result', ['PLAY AGAIN'], shot('phantom-beam-result'))));
  } finally {
    await attach(rows);
  }
  expectNoProblems(rows);
});

test('phantom-beam controller: long badge label (RECONNECTING…)', async ({ browser }) => {
  const { phantom } = urls();
  const phone = await openPhone(browser);
  // Every signaling socket is closed at once, which is exactly what a dropped network looks like.
  await phone.routeWebSocket(/tether-signal/, (ws) => ws.close());
  // No Vibration API, like iPhone Safari: the haptic test must show the audio fallback (Req 13.5).
  await phone.addInitScript(() => {
    delete (Navigator.prototype as { vibrate?: unknown }).vibrate;
  });
  await phone.goto(`${phantom}/control?room=ABCDEF&token=e2e`);
  await phone.getByRole('button', { name: 'Connect & Enable Sensors' }).click();
  await expect(phone.locator('.tk-statusbar .tk-badge')).toContainText('RECONNECTING', { timeout: 15_000 });
  await expect(phone.getByRole('button', { name: /^Test feedback: no vibration motor/ })).toBeVisible();
  const rows = await sweep(phone, 'phantom-beam · RECONNECTING…', ['START HUNT'], shot('phantom-beam-reconnecting'));
  await attach(rows);
  expectNoProblems(rows);
});

test('tether-deck controller: P2P slides and inspector', async ({ browser }) => {
  const { deck } = urls();
  const host = await openHost(browser, `${deck}/`, 'tether-deck');
  const phone = await openPhone(browser);
  await phone.goto(joinUrl(deck, host.room));
  await phone.getByRole('button', { name: 'Connect & Enable Sensors' }).click();
  await waitForHostLink(host.page, /P2P|RELAY/);
  await expect(phone.locator('.dc')).toBeVisible();
  const rows: LayoutRow[] = [];
  try {
    rows.push(...(await sweep(phone, 'tether-deck · P2P · slides', ['NEXT', 'HOLD TO LASER'], shot('tether-deck'))));
    await phone.setViewportSize({ width: 360, height: 640 });
    await phone.getByRole('button', { name: '3D Inspector' }).click();
    await expect(phone.getByRole('button', { name: '3D Inspector' })).toHaveAttribute('aria-pressed', 'true');
    rows.push(...(await sweep(phone, 'tether-deck · P2P · inspector', ['HOLD TO ORBIT', 'ZOOM +'], shot('tether-deck-inspector'))));
  } finally {
    await attach(rows);
  }
  expectNoProblems(rows);
});
