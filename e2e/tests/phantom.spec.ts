/**
 * The phantom-beam haunting upgrade end to end (.kiro/specs/phantom-haunting, written outside Kiro):
 * a banished entity is caught in a jar on the phone. Run with `pnpm test:phantom`.
 * The e2e stack serves Vite dev builds, which expose `window.__phantomEngine` on the desktop.
 * One worker (see the script): each test runs a WebGL hunt, and two at once starve a 2-CPU runner.
 */
import {
  ALL_SIZES,
  joinUrl,
  openHost,
  openPhone,
  waitForHostLink,
} from "../src/layout";
import { expect, test } from "../src/fixtures";

const APP = "phantom-beam";

// Close each test's pages, or its WebGL hunt keeps rendering into the next test.
test.afterEach(async ({ browser }) => {
  await Promise.all(browser.contexts().map((context) => context.close()));
});

function phantomUrl(): string {
  const url = process.env.E2E_PHANTOM_URL;
  if (!url)
    throw new Error("E2E_PHANTOM_URL is not set (global setup did not run).");
  return url;
}

test("a banished entity is caught in a jar on the phone", async ({
  browser,
}) => {
  test.setTimeout(process.env.CI ? 120_000 : 60_000);
  const base = phantomUrl();
  const host = await openHost(browser, `${base}/`, APP);
  const phone = await openPhone(browser);
  await phone.goto(joinUrl(base, host.room));
  await phone.getByRole("button", { name: "Connect & Enable Sensors" }).click();
  await waitForHostLink(host.page, /P2P|RELAY/);
  await host.page.getByRole("button", { name: "START HUNT" }).click();

  await expect
    .poll(
      () => host.page.evaluate("window.__phantomEngine.game.ghosts.length"),
      { timeout: 15_000 }
    )
    .toBeGreaterThan(0);
  // 2, not 1: one frame of decay runs before the banish check.
  await host.page.evaluate("window.__phantomEngine.game.ghosts[0].banish = 2");

  await expect(
    phone.getByRole("img", { name: /^Purified 1 of \d+$/ })
  ).toBeVisible({ timeout: 5_000 });
  await expect(phone.locator(".pc-capture")).toBeVisible();
  // The jar and the "… CAUGHT" line both fit inside the overlay (which clips what does not).
  const inside = await phone.evaluate(`(() => {
    const box = document.querySelector('.pc-capture').getBoundingClientRect();
    return ['.pc-capture__jar', '.pc-capture__label'].map((q) => {
      const r = document.querySelector(q).getBoundingClientRect();
      return r.height > 0 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5;
    });
  })()`);
  expect(inside).toEqual([true, true]);
  await expect(phone.locator(".pc-capture")).toHaveCount(0, { timeout: 3_000 });

  // The Matron fills a large jar (spec G3.2): replay a Wraith's capture and hers, and compare.
  const replay = async (kind: string) => {
    await phone.evaluate(`window.__phantomShowCapture('${kind}')`);
    await expect(phone.locator(".pc-capture")).toBeVisible();
    const sizes = await phone.evaluate(`(() => {
      const box = document.querySelector('.pc-capture').getBoundingClientRect();
      const jar = document.querySelector('.pc-capture__jar').getBoundingClientRect();
      const label = document.querySelector('.pc-capture__label').getBoundingClientRect();
      const fits = (r) => r.height > 0 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5;
      return { jar: jar.height, fits: fits(jar) && fits(label) };
    })()`);
    await expect(phone.locator(".pc-capture")).toHaveCount(0, { timeout: 3_000 });
    return sizes as { jar: number; fits: boolean };
  };
  const wraith = await replay("wraith");
  const matron = await replay("matron");
  expect(matron.jar).toBeGreaterThanOrEqual(wraith.jar * 1.25);
  expect(matron.fits).toBe(true);
  for (const size of [{ width: 320, height: 568 }, { width: 640, height: 360 }]) {
    await phone.setViewportSize(size);
    expect((await replay("matron")).fits, `${size.width}×${size.height}`).toBe(true);
  }
});

