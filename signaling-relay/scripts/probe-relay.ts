/**
 * Production acceptance probe (pairing-security Req 16). Run only against your own relay,
 * with the owner's go-ahead: it opens about 45 WebSocket connections in under a minute, and
 * the last ones are expected to be refused, so this machine is rate-limited for a minute.
 *
 *   pnpm --filter signaling-relay probe --url wss://<relay>/tether-signal --origin https://<app origin>
 *
 * 1. Pairing: a host opens a room, phone A claims it with the QR token, phone B reuses the
 *    same QR token and must get ROOM_CLAIMED, and the host must receive pairing_refused.
 * 2. Rate limit: 40 connections, each with random forged X-Forwarded-For, X-Real-IP and
 *    Fly-Client-IP headers. With a limit of 30 per minute per client, the probe expects the
 *    first refusal (HTTP 429) once this machine has used 30 connections in the window.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import WebSocket from 'ws';

const { values } = parseArgs({
  options: {
    url: { type: 'string' },
    origin: { type: 'string' },
    connections: { type: 'string', default: '40' },
    limit: { type: 'string', default: '30' },
    'skip-pairing': { type: 'boolean', default: false },
  },
});
if (!values.url || !values.origin) {
  console.error('usage: probe-relay --url wss://<relay>/tether-signal --origin https://<app origin> [--connections 40] [--limit 30] [--skip-pairing]');
  process.exit(2);
}
const url = values.url;
const origin = values.origin;

type Message = { t: string; [key: string]: unknown };

function open(headers: Record<string, string> = {}): Promise<{ ws: WebSocket; next: (t: string) => Promise<Message> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers: { Origin: origin, ...headers } });
    const inbox: Message[] = [];
    const waiters: { t: string; resolve: (m: Message) => void }[] = [];
    ws.on('message', (data) => {
      const message = JSON.parse(data.toString()) as Message;
      const waiter = waiters.find((w) => w.t === message.t);
      if (waiter) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      } else inbox.push(message);
    });
    const next = (t: string) =>
      new Promise<Message>((res, rej) => {
        const seen = inbox.find((m) => m.t === t);
        if (seen) {
          inbox.splice(inbox.indexOf(seen), 1);
          return res(seen);
        }
        const timer = setTimeout(() => rej(new Error(`no ${t} within 5 s`)), 5000);
        waiters.push({ t, resolve: (m) => (clearTimeout(timer), res(m)) });
      });
    ws.once('open', () => resolve({ ws, next }));
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.once('error', reject);
  });
}

function upgradeStatus(headers: Record<string, string>): Promise<number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers: { Origin: origin, ...headers } });
    ws.once('open', () => {
      ws.close();
      resolve(101);
    });
    ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.once('error', () => resolve(0));
  });
}

const randomIp = () => [...randomBytes(4)].join('.');
let used = 0;

if (!values['skip-pairing']) {
  const host = await open();
  host.ws.send(JSON.stringify({ t: 'register_host', app: 'probe' }));
  const room = await host.next('room_created');
  const phoneA = await open();
  phoneA.ws.send(JSON.stringify({ t: 'join_room', roomId: room.roomId, token: room.token }));
  const joined = await phoneA.next('joined');
  const phoneB = await open();
  phoneB.ws.send(JSON.stringify({ t: 'join_room', roomId: room.roomId, token: room.token }));
  const refused = await phoneB.next('error');
  const notice = await host.next('pairing_refused');
  used += 3;
  const ok = typeof joined.resume === 'string' && refused.code === 'ROOM_CLAIMED' && notice.reason === 'claimed';
  console.log(`pairing: phone A claimed ${room.roomId} (resume secret ${typeof joined.resume === 'string' ? 'received' : 'MISSING'}); phone B with the same QR token got ${String(refused.code)}; host notice: ${String(notice.reason)} → ${ok ? 'PASS' : 'FAIL'}`);
  for (const c of [host, phoneA, phoneB]) c.ws.close();
  if (!ok) process.exitCode = 1;
}

const total = Number(values.connections);
const limit = Number(values.limit);
const statuses: number[] = [];
for (let i = 0; i < total; i++) {
  statuses.push(await upgradeStatus({ 'X-Forwarded-For': randomIp(), 'X-Real-IP': randomIp(), 'Fly-Client-IP': randomIp() }));
}
const accepted = statuses.filter((s) => s === 101).length;
const refusedCount = statuses.filter((s) => s === 429).length;
const firstRefusal = statuses.indexOf(429) + 1;
const expectedAccepted = Math.max(0, limit - used);
const ok = accepted === expectedAccepted && refusedCount === total - expectedAccepted;
console.log(
  `rate limit: ${total} connections with forged X-Forwarded-For / X-Real-IP / Fly-Client-IP → ${accepted} accepted, ${refusedCount} refused with 429` +
    (firstRefusal ? ` (first at #${firstRefusal})` : '') +
    `; ${used} connections were already used by the pairing check, so ${expectedAccepted} were expected → ${ok ? 'PASS' : 'FAIL'}`,
);
const other = statuses.filter((s) => s !== 101 && s !== 429);
if (other.length) console.log(`other statuses: ${other.join(', ')}`);
if (!ok) process.exitCode = 1;
