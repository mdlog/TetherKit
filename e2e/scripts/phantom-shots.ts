/**
 * Screenshots of a phantom-beam hunt, for reviewing the haunting upgrade's look
 * (.kiro/specs/phantom-haunting, written outside Kiro) and for the README.
 *
 *   pnpm --filter e2e shots:phantom [--quality high|low] [--out dir]
 *
 * Starts the relay and phantom-beam (Vite dev build) locally, links a headless phone, and saves
 * 1-lobby, 2-hunt-revealed, 3-uv, 4-stream-150ms, 5-stream-400ms, 6-phone-capture, 7-matron,
 * 8-result and 9-phone-result
 * to e2e/screenshots/phantom/ (or --out). The stream shots step the engine frame by frame, so
 * they show the same moment on every machine. Exits 1 when either page throws or logs a
 * console.error that mentions WebGL, Shader or THREE.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { CHROME_ARGS } from '../src/chrome-args';
import { joinUrl, openHost, openPhone, waitForHostLink } from '../src/layout';
import { startStack } from '../src/servers';

function option(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const quality = option('quality');
if (quality !== undefined && quality !== 'high' && quality !== 'low') throw new Error('--quality must be high or low');
const out = resolve(option('out') ?? fileURLToPath(new URL('../screenshots/phantom/', import.meta.url)));
mkdirSync(out, { recursive: true });

const problems: string[] = [];
const RENDER_ERROR = /WebGL|Shader|THREE/;

/** Steps the engine by hand (its own loop stopped) so a shot shows an exact moment. */
const STEP = (frames: number) => `(() => {
  const engine = window.__phantomEngine;
  cancelAnimationFrame(engine.raf);
  engine.raf = 0;
  for (let i = 0; i < ${frames}; i++) engine.frame(1 / 60, performance.now());
})()`;

const stack = await startStack(['phantom-beam']);
const browser = await chromium.launch({ channel: 'chrome', args: CHROME_ARGS });
// Watch every page from its first script, so shader errors while the engine starts are caught too.
const newContext = browser.newContext.bind(browser);
browser.newContext = async (...args: Parameters<typeof newContext>): Promise<BrowserContext> => {
  const context = await newContext(...args);
  context.on('page', (page: Page) => {
    page.on('pageerror', (error) => problems.push(`${page.url()} pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error' && RENDER_ERROR.test(message.text())) problems.push(`${page.url()} console.error: ${message.text()}`);
    });
  });
  return context;
};

try {
  const base = stack.apps['phantom-beam']!;
  const host = await openHost(browser, `${base}/${quality ? `?quality=${quality}` : ''}`, 'phantom-beam');
  const phone = await openPhone(browser);
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(joinUrl(base, host.room));
  await phone.getByRole('button', { name: 'Connect & Enable Sensors' }).click();
  await waitForHostLink(host.page, /P2P|RELAY/);
  await phone.locator('.tk-linked-flash').waitFor({ state: 'detached', timeout: 5_000 });
  const shoot = (page: Page, name: string) => page.screenshot({ path: join(out, `${name}.png`) });

  await host.page.waitForTimeout(800);
  await shoot(host.page, '1-lobby');

  await host.page.getByRole('button', { name: 'START HUNT' }).click();
  await host.page.waitForFunction('window.__phantomEngine.game.ghosts.length > 0', null, { timeout: 15_000 });
  // Put the first entity in the middle of the corridor, where the centred beam reveals it, 7 m
  // ahead: close enough to see its shader, far enough (touch is at 1.6 m) to stay clear of a scare.
  await host.page.evaluate(
    '(() => { const game = window.__phantomEngine.game; const g = game.ghosts[0]; g.laneX = 0; g.pos.x = 0; g.pos.z = game.playerZ - 7; })()',
  );
  await host.page.waitForTimeout(1500);
  await shoot(host.page, '2-hunt-revealed');

  // Hold UV Surge on the phone with a real press (the button captures the pointer).
  const uv = phone.getByRole('button', { name: /HOLD: UV SURGE/ });
  const box = (await uv.boundingBox())!;
  await phone.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await phone.mouse.down();
  await host.page.waitForTimeout(900);
  await shoot(host.page, '3-uv');

  // Banish it, then step exactly 150 ms and 400 ms into the stream.
  const kind = (await host.page.evaluate('window.__phantomEngine.game.ghosts[0].kind')) as string;
  await host.page.evaluate('window.__phantomEngine.game.ghosts[0].banish = 2');
  await host.page.evaluate(STEP(9));
  await shoot(host.page, '4-stream-150ms');
  await host.page.evaluate(STEP(15));
  await shoot(host.page, '5-stream-400ms');
  await host.page.evaluate('window.__phantomEngine.start()');
  await phone.mouse.up();

  // The phone's capture, held at the moment the lid seals. The real one (checked end to end by
  // test:phantom) has run its 1.6 s while the desktop shots were taken, so replay it.
  await phone.getByRole('img', { name: /^Purified 1 of / }).waitFor({ timeout: 5_000 });
  await phone.evaluate(`window.__phantomShowCapture('${kind}')`);
  await phone.locator('.pc-capture').waitFor({ timeout: 5_000 });
  await phone.evaluate('document.getAnimations().forEach((a) => { a.pause(); a.currentTime = 1250; })');
  await shoot(phone, '6-phone-capture');
  await phone.evaluate('document.getAnimations().forEach((a) => a.play())');

  // The final wave: jump past the Matron's arrival, send the others far back and put her 8 m
  // ahead in the middle of the beam.
  await host.page.evaluate('window.__phantomEngine.game.elapsed = 61.4');
  await host.page.waitForFunction("window.__phantomEngine.game.ghosts.some((g) => g.kind === 'matron')", null, { timeout: 15_000 });
  await host.page.evaluate(`(() => {
    const game = window.__phantomEngine.game;
    for (const g of game.ghosts) if (g.kind !== 'matron') g.pos.z = game.playerZ - 30;
    const matron = game.ghosts.find((g) => g.kind === 'matron');
    matron.laneX = 0; matron.pos.x = 0; matron.pos.z = game.playerZ - 8;
  })()`);
  await host.page.waitForTimeout(1500);
  await shoot(host.page, '7-matron');

  // Let the clock run out.
  await host.page.evaluate('window.__phantomEngine.game.elapsed = 1e6');
  await phone.getByRole('button', { name: /^PLAY AGAIN/ }).waitFor({ timeout: 10_000 });
  await host.page.waitForTimeout(800);
  await shoot(host.page, '8-result');
  await shoot(phone, '9-phone-result');
  console.log(`Saved 9 screenshots to ${out}`);
} finally {
  await browser.close();
  await stack.stop();
}

if (problems.length > 0) {
  console.error(`Render errors:\n${problems.join('\n')}`);
  process.exit(1);
}
