/**
 * Shared by select.ts and record.ts: Chrome on the GPU, a scripted phone (deviceorientation at
 * 60 Hz with a little hand tremor), and the desktop/phone pages at the sizes the video uses.
 *
 * In-page code is passed as strings: tsx (esbuild) adds a `__name` helper to serialized
 * functions that does not exist in the page (see e2e/src/layout.ts).
 */
import type { Browser, BrowserContext, Page } from '../e2e/node_modules/@playwright/test/index.js';

/** WebGL on the RTX 3060 through EGL: ~60 fps at 1920×1080 with every effect on (SwiftShader: 3). */
export const GPU_ARGS = [
  '--use-gl=angle',
  '--use-angle=gl-egl',
  '--ignore-gpu-blocklist',
  '--enable-gpu-rasterization',
  '--autoplay-policy=no-user-gesture-required',
  '--disable-features=WebRtcHideLocalIpsWithMdns',
];

export const PROD = {
  deck: 'https://tetherkit.pages.dev',
  phantom: 'https://phantom-beam.pages.dev',
} as const;

export const DESK = { width: 1920, height: 1080 };
export const PHONE = { width: 390, height: 844 };

/**
 * A scripted hand: `window.__pose` is sent as deviceorientation at 60 Hz, with a slow tremor of
 * about ±0.25°. `window.__tween({alpha, beta, gamma}, ms)` eases the pose there.
 */
export const POSE_SCRIPT = `(() => {
  const pose = { alpha: 0, beta: 55, gamma: 0 };
  window.__pose = pose;
  let tween = null;
  window.__tween = (to, ms) => new Promise((done) => {
    const from = { ...pose };
    const t0 = performance.now();
    tween = { from, to, t0, ms: Math.max(1, ms), done };
  });
  const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
  setInterval(() => {
    const now = performance.now();
    if (tween) {
      const k = Math.min(1, (now - tween.t0) / tween.ms);
      for (const key of ['alpha', 'beta', 'gamma']) {
        if (typeof tween.to[key] === 'number') pose[key] = tween.from[key] + (tween.to[key] - tween.from[key]) * ease(k);
      }
      if (k >= 1) { const d = tween.done; tween = null; d(); }
    }
    const s = now / 1000;
    const shake = (f, p) => 0.25 * Math.sin(s * f + p) + 0.1 * Math.sin(s * f * 2.7 + p * 3);
    const a = (pose.alpha + shake(1.3, 0) + 360) % 360;
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', {
      alpha: a, beta: pose.beta + shake(1.7, 1), gamma: pose.gamma + shake(1.1, 2), absolute: false,
    }));
  }, 16);
})()`;

/** No ICE servers and relay-only candidates: no pair can form, so the link must use the relay. */
export const BLOCK_P2P = `(() => {
  const Original = window.RTCPeerConnection;
  const Blocked = function (config) {
    return new Original({ ...(config || {}), iceServers: [], iceTransportPolicy: 'relay' });
  };
  Blocked.prototype = Original.prototype;
  window.RTCPeerConnection = Blocked;
})();`;

export interface Room {
  roomId: string;
  token: string;
}

export function joinUrl(appUrl: string, room: Room): string {
  return `${appUrl}/control?room=${room.roomId}&token=${room.token}`;
}

/** Desktop page at 1920×1080; waits for the room code and reads the room it saved. */
export async function openDesk(browser: Browser, url: string, app: string, init: string[] = []): Promise<{ ctx: BrowserContext; page: Page; room: Room }> {
  const ctx = await browser.newContext({ viewport: DESK });
  for (const content of init) await ctx.addInitScript({ content });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(`/^[A-Z0-9]{3} [A-Z0-9]{3}$/.test(document.querySelector('.tk-card__code')?.textContent ?? '')`, null, { timeout: 30_000 });
  const handle = await page.waitForFunction(
    `(() => { const s = JSON.parse(sessionStorage.getItem('tetherkit:${app}:room') ?? 'null'); return s && s.roomId && s.token ? { roomId: s.roomId, token: s.token } : null; })()`,
    null,
    { timeout: 30_000 },
  );
  return { ctx, page, room: (await handle.jsonValue()) as Room };
}

/** A phone page (390×844, touch) driven by POSE_SCRIPT. */
export async function openPhone(browser: Browser, options: { blockP2P?: boolean; init?: string[] } = {}): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await ctx.addInitScript({ content: POSE_SCRIPT });
  if (options.blockP2P) await ctx.addInitScript({ content: BLOCK_P2P });
  for (const content of options.init ?? []) await ctx.addInitScript({ content });
  return { ctx, page: await ctx.newPage() };
}

/** The desktop HUD's transport badge. */
export async function badge(desk: Page): Promise<string> {
  return desk.evaluate(`document.querySelector('.tk-hud .tk-badge')?.textContent ?? ''`) as Promise<string>;
}

export async function waitLink(desk: Page, transport: RegExp, timeout = 30_000): Promise<void> {
  await desk.waitForFunction(`new RegExp(${JSON.stringify(transport.source)}).test(document.querySelector('.tk-hud .tk-badge')?.textContent ?? '')`, null, { timeout });
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A visible mouse pointer on the desktop (the screencast has none); drawn above the page, ignores input. */
export const CURSOR_SCRIPT = `(() => {
  const make = () => {
    if (document.getElementById('__vc')) return;
    const c = document.createElement('div');
    c.id = '__vc';
    c.style.cssText = 'position:fixed;left:-100px;top:-100px;width:26px;height:34px;pointer-events:none;z-index:2147483647;transition:transform .1s ease;transform-origin:2px 2px;';
    c.innerHTML = '<svg width="26" height="34" viewBox="0 0 22 30"><path d="M2 2v22l6-5.6 4.2 9.6 3.6-1.6-4.2-9.4H20Z" fill="#111" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(c);
    addEventListener('mousemove', (e) => { c.style.left = e.clientX - 2 + 'px'; c.style.top = e.clientY - 2 + 'px'; }, true);
    addEventListener('mousedown', () => { c.style.transform = 'scale(.82)'; }, true);
    addEventListener('mouseup', () => { c.style.transform = ''; }, true);
  };
  if (document.documentElement) make(); else document.addEventListener('DOMContentLoaded', make);
})()`;

/** A fingertip on the phone: a soft circle where a pointer is down, fading out on release. */
export const TOUCH_SCRIPT = `(() => {
  const dots = new Map();
  const add = (e) => {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;width:54px;height:54px;margin:-27px 0 0 -27px;border-radius:50%;pointer-events:none;z-index:2147483647;background:rgba(255,255,255,.28);border:2px solid rgba(255,255,255,.75);box-shadow:0 0 18px rgba(255,255,255,.35);transition:opacity .35s ease, transform .35s ease;';
    d.style.left = e.clientX + 'px';
    d.style.top = e.clientY + 'px';
    document.documentElement.appendChild(d);
    dots.set(e.pointerId, d);
  };
  const end = (e) => {
    const d = dots.get(e.pointerId);
    if (!d) return;
    dots.delete(e.pointerId);
    d.style.opacity = '0';
    d.style.transform = 'scale(1.4)';
    setTimeout(() => d.remove(), 400);
  };
  addEventListener('pointerdown', add, true);
  addEventListener('pointerup', end, true);
  addEventListener('pointercancel', end, true);
})()`;