test("a jump scare never makes either page scroll, even on a landscape phone", async ({
  browser,
}) => {
  test.setTimeout(process.env.CI ? 120_000 : 60_000);
  const base = phantomUrl();
  const host = await openHost(browser, `${base}/`, APP);
  const phone = await openPhone(browser);
  await phone.goto(joinUrl(base, host.room));
  await phone.getByRole("button", { name: "Connect & Enable Sensors" }).click();
  await waitForHostLink(host.page, /P2P|RELAY/);
  await phone.setViewportSize({ width: 932, height: 430 });
  await host.page.getByRole("button", { name: "START HUNT" }).click();
  await expect
    .poll(
      () => host.page.evaluate("window.__phantomEngine.game.ghosts.length"),
      { timeout: 15_000 }
    )
    .toBeGreaterThan(0);
  // Put the first entity right in front of the player: it touches, and the scare plays on both screens.
  await host.page.evaluate(
    "(() => { const g = window.__phantomEngine.game; g.ghosts[0].pos.z = g.playerZ - 1.7; })()"
  );
  await expect(phone.locator(".pc-scare")).toBeVisible({ timeout: 5_000 });
  // Strict: the scare face is 120vw wide and the phone shakes ±1 px while touched; neither may add a scroll.
  const overflow = `(() => {
    const doc = document.scrollingElement || document.documentElement;
    return [doc.scrollWidth - doc.clientWidth, doc.scrollHeight - doc.clientHeight];
  })()`;
  for (let i = 0; i < 12; i++) {
    for (const page of [phone, host.page]) {
      const [x, y] = (await page.evaluate(overflow)) as [number, number];
      expect([x, y]).toEqual([0, 0]);
    }
    await phone.waitForTimeout(100);
  }
});

test("the EMF panel and its readout stay whole at every phone size, beside the stats", async ({
  browser,
}) => {
  test.setTimeout(process.env.CI ? 120_000 : 60_000);
  const base = phantomUrl();
  const host = await openHost(browser, `${base}/`, APP);
  const phone = await openPhone(browser);
  await phone.goto(joinUrl(base, host.room));
  await phone.getByRole("button", { name: "Connect & Enable Sensors" }).click();
  await waitForHostLink(host.page, /P2P|RELAY/);
  await host.page.getByRole("button", { name: "START HUNT" }).click();
  await expect(phone.locator(".pc-stats")).toBeVisible();
  const problems: string[] = [];
  const check = async (screen: string) => {
    for (const [width, height] of ALL_SIZES) {
      await phone.setViewportSize({ width, height });
      await phone.waitForTimeout(200);
      const found = (await phone.evaluate(`(() => {
      const box = (q) => document.querySelector(q).getBoundingClientRect();
      const emf = box('.emf'), stats = box('.pc-stats'), readout = box('.emf__readout'), leds = box('.emf__leds');
      const out = [];
      const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      if (overlaps(emf, stats)) out.push('the stats row covers the EMF panel');
      for (const [name, r] of [['readout', readout], ['LEDs', leds]]) {
        if (r.height < 1 || r.top < emf.top - 0.5 || r.bottom > emf.bottom + 0.5) out.push('the EMF ' + name + ' is cut off');
      }
      return out;
    })()`)) as string[];
      for (const problem of found)
        problems.push(`${screen} ${width}×${height}: ${problem}`);
    }
  };
  await check("hunt");
  // End the hunt (the clock runs out) and check the result screen, where the result block takes room.
  await host.page.evaluate("window.__phantomEngine.game.elapsed = 1e6");
  await expect(phone.getByRole("button", { name: "PLAY AGAIN" })).toBeVisible({
    timeout: 10_000,
  });
  await check("result");
  expect(problems).toEqual([]);
});

test('the final wave reaches the phone', async ({ browser }) => {
  test.setTimeout(process.env.CI ? 120_000 : 60_000);
  const base = phantomUrl();
  const host = await openHost(browser, `${base}/`, APP);
  const phone = await openPhone(browser);
  await phone.goto(joinUrl(base, host.room));
  await phone.getByRole('button', { name: 'Connect & Enable Sensors' }).click();
  await waitForHostLink(host.page, /P2P|RELAY/);
  await host.page.getByRole('button', { name: 'START HUNT' }).click();
  await expect(phone.getByText('WAVE 1 · THE CORRIDOR STIRS')).toBeVisible({ timeout: 10_000 });
  // Half a second before the final wave's deadline.
  await host.page.evaluate('window.__phantomEngine.game.elapsed = 59.5');
  // Each card lives about 2 s, so watch both screens at once.
  await Promise.all([
    expect(phone.getByRole('status').filter({ hasText: 'FINAL WAVE · THE MATRON' })).toBeVisible({ timeout: 10_000 }),
    expect(host.page.getByRole('status').filter({ hasText: 'FINAL WAVE · THE MATRON' })).toBeVisible({ timeout: 10_000 }),
  ]);
});

