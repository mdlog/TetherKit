/**
 * Privacy-safe link diagnostics (controller-reliability Req 5). Candidates are reduced to their
 * type, protocol and whether the address is an mDNS name: no address, port, foundation, ufrag
 * or credential is ever returned or stored (Req 5.4, property P18).
 */

export type CandidateType = 'host' | 'srflx' | 'prflx' | 'relay';
export type CandidateProtocol = 'udp' | 'tcp';

export interface CandidateSummary {
  type: CandidateType;
  protocol: CandidateProtocol;
  /** The address is an mDNS `.local` name (the browser hides the real address). */
  mdns: boolean;
}

export interface CandidateCounts {
  host: number;
  srflx: number;
  prflx: number;
  relay: number;
  udp: number;
  tcp: number;
  mdns: number;
}

export interface IceErrorRecord {
  code: number;
  /** The STUN or TURN server URL from our own configuration, never the event's address. */
  url: string;
}

export interface RtcDiagnostics {
  startedAt: number;
  gathering: RTCIceGatheringState;
  /** ms from the session start to gathering `complete`; null until then. */
  gatheringMs: number | null;
  local: CandidateCounts;
  remote: CandidateCounts;
  iceState: RTCIceConnectionState;
  connectionState: RTCPeerConnectionState;
  /** Up to 5. */
  errors: IceErrorRecord[];
}

export interface SelectedPair {
  local: CandidateType;
  remote: CandidateType;
  protocol: CandidateProtocol;
}

const TYPES: readonly string[] = ['host', 'srflx', 'prflx', 'relay'];

export function emptyCounts(): CandidateCounts {
  return { host: 0, srflx: 0, prflx: 0, relay: 0, udp: 0, tcp: 0, mdns: 0 };
}

/**
 * Parses an ICE candidate line (`candidate:…` or `a=candidate:…`). Reads only the transport
 * token, the `typ` token and whether the address ends in `.local`. Never throws.
 */
export function summarizeCandidate(candidate: string): CandidateSummary | null {
  if (typeof candidate !== 'string') return null;
  const tokens = candidate.trim().replace(/^a=/, '').split(/\s+/);
  if (tokens.length < 8 || !tokens[0]!.startsWith('candidate:')) return null;
  const protocol = tokens[2]!.toLowerCase();
  if (protocol !== 'udp' && protocol !== 'tcp') return null;
  const typAt = tokens.indexOf('typ', 6);
  const type = typAt > 0 ? tokens[typAt + 1] : undefined;
  if (!type || !TYPES.includes(type)) return null;
  return { type: type as CandidateType, protocol, mdns: tokens[4]!.toLowerCase().endsWith('.local') };
}

export function countCandidate(counts: CandidateCounts, summary: CandidateSummary | null): void {
  if (!summary) return;
  counts[summary.type]++;
  counts[summary.protocol]++;
  if (summary.mdns) counts.mdns++;
}

/** Counts the `a=candidate:` lines of a session description. */
export function countSdpCandidates(counts: CandidateCounts, sdp: string): void {
  if (typeof sdp !== 'string') return;
  for (const raw of sdp.split(/\r?\n/)) {
    if (raw.startsWith('a=candidate:')) countCandidate(counts, summarizeCandidate(raw));
  }
}
