/**
 * Latency numbers for docs/TESTING.md (controller-reliability Req 9.3, 12.5).
 *
 *   pnpm --filter e2e measure:latency relay --url wss://<relay>/tether-signal --origin https://<app>
 *   pnpm --filter e2e measure:latency relay                 # a relay started in this process
 *   pnpm --filter e2e measure:latency app [--block-p2p]     # tether-deck in Chrome, read from the HUD
 *
 * Options: --seconds N (default 60).
 *
 * relay: two WebSocket clients on this machine play the desktop and the phone. Once a second the
 *   desktop sends a ping to the phone as a relay_frame and the phone answers at once, as the
 *   apps do on a RELAY link. Latency = RTT/2, the number the HUD shows, without the browsers.
 * app: starts the relay and tether-deck locally, links a headless phone (P2P, or the relay with
 *   --block-p2p), holds still, opens Link details and reads p50/p95: the HUD procedure in
 *   docs/TESTING.md, automated.
 *
 * Both ends run on one machine, so a local run is a lower bound, not a real-device number.
 */
import { chromium } from '@playwright/test';
import WebSocket from 'ws';
import { loadConfig } from '../../signaling-relay/src/config';
import { createRelay } from '../../signaling-relay/src/relay';
import { latencyStats } from '../../tetherkit-core/src/link/latency';
import { CHROME_ARGS } from '../src/chrome-args';
import { joinUrl, openHost, openPhone, waitForHostLink } from '../src/layout';
import { startStack } from '../src/servers';

type Message = Record<string, unknown> & { t: string };

function option(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const seconds = Number(option('seconds') ?? 60);
if (!(seconds >= 5 && seconds <= 600)) throw new Error('--seconds must be 5-600');

class Client {
  private readonly waiters: { t: string; resolve: (m: Message) => void }[] = [];
  onMessage: (m: Message) => void = () => {};

  private constructor(private readonly ws: WebSocket) {
    ws.on('message', (data) => {
      const message = JSON.parse(String(data)) as Message;
      if (message.t === 'error') console.error(`relay error: ${String(message.code)} ${String(message.message)}`);
      const waiter = this.waiters.findIndex((w) => w.t === message.t);
      if (waiter >= 0) this.waiters.splice(waiter, 1)[0]!.resolve(message);
      this.onMessage(message);
    });
  }

  static open(url: string, origin?: string): Promise<Client> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, origin ? { headers: { origin } } : {});
      ws.once('open', () => resolve(new Client(ws)));
      ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode} from ${url}`)));
      ws.once('error', reject);
    });
  }

  send(message: Message): void {
    this.ws.send(JSON.stringify(message));
  }

  next(t: string, timeoutMs = 10_000): Promise<Message> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${t} within ${timeoutMs} ms`)), timeoutMs);
      this.waiters.push({
        t,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
  }

  close(): void {
    this.ws.close();
  }
}

async function measureRelay(): Promise<void> {
  let url = option('url');
  const origin = option('origin');
  let stop = async () => {};
  if (!url) {
    const relay = createRelay(loadConfig({}));
    const port = await relay.listen(0);
    url = `ws://127.0.0.1:${port}/tether-signal`;
    stop = () => relay.close();
  }
  const host = await Client.open(url, origin);
  const created = host.next('room_created');
  host.send({ t: 'register_host', app: 'latency-probe' });
  const room = await created;
  const phone = await Client.open(url, origin);
  const joined = phone.next('joined');
  const ready = host.next('peer_ready');
  phone.send({ t: 'join_room', roomId: room.roomId, token: room.token });
  await joined;
  await ready;

  // The phone answers each ping at once, as the apps' control channel does.
  phone.onMessage = (m) => {
    if (m.t !== 'relay_frame') return;
    const frame = JSON.parse(String(m.d)) as { type: string; id: number; t: number };
    if (frame.type === 'ping') phone.send({ t: 'relay_frame', ch: 'control', d: JSON.stringify({ ...frame, type: 'pong' }) });
  };
  const samples: number[] = [];
  host.onMessage = (m) => {
    if (m.t !== 'relay_frame') return;
    const frame = JSON.parse(String(m.d)) as { type: string; t: number };
    if (frame.type === 'pong') samples.push((performance.now() - frame.t) / 2);
  };
  let id = 0;
  const timer = setInterval(() => {
    if (id >= seconds) return; // one ping a second, as the HUD: n = seconds
    host.send({ t: 'relay_frame', ch: 'control', d: JSON.stringify({ type: 'ping', id: ++id, t: performance.now() }) });
  }, 1000);
  await new Promise((r) => setTimeout(r, seconds * 1000 + 1500));
  clearInterval(timer);
  host.close();
  phone.close();
  await stop();
  report(`relay ${new URL(url).host}`, latencyStats(samples), 'two WebSocket clients on this machine, 1 ping/s as relay_frame, RTT/2');
}

async function measureApp(): Promise<void> {
  const blockP2P = process.argv.includes('--block-p2p');
  const stack = await startStack(['tether-deck']);
  const channel = process.env.E2E_BROWSER_CHANNEL ?? 'chrome';
  const browser = await chromium.launch({ ...(channel === 'bundled' ? {} : { channel }), args: CHROME_ARGS });
  try {
    const deck = stack.apps['tether-deck']!;
    const host = await openHost(browser, `${deck}/`, 'tether-deck');
    const phone = await openPhone(browser, { blockP2P });
    await phone.goto(joinUrl(deck, host.room));
    await phone.getByRole('button', { name: 'Connect & Enable Sensors' }).click();
    await waitForHostLink(host.page, blockP2P ? /RELAY/ : /P2P/);
    // Hold still: no input, only the HUD's once-a-second ping.
    await host.page.waitForTimeout(seconds * 1000 + 1500);
    await host.page.getByRole('button', { name: 'Link details' }).click();
    const rows = await host.page.locator('.tk-hud__row').allInnerTexts();
    const row = (label: string) => rows.find((r) => r.startsWith(label))?.slice(label.length).trim() ?? '—';
    const latency = /p50 ([\d.]+) · p95 ([\d.]+) · min ([\d.]+) ms \(n = (\d+)\)/.exec(row('Latency'));
    if (!latency) throw new Error(`no latency in the HUD: ${row('Latency')}`);
    const [, p50, p95, min, n] = latency.map(Number);
    report(
      `app ${blockP2P ? 'relay (P2P blocked)' : 'P2P'}: ${row('Transport')}`,
      { p50: p50!, p95: p95!, min: min!, n: n! },
      `tether-deck in ${channel} on this machine, HUD Link details after ${seconds} s still`,
    );
  } finally {
    await browser.close();
    await stack.stop();
  }
}

function report(path: string, stats: { p50: number; p95: number; min: number; n: number } | null, method: string): void {
  if (!stats) throw new Error('no samples');
  console.log(
    JSON.stringify({ path, p50: stats.p50, p95: stats.p95, min: stats.min, n: stats.n, date: new Date().toISOString(), method }, null, 2),
  );
}

const mode = process.argv[2];
if (mode === 'relay') await measureRelay();
else if (mode === 'app') await measureApp();
else {
  console.error('usage: measure-latency.ts relay [--url wss://… --origin https://…] | app [--block-p2p]  [--seconds N]');
  process.exit(2);
}
