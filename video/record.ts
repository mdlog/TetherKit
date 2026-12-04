/**
 * Films every beat that is not real-device footage, timed by the narration:
 * - cards (02, 03, 07, 11, 12) from cards.html, revealed step by step at phrases of the narration;
 * - live captures on the production tether-deck: 08 relay fallback, 09 single-use pairing,
 *   10 Virtual Phone. The desktop and each phone are separate recordings (one context each).
 *
 * Each beat writes out/clips/<id>/*.webm and out/clips/<id>.json: for every track, the file and
 * the offset (s) in it where the beat starts, so build.py can trim without guessing.
 * The real-device beats (01, 04, 05, 06) are cut from the owner's camera footage by build.py.
 *
 *   cd e2e && npx tsx ../video/record.ts [beat ids...]      # all filmed beats by default
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import pw from '../e2e/node_modules/@playwright/test/index.js';
import type { Browser, BrowserContext, Page } from '../e2e/node_modules/@playwright/test/index.js';
const { chromium } = pw;
import { BLOCK_P2P, CURSOR_SCRIPT, DESK, GPU_ARGS, PHONE, POSE_SCRIPT, PROD, TOUCH_SCRIPT, joinUrl, sleep, type Room } from './lib.ts';
import { OUT_DIR, VIDEO_DIR, readTake } from './script.ts';

interface Word { start: number; end: number; text: string }
interface IndexRow { id: string; delayMs: number; segmentS: number; audioS: number }
interface Track { file: string; offsetS: number; fromS?: number; toS?: number }

const ROOT = new URL('..', import.meta.url).pathname;
const CLIPS = `${OUT_DIR}clips/`;
const index: IndexRow[] = JSON.parse(readFileSync(`${OUT_DIR}audio/index.json`, 'utf8'));
const narration: { id: string; minVisualMs: number }[] = JSON.parse(readFileSync(`${OUT_DIR}narration.json`, 'utf8'));

/** Extra hold on beats whose picture needs to stay up after the voice (an answer column, a panel). */
const HOLD_S: Record<string, number> = { '03-gap': 16.2, '08-fallback': 12.6, '09-pairing': 12.4, '10-virtual': 9.2 };

function beat(id: string) {
  const row = index.find((r) => r.id === id);
  if (!row) throw new Error(`${id}: not in audio/index.json (run tts.py)`);
  const words: Word[] = JSON.parse(readFileSync(`${OUT_DIR}audio/${id}.words.json`, 'utf8'));
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]/g, '');
  /** Seconds from the beat's start to where `phrase` begins in the narration. */
  const at = (phrase: string): number => {
    const want = phrase.split(/\s+/).map(norm).filter(Boolean);
    for (let i = 0; i + want.length <= words.length; i++) {
      if (want.every((w, k) => norm(words[i + k]!.text) === w)) return row.delayMs / 1000 + words[i]!.start;
    }
    throw new Error(`${id}: phrase not in narration: "${phrase}"`);
  };
  const minS = (narration.find((n) => n.id === id)?.minVisualMs ?? 0) / 1000;
  const lengthS = Math.max(row.segmentS, minS, HOLD_S[id] ?? 0);
  return { id, at, lengthS };
}

/** Runs each step when its time (s after t0) comes, in order. */
async function timeline(t0: number, steps: [number, () => Promise<unknown> | unknown][]) {
  for (const [t, fn] of steps.sort((a, b) => a[0] - b[0])) {
    const wait = t0 + t * 1000 - Date.now();
    if (wait > 0) await sleep(wait);
    await fn();
  }
}

async function until(t0: number, s: number) {
  const wait = t0 + s * 1000 - Date.now();
  if (wait > 0) await sleep(wait);
}

