import {
  countCandidate,
  countSdpCandidates,
  emptyCounts,
  summarizeCandidate,
  type CandidateProtocol,
  type CandidateType,
  type RtcDiagnostics,
  type SelectedPair,
} from './diagnostics';
import type { LinkChannel } from './signal-types';

export type SignalKind = 'offer' | 'answer' | 'ice';

export interface RtcSessionOptions {
  role: 'offerer' | 'answerer';
  iceServers: RTCIceServer[];
  sendSignal(kind: SignalKind, data: unknown): void;
  /** Both DataChannels are open. */
  onOpen(): void;
  onMessage(channel: LinkChannel, data: string): void;
  /** ICE failed, the connection dropped, or a channel closed after opening. */
  onFailed(reason: string): void;
}

/** Sensor frames are dropped (not queued) when the SCTP buffer backs up. */
const SENSOR_BUFFER_LIMIT = 32 * 1024;
const DISCONNECT_GRACE_MS = 2500;
const MAX_ICE_ERRORS = 5;

export const SENSOR_CHANNEL_LABEL = 'tether-sensor';
export const CONTROL_CHANNEL_LABEL = 'tether-control';

export function isWebRtcSupported(): boolean {
  return typeof RTCPeerConnection !== 'undefined';
}

/**
 * One RTCPeerConnection with two DataChannels:
 * - `tether-sensor`  { ordered: false, maxRetransmits: 0 } — no head-of-line blocking
 * - `tether-control` { ordered: true } — reliable actions and feedback
 */
export class RtcSession {
  private pc: RTCPeerConnection;
  private sensor: RTCDataChannel | null = null;
  private control: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private opened = false;
  private closed = false;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly diag: RtcDiagnostics = {
    startedAt: Date.now(),
    gathering: 'new',
    gatheringMs: null,
    local: emptyCounts(),
    remote: emptyCounts(),
    iceState: 'new',
    connectionState: 'new',
    errors: [],
  };
  private readonly configuredUrls: Set<string>;

