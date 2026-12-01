/**
 * Plain-words text for the HUD's "Link details" panel (controller-reliability Req 6.1, 6.2) and
 * the hint rules from the design ("Hint rules (first match wins)").
 */
import type { LinkRecord } from '../host';
import type { CandidateCounts, IceErrorRecord, RtcDiagnostics } from '../transport/diagnostics';
import type { LatencyStats } from './latency';

export interface LinkDetailRow {
  label: string;
  value: string;
}

const REASONS: Record<string, string> = {
  'p2p-timeout': 'P2P timed out',
  'ice-failed': 'ICE failed',
  'ice-closed': 'the connection closed',
  'ice-disconnected': 'ICE disconnected',
  'offer-failed': 'the offer failed',
  'signaling-error': 'a signaling step failed',
  'webrtc-unsupported': 'this browser has no WebRTC',
  'sensor-channel-closed': 'the sensor channel closed',
  'control-channel-closed': 'the control channel closed',
  'peer-relay-traffic': 'the phone switched to the relay',
  'peer-request': 'the phone asked for the relay',
};

const NO_TURN = 'No TURN server is configured (docs/DEPLOYMENT.md, TURN).';

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const total = (c: CandidateCounts) => c.host + c.srflx + c.prflx + c.relay;

function firstMatch(reason: string, afterMs: number, s: RtcDiagnostics | null): string | null {
  if (reason === 'webrtc-unsupported') return 'This browser has no WebRTC; the relay is the only path.';
  if (!s) return null;
  if (total(s.remote) === 0) return 'The phone sent no ICE candidates: WebRTC may be blocked on the phone or its browser.';
  if (s.remote.srflx + s.remote.prflx + s.remote.relay === 0) {
    return "The phone's network gave it no public address (STUN failed or is blocked). Phones on mobile data usually need TURN.";
  }
  if (s.errors.some((e) => e.code === 701)) return "The desktop couldn't reach the STUN server.";
  if (
    s.local.srflx > 0 &&
    s.remote.srflx > 0 &&
    s.local.relay + s.remote.relay === 0 &&
    (s.iceState === 'failed' || s.iceState === 'checking')
  ) {
    return 'Both sides have public addresses but no direct path: probably a strict NAT (common on 4G/5G). Add TURN.';
  }
  if (reason === 'p2p-timeout' && (s.iceState === 'new' || s.iceState === 'checking')) {
    return `ICE was still checking after ${seconds(afterMs)}.`;
  }
  return null;
}

/**
 * One hint for a relay link: the first matching rule, followed by the "no TURN" line when P2P
 * failed and no TURN server was configured or issued. Null for a P2P link or when nothing applies.
 * The TURN line is left out for `webrtc-unsupported`, where TURN cannot help.
 */
export function linkHint(record: LinkRecord): string | null {
  const fallback = record.fallback;
  if (!fallback) return null;
  const first = firstMatch(fallback.reason, fallback.afterMs, fallback.session);
  const noTurn =
    fallback.reason !== 'webrtc-unsupported' && record.iceServers.turn + record.iceServers.fromRelay === 0 ? NO_TURN : null;
  const parts = [first, noTurn].filter((part): part is string => part !== null);
  return parts.length ? parts.join(' ') : null;
}

function transportText(record: LinkRecord): string {
  const fallback = record.fallback;
  if (fallback) {
    const why = REASONS[fallback.reason] ?? fallback.reason;
    const when = fallback.reason !== 'webrtc-unsupported' && fallback.afterMs > 0 ? ` after ${seconds(fallback.afterMs)}` : '';
    return `RELAY: ${why}${when} (decided by ${fallback.decidedBy === 'host' ? 'desktop' : 'phone'})`;
  }
  if (record.transport !== 'p2p') return record.transport;
  const pair = record.pair;
  if (!pair) return 'P2P';
  const viaTurn = pair.local === 'relay' || pair.remote === 'relay';
  return viaTurn ? `P2P · via TURN (relay, ${pair.protocol})` : `P2P · direct (${pair.local} ↔ ${pair.remote}, ${pair.protocol})`;
}

function side(c: CandidateCounts): string {
  const mdns = c.mdns ? ` (${c.mdns} mDNS)` : '';
  const prflx = c.prflx ? ` · prflx ${c.prflx}` : '';
  return `host ${c.host}${mdns} · srflx ${c.srflx}${prflx} · relay ${c.relay}`;
}

function errorsText(errors: IceErrorRecord[]): string {
  if (errors.length === 0) return 'none';
  const groups = new Map<string, { code: number; url: string; n: number }>();
  for (const e of errors) {
    const key = `${e.code} ${e.url}`;
    const group = groups.get(key);
    if (group) group.n++;
    else groups.set(key, { ...e, n: 1 });
  }
  return [...groups.values()].map((g) => `${g.code} × ${g.n} (${g.url})`).join(', ');
}

function latencyText(stats: LatencyStats | null): string {
  if (!stats) return '—';
  return `p50 ${stats.p50.toFixed(1)} · p95 ${stats.p95.toFixed(1)} · min ${stats.min.toFixed(1)} ms (n = ${stats.n})`;
}

/** The rows of the "Link details" panel, in display order. */
export function linkDetails(record: LinkRecord | null, stats: LatencyStats | null): LinkDetailRow[] {
  const latency = { label: 'Latency', value: latencyText(stats) };
  if (!record) return [{ label: 'Transport', value: 'No phone link yet' }, latency];
  const rows: LinkDetailRow[] = [{ label: 'Transport', value: transportText(record) }];
  const session = record.fallback?.session ?? null;
  if (record.fallback) {
    rows.push({ label: 'ICE state at fallback', value: session?.iceState ?? '—' });
    if (session) rows.push({ label: 'Candidates', value: `desktop ${side(session.local)} / phone ${side(session.remote)}` });
  }
  const { stun, turn, fromRelay } = record.iceServers;
  rows.push({ label: 'ICE servers', value: `${stun} STUN · ${turn} TURN${fromRelay ? ` · ${fromRelay} from the relay` : ''}` });
  if (session) rows.push({ label: 'Errors', value: errorsText(session.errors) });
  const hint = linkHint(record);
  if (hint) rows.push({ label: 'Hint', value: hint });
  rows.push(latency);
  return rows;
}