/** A recorded context; `created` is when its video starts (the page's creation). */
async function recorded(browser: Browser, dir: string, kind: 'desk' | 'phone', init: string[] = []) {
  const size = kind === 'desk' ? DESK : PHONE;
  const ctx = await browser.newContext({
    viewport: size,
    recordVideo: { dir, size },
    ...(kind === 'phone' ? { isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : {}),
  });
  for (const content of init) await ctx.addInitScript({ content });
  const page = await ctx.newPage();
  return { ctx, page, created: Date.now() };
}

async function saveVideo(rec: { ctx: BrowserContext; page: Page; created: number }, target: string, t0: number, extra: Partial<Track> = {}): Promise<Track> {
  const video = rec.page.video();
  await rec.ctx.close();
  if (!video) throw new Error('no video');
  renameSync(await video.path(), target);
  return { file: target.slice(OUT_DIR.length), offsetS: (t0 - rec.created) / 1000, ...extra };
}

async function waitRoom(page: Page, app: string): Promise<Room> {
  await page.waitForFunction(`/^[A-Z0-9]{3} [A-Z0-9]{3}$/.test(document.querySelector('.tk-card__code')?.textContent ?? '')`, null, { timeout: 30_000 });
  const h = await page.waitForFunction(
    `(() => { const s = JSON.parse(sessionStorage.getItem('tetherkit:${app}:room') ?? 'null'); return s && s.roomId && s.token ? { roomId: s.roomId, token: s.token } : null; })()`,
    null,
    { timeout: 30_000 },
  );
  return (await h.jsonValue()) as Room;
}

const badgeIs = (page: Page, re: RegExp, timeout = 30_000) =>
  page.waitForFunction(`new RegExp(${JSON.stringify(re.source)}).test(document.querySelector('.tk-hud .tk-badge')?.textContent ?? '')`, null, { timeout });

/** Moves the visible desktop cursor to an element in a few steps, then clicks it. */
async function clickWithCursor(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`not on screen: ${selector}`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 });
  await sleep(250);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

function writeBeat(id: string, lengthS: number, tracks: Record<string, Track | Track[]>, notes: Record<string, unknown> = {}) {
  writeFileSync(`${CLIPS}${id}.json`, JSON.stringify({ id, lengthS, tracks, ...notes }, null, 1));
  console.log(`  ${id}: ${lengthS.toFixed(2)} s`, JSON.stringify(notes));
}

// ---------------------------------------------------------------------------------------------
// Cards

const CODE = {
  channels: readFileSync(`${ROOT}tetherkit-core/src/transport/rtc-session.ts`, 'utf8').split('\n').slice(134, 136).map((l) => l.trim()).join('\n'),
  spec: readFileSync(`${ROOT}.kiro/specs/tether-protocol/requirements.md`, 'utf8').split('\n').filter((l) => /^1\. WHEN the user taps "Connect & Enable Sensors"|^4\. THE decoder SHALL never throw/.test(l)).join('\n\n'),
  steering: readFileSync(`${ROOT}.kiro/steering/sensor-browser-safety.md`, 'utf8').split('\n').slice(0, 4).join('\n') + '\n\n' + readFileSync(`${ROOT}.kiro/steering/sensor-browser-safety.md`, 'utf8').split('\n').find((l) => l.startsWith('1. '))!,
  hook: readFileSync(`${ROOT}.kiro/hooks/run-core-pbt-on-edit.json`, 'utf8').split('\n').filter((l) => /"(name|trigger|matcher|type|command)"/.test(l)).map((l) => l.trim()).join('\n'),
};

async function card(browser: Browser, id: string, section: string, plan: (at: (p: string) => number) => [number, string][], fills: Record<string, string> = {}) {
  const b = beat(id);
  const dir = `${CLIPS}${id}/`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const rec = await recorded(browser, dir, 'desk');
  await rec.page.goto(`file://${VIDEO_DIR}cards.html#${section}`, { waitUntil: 'load' });
  for (const [k, v] of Object.entries(fills)) await rec.page.evaluate(([k, v]) => (window as any).fill(k, v), [k, v]);
  await rec.page.evaluate(`document.fonts.ready`);
  await sleep(600);
  const t0 = Date.now();
  await timeline(t0, plan(b.at).map(([t, js]) => [t, () => rec.page.evaluate(js)]));
  await until(t0, b.lengthS + 0.3);
  const desk = await saveVideo(rec, `${dir}desk.webm`, t0);
  writeBeat(id, b.lengthS, { desk });
}