  constructor(private readonly options: RtcSessionOptions) {
    this.configuredUrls = new Set(options.iceServers.flatMap((server) => (Array.isArray(server.urls) ? server.urls : [server.urls])));
    this.pc = new RTCPeerConnection({ iceServers: options.iceServers });
    this.pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      countCandidate(this.diag.local, summarizeCandidate(event.candidate.candidate));
      options.sendSignal('ice', event.candidate.toJSON());
    };
    // Diagnostics (controller-reliability Req 5.1): types, counts, states and times only.
    this.pc.onicegatheringstatechange = () => {
      const state = this.pc.iceGatheringState;
      this.diag.gathering = state;
      if (state === 'complete' && this.diag.gatheringMs === null) this.diag.gatheringMs = Date.now() - this.diag.startedAt;
    };
    this.pc.oniceconnectionstatechange = () => {
      this.diag.iceState = this.pc.iceConnectionState;
    };
    this.pc.onicecandidateerror = (event) => {
      if (this.diag.errors.length >= MAX_ICE_ERRORS) return;
      // The event's address and port are never read; the URL is kept only if it is one of ours.
      const { errorCode, url } = event as RTCPeerConnectionIceErrorEvent;
      this.diag.errors.push({ code: Number(errorCode) || 0, url: this.configuredUrls.has(url) ? url : 'unknown' });
    };
    this.pc.onconnectionstatechange = () => this.handleConnectionState();
    if (options.role === 'answerer') {
      this.pc.ondatachannel = (event) => this.attach(event.channel);
    }
  }

  /** A snapshot of what this session saw (no addresses, ports or credentials). */
  get diagnostics(): RtcDiagnostics {
    const d = this.diag;
    return { ...d, local: { ...d.local }, remote: { ...d.remote }, errors: d.errors.map((e) => ({ ...e })) };
  }

  /** The nominated, succeeded candidate pair's types and protocol, or null. */
  async selectedPair(): Promise<SelectedPair | null> {
    try {
      const stats = await this.pc.getStats();
      const all = new Map<string, Record<string, unknown>>();
      stats.forEach((value: Record<string, unknown>, key: string) => all.set(key, value));
      let pair: Record<string, unknown> | undefined;
      for (const entry of all.values()) {
        if (entry.type === 'transport' && typeof entry.selectedCandidatePairId === 'string') pair = all.get(entry.selectedCandidatePairId);
      }
      if (!pair) {
        for (const entry of all.values()) {
          if (entry.type === 'candidate-pair' && entry.state === 'succeeded' && entry.nominated) pair = entry;
        }
      }
      if (!pair) return null;
      const local = all.get(String(pair.localCandidateId));
      const remote = all.get(String(pair.remoteCandidateId));
      const types = ['host', 'srflx', 'prflx', 'relay'];
      const localType = local?.candidateType;
      const remoteType = remote?.candidateType;
      const protocol = String(local?.protocol ?? '').toLowerCase();
      if (!types.includes(String(localType)) || !types.includes(String(remoteType))) return null;
      if (protocol !== 'udp' && protocol !== 'tcp') return null;
      return { local: localType as CandidateType, remote: remoteType as CandidateType, protocol: protocol as CandidateProtocol };
    } catch {
      return null;
    }
  }

  get isOpen(): boolean {
    return this.sensor?.readyState === 'open' && this.control?.readyState === 'open';
  }

  /** Offerer only: create channels and send the SDP offer. */
  async start(): Promise<void> {
    if (this.options.role !== 'offerer') return;
    this.attach(this.pc.createDataChannel(SENSOR_CHANNEL_LABEL, { ordered: false, maxRetransmits: 0 }));
    this.attach(this.pc.createDataChannel(CONTROL_CHANNEL_LABEL, { ordered: true }));
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    if (!this.closed && this.pc.localDescription) this.options.sendSignal('offer', this.pc.localDescription.toJSON());
  }

  async handleSignal(kind: SignalKind, data: unknown): Promise<void> {
    if (this.closed) return;
    try {
      if (kind === 'ice') {
        const candidate = data as RTCIceCandidateInit;
        countCandidate(this.diag.remote, summarizeCandidate(String(candidate?.candidate ?? '')));
        if (this.pc.remoteDescription) await this.pc.addIceCandidate(candidate);
        else this.pendingIce.push(candidate);
        return;
      }
      const description = data as RTCSessionDescriptionInit;
      if ((kind === 'offer' && this.options.role === 'answerer') || (kind === 'answer' && this.options.role === 'offerer')) {
        countSdpCandidates(this.diag.remote, String(description?.sdp ?? ''));
      }
      if (kind === 'offer' && this.options.role === 'answerer') {
        await this.pc.setRemoteDescription(description);
        await this.flushIce();
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        if (!this.closed && this.pc.localDescription) this.options.sendSignal('answer', this.pc.localDescription.toJSON());
      } else if (kind === 'answer' && this.options.role === 'offerer') {
        await this.pc.setRemoteDescription(description);
        await this.flushIce();
      }
    } catch (error) {
      console.warn('[tetherkit] WebRTC signaling step failed', error);
      this.fail('signaling-error');
    }
  }

  send(channel: LinkChannel, data: string): boolean {
    const dc = channel === 'sensor' ? this.sensor : this.control;
    if (!dc || dc.readyState !== 'open') return false;
    if (channel === 'sensor' && dc.bufferedAmount > SENSOR_BUFFER_LIMIT) return false;
    try {
      dc.send(data);
      return true;
    } catch {
      return false;
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
    for (const dc of [this.sensor, this.control]) {
      if (dc) {
        dc.onopen = dc.onclose = dc.onmessage = null;
        try {
          dc.close();
        } catch {
          /* ignore */
        }
      }
    }
    this.pc.onicecandidate = this.pc.onconnectionstatechange = this.pc.ondatachannel = null;
    this.pc.onicegatheringstatechange = this.pc.oniceconnectionstatechange = this.pc.onicecandidateerror = null;
    try {
      this.pc.close();
    } catch {
      /* ignore */
    }
  }

  private attach(dc: RTCDataChannel): void {
    const channel: LinkChannel | null =
      dc.label === SENSOR_CHANNEL_LABEL ? 'sensor' : dc.label === CONTROL_CHANNEL_LABEL ? 'control' : null;
    if (!channel) return;
    if (channel === 'sensor') this.sensor = dc;
    else this.control = dc;
    dc.onmessage = (event) => {
      if (typeof event.data === 'string') this.options.onMessage(channel, event.data);
    };
    dc.onopen = () => {
      if (!this.opened && this.isOpen) {
        this.opened = true;
        this.options.onOpen();
      }
    };
    dc.onclose = () => {
      if (this.opened) this.fail(`${channel}-channel-closed`);
    };
    if (dc.readyState === 'open') dc.onopen?.(new Event('open'));
  }

  private async flushIce(): Promise<void> {
    const queued = this.pendingIce.splice(0);
    for (const candidate of queued) {
      try {
        await this.pc.addIceCandidate(candidate);
      } catch {
        /* stale candidate */
      }
    }
  }

  private handleConnectionState(): void {
    const state = this.pc.connectionState;
    this.diag.connectionState = state;
    if (state === 'failed' || state === 'closed') {
      this.fail(`ice-${state}`);
    } else if (state === 'disconnected') {
      if (!this.disconnectTimer) {
        this.disconnectTimer = setTimeout(() => {
          this.disconnectTimer = null;
          if (this.pc.connectionState === 'disconnected') this.fail('ice-disconnected');
        }, DISCONNECT_GRACE_MS);
      }
    } else if (state === 'connected' && this.disconnectTimer) {
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
  }

  private fail(reason: string): void {
    if (this.closed) return;
    this.options.onFailed(reason);
  }
}
