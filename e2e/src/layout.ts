/** Shared helpers for the phone layout check (tether-protocol Req 13, phantom-beam Req 10, tether-deck Req 6). */
import type { Browser, Page } from '@playwright/test';

export const PHONE_SIZES = [
  [320, 568],
  [360, 640],
  [375, 667],
  [390, 844],
  [412, 915],
  [430, 932],
] as const;

/** Phones held sideways (controller-reliability Req 4.2). */
export const LANDSCAPE_SIZES = [
  [640, 360],
  [844, 390],
  [932, 430],
] as const;

export const ALL_SIZES = [...PHONE_SIZES, ...LANDSCAPE_SIZES] as const;

/**
 * Failure codes shown in the results table:
 * P page scrolls, B status bar overflows, O a status-bar button is off-screen,
 * T status badge text is cut off, M a main action is not fully visible,
 * A an icon-only button has no accessible name.
 */
export type FailCode = 'P' | 'B' | 'O' | 'T' | 'M' | 'A';

export interface LayoutRow {
  run: string;
  size: string;
  fails: FailCode[];
  details: string[];
}

export const ROWS_ATTACHMENT = 'layout-rows';

/** Measures one phone page. `mainActions` are button-name prefixes, for example "START HUNT". */
export async function measure(page: Page, mainActions: string[]): Promise<{ fails: FailCode[]; details: string[] }> {
  return page.evaluate((actions) => {
    const fails = new Set<string>();
    const details: string[] = [];
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const nameOf = (el: Element) =>
      (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
    const inViewport = (r: DOMRect) => r.width > 0 && r.height > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= vw + 0.5 && r.bottom <= vh + 0.5;

    const doc = document.scrollingElement ?? document.documentElement;
    if (doc.scrollWidth > vw + 1 || doc.scrollHeight > vh + 1) {
      fails.add('P');
      details.push(`page is ${doc.scrollWidth}×${doc.scrollHeight} in a ${vw}×${vh} viewport`);
    }

    const bar = document.querySelector('.tk-statusbar');
    if (!bar) {
      fails.add('B');
      details.push('no .tk-statusbar');
    } else {
      const box = bar.getBoundingClientRect();
      const stickingOut = [...bar.querySelectorAll('*')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && (r.right > box.right + 0.5 || r.left < box.left - 0.5);
      });
      if (bar.scrollWidth > bar.clientWidth + 1 || stickingOut.length > 0) {
        fails.add('B');
        details.push(`status bar needs ${bar.scrollWidth}px of ${bar.clientWidth}px`);
      }
      for (const button of bar.querySelectorAll('button')) {
        const name = nameOf(button);
        if (!name) {
          fails.add('A');
          details.push('status-bar button without an accessible name');
        }
        if (!inViewport(button.getBoundingClientRect())) {
          fails.add('O');
          details.push(`"${name}" is outside the viewport`);
        }
      }
      const badge = bar.querySelector('.tk-badge');
      if (badge && badge.scrollWidth > badge.clientWidth + 1) {
        fails.add('T');
        details.push(`badge "${badge.textContent?.trim()}" is cut off`);
      }
    }

    const buttons = [...document.querySelectorAll('button')];
    for (const action of actions) {
      const button = buttons.find((b) => nameOf(b).startsWith(action));
      if (!button) {
        fails.add('M');
        details.push(`"${action}" not found`);
        continue;
      }
      const r = button.getBoundingClientRect();
      const hit = inViewport(r) ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
      if (!inViewport(r) || !hit || !button.contains(hit)) {
        fails.add('M');
        details.push(`"${action}" is not fully visible (bottom ${Math.round(r.bottom)} of ${vh})`);
      }
    }
    return { fails: [...fails] as ('P' | 'B' | 'O' | 'T' | 'M' | 'A')[], details };
  }, mainActions);
}