async function cards(browser: Browser, ids: Set<string>) {
  const take = readTake() as any;
  if (ids.has('02-problem')) {
    await card(browser, '02-problem', 'problem', (at) => [[0, 'step(0)'], [at('Webcam tracking'), 'step(1)'], [at('A companion app'), 'step(2)'], [at('Yet everyone'), 'step(3)']]);
  }
  if (ids.has('03-gap')) {
    await card(browser, '03-gap', 'gap', (at) => [
      [0, 'step(0)'], [at('a network that blocks'), 'step(1)'], [at('iOS permission'), 'step(2)'],
      [at('a stranger'), 'step(3)'], [at('a lost packet'), 'step(4)'], [at('freezes the pointer') + 0.4, 'step(5)'],
    ]);
  }
  if (ids.has('07-channels')) {
    await card(browser, '07-channels', 'channels', (at) => [
      [0, 'step(0)'], [at('Motion rides'), 'step(1)'], [at('so a lost frame'), `cls('.lane.a', 'lossy')`],
      [at('Actions, haptics'), 'step(3)'], [at('talk back'), `cls('.lane.b', 'talk')`],
    ], { 'code-channels': CODE.channels });
  }
  if (ids.has('11-kiro')) {
    const log: string[] = take.pbtLog;
    const term = log.filter((l) => /✓/.test(l)).map((l) => l.replace(/^\s*✓ tests\//, '✓ ')).sort((a, b) => a.length - b.length).slice(0, 3).concat(log.filter((l) => /Tests\s+\d+/.test(l)).map((l) => l.trim()));
    await card(browser, '11-kiro', 'kiro', (at) => [
      [0, `step(0); document.getElementById('kiro-foot').dataset.step = '5'; document.getElementById('kiro-foot').classList.remove('shown')`],
      [at('EARS requirements'), 'step(1)'], [at('Steering rules'), 'step(2)'], [at('and hooks rerun'), 'step(3)'],
      [at('property-based tests'), 'step(4)'], [at('When my Kiro credits'), 'step(5)'],
    ], {
      'kiro-spec': CODE.spec,
      'kiro-steering': CODE.steering,
      'kiro-hook': CODE.hook,
      'kiro-term': term.join('\n'),
      'kiro-sum': `${take.pbtTests} property-based tests (core ${take.pbtByPackage['tetherkit-core']}, game ${take.pbtByPackage['phantom-beam']}) passing`,
      'kiro-foot': 'Built outside Kiro, in Claude Code, after my Kiro credits ran out on 2026-12-01: the deployment, the pairing-security and controller-reliability code (specs by Kiro), the phantom-beam haunting and realism passes, and aim tuning. docs/KIRO_WRITEUP.md lists each part.',
    });
  }
  if (ids.has('12-end')) {
    await card(browser, '12-end', 'end', (at) => [[0, 'step(0)'], [at('Both apps are live'), 'step(1)']]);
  }
}

// ---------------------------------------------------------------------------------------------
// Live captures on tether-deck

/** One cursor on screen: the top page hides its own while the pointer is inside the Virtual Phone's iframe (which draws its own). */
const ONE_CURSOR = `(() => {
  if (window.top !== window) return;
  const c = () => document.getElementById('__vc');
  addEventListener('mouseout', (e) => { if (e.relatedTarget && e.relatedTarget.tagName === 'IFRAME' && c()) c().style.opacity = '0'; }, true);
  addEventListener('mouseover', (e) => { if (e.target.tagName !== 'IFRAME' && c()) c().style.opacity = '1'; }, true);
})()`;

async function openDeskRec(browser: Browser, dir: string, init: string[] = []) {
  const rec = await recorded(browser, dir, 'desk', [CURSOR_SCRIPT, ONE_CURSOR, ...init]);
  await rec.page.goto(`${PROD.deck}/`, { waitUntil: 'load' });
  const room = await waitRoom(rec.page, 'tether-deck');
  await rec.page.mouse.move(1500, 700);
  return { rec, room };
}

async function openPhoneRec(browser: Browser, dir: string, init: string[] = []) {
  const rec = await recorded(browser, dir, 'phone', [POSE_SCRIPT, TOUCH_SCRIPT, ...init]);
  await rec.page.setContent('<body style="margin:0;background:#0b0f14"></body>');
  return rec;
}

const CONNECT = 'Connect & Enable Sensors';

async function fallback(browser: Browser) {
  const b = beat('08-fallback');
  const dir = `${CLIPS}${b.id}/`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const { rec: desk, room } = await openDeskRec(browser, dir);
  const phone = await openPhoneRec(browser, dir, [BLOCK_P2P]);
  await phone.page.goto(joinUrl(PROD.deck, room), { waitUntil: 'load' });
  await phone.page.getByRole('button', { name: CONNECT }).waitFor({ timeout: 20_000 });
  await sleep(800);
  const t0 = Date.now();
  let tapS = 0;
  let relayS = 0;
  await timeline(t0, [[0.4, async () => { tapS = (Date.now() - t0) / 1000; await phone.page.getByRole('button', { name: CONNECT }).tap(); }]]);
  await badgeIs(desk.page, /RELAY/, 30_000);
  relayS = (Date.now() - t0) / 1000;
  await timeline(t0, [[Math.max(relayS + 0.6, b.at('and the desktop says why')), () => clickWithCursor(desk.page, '.tk-hud__toggle')]]);
  await until(t0, b.lengthS + 0.3);
  const d = await saveVideo(desk, `${dir}desk.webm`, t0);
  const p = await saveVideo(phone, `${dir}phone.webm`, t0);
  writeBeat(b.id, b.lengthS, { desk: d, phone: p }, { tapS, relayS, fallbackS: +(relayS - tapS).toFixed(2) });
}

async function pairing(browser: Browser) {
  const b = beat('09-pairing');
  const dir = `${CLIPS}${b.id}/`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const { rec: desk, room } = await openDeskRec(browser, dir);
  const first = await openPhoneRec(browser, dir);
  const second = await openPhoneRec(browser, dir);
  const url = joinUrl(PROD.deck, room);
  await first.page.goto(url, { waitUntil: 'load' });
  await first.page.getByRole('button', { name: CONNECT }).waitFor({ timeout: 20_000 });
  await sleep(800);
  const t0 = Date.now();
  const switchS = b.at('A second phone');
  let linkedS = 0;
  let refusedS = 0;
  await timeline(t0, [[b.at('The first phone') + 0.2, async () => {
    await first.page.getByRole('button', { name: CONNECT }).tap();
    await badgeIs(desk.page, /P2P|RELAY/, 20_000);
    linkedS = (Date.now() - t0) / 1000;
  }]]);
  await timeline(t0, [[switchS, async () => {
    await second.page.goto(url, { waitUntil: 'load' });
    await second.page.getByRole('button', { name: CONNECT }).tap({ timeout: 10_000 });
    await second.page.getByText(/already paired/i).waitFor({ timeout: 15_000 });
    refusedS = (Date.now() - t0) / 1000;
  }]]);
  await desk.page.getByText(/device was refused/i).first().waitFor({ timeout: 15_000 });
  const toldS = (Date.now() - t0) / 1000;
  const notice = await desk.page.getByText(/device was refused/i).first().boundingBox();
  if (notice) await desk.page.mouse.move(notice.x + notice.width / 2, notice.y - 30, { steps: 18 });
  await until(t0, b.lengthS + 0.3);
  const d = await saveVideo(desk, `${dir}desk.webm`, t0);
  const p1 = await saveVideo(first, `${dir}phone1.webm`, t0, { fromS: 0, toS: switchS });
  const p2 = await saveVideo(second, `${dir}phone2.webm`, t0, { fromS: switchS, toS: b.lengthS });
  writeBeat(b.id, b.lengthS, { desk: d, phone: [p1, p2] }, { linkedS, refusedS, toldS });
}

async function virtual(browser: Browser) {
  const b = beat('10-virtual');
  const dir = `${CLIPS}${b.id}/`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const { rec: desk } = await openDeskRec(browser, dir);
  await sleep(800);
  const t0 = Date.now();
  let linkedS = 0;
  await timeline(t0, [[0.3, () => clickWithCursor(desk.page, 'button:has-text("Try Virtual Phone")')]]);
  await badgeIs(desk.page, /EMULATOR/, 20_000);
  linkedS = (Date.now() - t0) / 1000;
  const frame = desk.page.frameLocator('iframe').first();
  const next = frame.getByRole('button', { name: /NEXT/ });
  await next.waitFor({ timeout: 15_000 });
  const box = await next.boundingBox();
  await timeline(t0, [[Math.max(linkedS + 0.8, b.at('over the same protocol')), async () => {
    if (!box) throw new Error('NEXT not on screen');
    await desk.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 });
    await sleep(200);
    await desk.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }]]);
  await until(t0, b.lengthS + 0.3);
  const d = await saveVideo(desk, `${dir}desk.webm`, t0);
  writeBeat(b.id, b.lengthS, { desk: d }, { linkedS });
}

/** The duo layout's frame, drawn once as a transparent PNG. */
async function frames(browser: Browser) {
  const ctx = await browser.newContext({ viewport: DESK });
  const page = await ctx.newPage();
  for (const id of ['duoframe', 'realframe']) {
    await page.goto(`file://${VIDEO_DIR}cards.html#${id}`, { waitUntil: 'load' });
    await page.evaluate(`document.fonts.ready`);
    await page.screenshot({ path: `${CLIPS}${id}.png`, omitBackground: true });
  }
  await ctx.close();
}

const FILMED = ['02-problem', '03-gap', '07-channels', '08-fallback', '09-pairing', '10-virtual', '11-kiro', '12-end', 'frames'];
const want = new Set(process.argv.slice(2).length ? process.argv.slice(2) : FILMED);
mkdirSync(CLIPS, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: GPU_ARGS });
try {
  if (want.has('frames')) await frames(browser);
  await cards(browser, want);
  if (want.has('08-fallback')) await fallback(browser);
  if (want.has('09-pairing')) await pairing(browser);
  if (want.has('10-virtual')) await virtual(browser);
} finally {
  await browser.close();
}