/**
 * Taps every gain node that reaches the phone's speakers: through a 300 Hz high-pass (what a phone
 * speaker can play) into an analyser. Tap 0 is the core synth's master; later taps are hand voices.
 */
const SPEAKER_TAP = `(() => {
  window.__taps = [];
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    const out = connect.call(this, dest, ...rest);
    if (dest instanceof AudioDestinationNode && this instanceof GainNode) {
      const hp = this.context.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 300;
      const an = this.context.createAnalyser();
      an.fftSize = 2048;
      connect.call(this, hp);
      connect.call(hp, an);
      window.__taps.push({ an, rms: 0, peak: 0 });
    }
    return out;
  };
  window.__sample = () => {
    for (const t of window.__taps) {
      const b = new Float32Array(t.an.fftSize);
      t.an.getFloatTimeDomainData(b);
      let s = 0;
      for (const x of b) { s += x * x; t.peak = Math.max(t.peak, Math.abs(x)); }
      t.rms = Math.max(t.rms, Math.sqrt(s / b.length));
    }
  };
  window.__voice = () => {
    const t = window.__taps[window.__taps.length - 1];
    return { taps: window.__taps.length, db: 20 * Math.log10(t.rms || 1e-9), peak: t.peak };
  };
})()`;

test("a locked entity's voice is clearly audible from the phone's speaker", async ({ browser }) => {
  test.setTimeout(process.env.CI ? 120_000 : 60_000);
  const base = phantomUrl();
  const host = await openHost(browser, `${base}/`, APP);
  const phone = await openPhone(browser);
  await phone.addInitScript(SPEAKER_TAP);
  await phone.goto(joinUrl(base, host.room));
  await phone.getByRole("button", { name: "Connect & Enable Sensors" }).click();
  await waitForHostLink(host.page, /P2P|RELAY/);
  await host.page.getByRole("button", { name: "START HUNT" }).click();
  await expect
    .poll(() => host.page.evaluate("window.__phantomEngine.game.ghosts.length"), { timeout: 15_000 })
    .toBeGreaterThan(0);

  // Hold each kind in the middle of the beam and measure the loudest 2048-sample window of its voice
  // over about 2 s: 14 m ahead (a typical lock) must be clearly heard; 6 m ahead and nearly banished
  // (the growl's cutoff and pitch at their highest) must not clip.
  for (const [kind, distance, banish] of [
    ["wraith", 14, 0],
    ["mimic", 14, 0],
    ["matron", 14, 0],
    ["mimic", 6, 0.9],
  ] as const) {
    const pin = `(() => { const g = window.__phantomEngine.game; for (const e of g.ghosts) { e.kind = '${kind}'; e.laneX = 0; e.pos.x = 0; e.pos.z = g.playerZ - ${distance}; e.banish = ${banish}; } })()`;
    await host.page.evaluate(pin);
    await expect.poll(() => host.page.evaluate("window.__phantomEngine.game.lockedId !== null"), { timeout: 15_000 }).toBe(true);
    await phone.waitForTimeout(800);
    await phone.evaluate("window.__taps.forEach((t) => { t.rms = 0; t.peak = 0; })");
    for (let i = 0; i < 30; i++) {
      await host.page.evaluate(pin);
      await phone.evaluate("window.__sample()");
      await phone.waitForTimeout(60);
    }
    const voice = (await phone.evaluate("window.__voice()")) as { taps: number; db: number; peak: number };
    expect(voice.taps, `${kind}: a hand voice was built`).toBeGreaterThan(1);
    expect(voice.db, `${kind} at ${distance} m: level above 300 Hz (dBFS)`).toBeGreaterThanOrEqual(-30);
    expect(voice.peak, `${kind} at ${distance} m, banish ${banish}: no clipping`).toBeLessThan(0.9);
  }
});