/** Resizes the phone page through every size and measures it. */
export async function sweep(
  page: Page,
  run: string,
  mainActions: string[],
  screenshot?: (size: string) => string,
  /** Runs after each viewport change, before measuring: for example to replay a short animation. */
  prepare?: (page: Page) => Promise<void>,
): Promise<LayoutRow[]> {
  const rows: LayoutRow[] = [];
  // The 1.3 s "Linked" flash covers the whole screen; measure and photograph what stays.
  await page.locator('.tk-linked-flash').waitFor({ state: 'detached', timeout: 5_000 });
  for (const [width, height] of ALL_SIZES) {
    await page.setViewportSize({ width, height });
    // Let resize observers, media queries and short CSS transitions settle.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.waitForTimeout(250);
    if (prepare) await prepare(page);
    const size = `${width}×${height}`;
    const { fails, details } = await measure(page, mainActions);
    if (screenshot) await page.screenshot({ path: screenshot(`${width}x${height}`) });
    rows.push({ run, size, fails, details });
  }
  return rows;
}

export interface HostRoom {
  roomId: string;
  /** The QR token. The host keeps it only while pairing is open. */
  token: string;
}

/** The QR URL for a room. */
export function joinUrl(appUrl: string, room: HostRoom): string {
  return `${appUrl}/control?room=${room.roomId}&token=${room.token}`;
}

/** Reads the room the host page saved (`{roomId, hostKey, token?}`); waits until it has a token. */
async function readOpenRoom(page: Page, app: string, previousRoomId?: string): Promise<HostRoom> {
  const key = `tetherkit:${app}:room`;
  const handle = await page.waitForFunction(
    ({ key, previousRoomId }) => {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as { roomId?: string; token?: string } | null;
      return saved?.roomId && saved.token && saved.roomId !== previousRoomId ? { roomId: saved.roomId, token: saved.token } : null;
    },
    { key, previousRoomId },
    { timeout: 20_000 },
  );
  return (await handle.jsonValue()) as HostRoom;
}

/** Opens the desktop host page and reads the room it created. */
export async function openHost(browser: Browser, url: string, app: string): Promise<{ page: Page; room: HostRoom }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() => /^[A-Z0-9]{3} [A-Z0-9]{3}$/.test(document.querySelector('.tk-card__code')?.textContent ?? ''), null, {
    timeout: 20_000,
  });
  return { page, room: await readOpenRoom(page, app) };
}

/**
 * "Pair a different phone" on the host, confirmed. The paired phone is unpaired and the
 * host shows a new code; returns the new room for the next phone.
 */
export async function reopenPairing(host: { page: Page; room: HostRoom }, app: string): Promise<HostRoom> {
  await host.page.getByRole('button', { name: 'Pair a different phone' }).click();
  await host.page.getByRole('button', { name: 'Disconnect and show new code' }).click();
  return readOpenRoom(host.page, app, host.room.roomId);
}

/**
 * Replaces RTCPeerConnection with one that has no ICE servers and accepts only relay candidates,
 * so no candidate pair can form. A string, not a function: a function is serialized after the
 * TypeScript transform, and tsx (esbuild) adds a `__name` helper that does not exist in the page.
 */
const BLOCK_P2P = `(() => {
  const Original = window.RTCPeerConnection;
  const Blocked = function (config) {
    return new Original({ ...(config || {}), iceServers: [], iceTransportPolicy: 'relay' });
  };
  Blocked.prototype = Original.prototype;
  window.RTCPeerConnection = Blocked;
})();`;

/** Phone browser context. `blockP2P` removes ICE candidates so the link must fall back to the relay. */
export async function openPhone(browser: Browser, options: { blockP2P?: boolean } = {}): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 360, height: 640 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  if (options.blockP2P) await context.addInitScript({ content: BLOCK_P2P });
  return context.newPage();
}

/** The host HUD badge, which shows the active transport once a phone has linked. */
export async function waitForHostLink(host: Page, transport: RegExp): Promise<void> {
  await host.waitForFunction(
    (source) => new RegExp(source).test(document.querySelector('.tk-hud .tk-badge')?.textContent ?? ''),
    transport.source,
    { timeout: 25_000 },
  );
}
