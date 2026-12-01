import {
  DEFAULT_ICE_SERVERS,
  DEFAULT_P2P_TIMEOUT_MS,
  buildEmulatorUrl,
  buildJoinUrl,
  defaultControllerUrl,
  resolveSignalingUrl,
  validateIceServers,
} from './config';
import { sanitizeVibrationPattern } from './feedback/vibration';
import { MAX_LATENCY_SAMPLES, latencyStats, type LatencyStats } from './link/latency';
import { decodeMessage, encodeMessage } from './protocol/codec';
import { FrameOrderGuard } from './protocol/seq-guard';
import {
  channelFor,
  type ControlAction,
  type DeviceInfo,
  type FeedbackEvent,
  type FeedbackInput,
  type SensorFrame,
  type StatusMessage,
  type TetherMessage,
  type TransportMode,
} from './protocol/types';
import { BroadcastLink, isBroadcastSupported } from './transport/broadcast-link';
import type { RtcDiagnostics, SelectedPair } from './transport/diagnostics';
import { RtcSession, isWebRtcSupported } from './transport/rtc-session';
import type { LinkChannel, PairingRefusal, PairingState, ServerToClient } from './transport/signal-types';
import { SignalingClient } from './transport/signaling-client';
import { Emitter, Store } from './util/emitter';
import { randomId } from './util/ids';

/**
 * What a host tab keeps in sessionStorage to resume its room after a reload. The host key is
 * the desktop's own credential; the QR token is kept only while pairing is open, so a reload
 * shows the same QR.
 */
interface SavedRoom {
  roomId: string;
  hostKey: string;
  token?: string;
}

const NO_REFUSALS: PairingRefusals = { count: 0, lastAt: null, lastReason: null };

export type HostStatus = 'idle' | 'connecting' | 'waiting' | 'negotiating' | 'connected' | 'offline' | 'error';

/** Devices the relay refused since pairing last opened (a stale QR, or someone else). */
export interface PairingRefusals {
  count: number;
  /** `Date.now()` of the last refusal. */
  lastAt: number | null;
  lastReason: PairingRefusal | null;
}

/** Why the phone link is on the relay, or which candidate pair P2P chose (controller-reliability Req 5). */
export interface LinkRecord {
  at: number;
  transport: TransportMode;
  fallback?: {
    reason: string;
    decidedBy: 'host' | 'phone';
    /** ms from the start of negotiation to the fallback. */
    afterMs: number;
    /** What the WebRTC session saw; null when there was no RTCPeerConnection. */
    session: RtcDiagnostics | null;
  };
  pair?: SelectedPair;
  /** Configured STUN and TURN URLs; `fromRelay` counts servers the relay issued. */
  iceServers: { stun: number; turn: number; fromRelay: number };
}

export interface HostState {
  status: HostStatus;
  /** Transport of the active controller link. */
  transport: TransportMode | null;
  roomId: string | null;
  /** URL encoded in the QR code. Null once a phone has paired: the QR is single-use. */
  joinUrl: string | null;
  /** `open` while a new phone may pair, `claimed` once one has. Null before the relay answers. */
  pairing: PairingState | null;
  refusals: PairingRefusals;
  signalingOnline: boolean;
  /** Set while the Split-View emulator is open. */
  emulatorUrl: string | null;
  latencyMs: number | null;
  /** p50, p95, min and count of the current link's last 60 RTT/2 samples; updated once per second. */
  latencyStats: LatencyStats | null;
  /** The current phone link's record (null when no phone is linked), and the last 5 for this page session, newest first. */
  link: LinkRecord | null;
  linkHistory: LinkRecord[];
  sensorHz: number;
  device: DeviceInfo | null;
  controllerStatus: StatusMessage | null;
  error: string | null;
}

export interface TetherHostOptions {
  /** App id, echoed to the controller (e.g. "tether-deck"). */
  app: string;
  signalingUrl?: string | null;
  /** Base URL of the controller page. Default: `${location.origin}/control`. */
  controllerUrl?: string | null;
  iceServers?: RTCIceServer[];
  p2pTimeoutMs?: number;
  /** Keep the room in sessionStorage so reloads keep the same QR. Default true. */
  persistRoom?: boolean;
}

type HostEvents = {
  frame: [SensorFrame];
  action: [ControlAction];
  connect: [TransportMode];
  disconnect: [];
};

type Source = 'remote' | 'emulator';

/** A controller that stops sending (frames, pongs, status) for this long is inactive. */
const STALE_AFTER_MS = 6000;

function zeroFrame(): SensorFrame {
  return { v: 1, type: 'sensor', seq: -1, ts: 0, inputSource: 'touch', nx: 0, ny: 0, roll: 0, primaryHeld: false };
}

/**
 * Desktop side of TetherKit. Owns the signaling connection, negotiates WebRTC
 * (falling back to the WebSocket relay after `p2pTimeoutMs`), runs the
 * BroadcastChannel emulator link, and exposes the latest sensor frame.
 *
 * Sensor frames never go through React state: read `getLatestFrame()` from a
 * render loop or subscribe with `onFrame`.
 */
export class TetherHost {
  readonly options: Required<Omit<TetherHostOptions, 'signalingUrl' | 'controllerUrl'>> & {
    signalingUrl: string;
    controllerUrl: string;
  };
  private readonly store: Store<HostState>;
  private readonly events = new Emitter<HostEvents>();
  private readonly guard = new FrameOrderGuard();
  private latest: SensorFrame = zeroFrame();

  private started = false;
  private signal: SignalingClient | null = null;
  private rtc: RtcSession | null = null;
  private relay = false;
  private p2pTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay = 1000;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private room: SavedRoom | null = null;

  private emu: BroadcastLink | null = null;
  private readonly sources: Record<Source, { hello: boolean; lastSeen: number }> = {
    remote: { hello: false, lastSeen: 0 },
    emulator: { hello: false, lastSeen: 0 },
  };
  private active: Source | null = null;
  private pingId = 0;
  private negotiationStartedAt = 0;
  /** Short-lived TURN servers from the relay's `room_created` (controller-reliability Req 8). */
  private relayIceServers: RTCIceServer[] = [];
  private pairTimer: ReturnType<typeof setTimeout> | null = null;
  private latencySamples: number[] = [];
  private framesThisSecond = 0;

  constructor(options: TetherHostOptions) {
    this.options = {
      app: options.app,
      signalingUrl: resolveSignalingUrl(options.signalingUrl),
      controllerUrl: options.controllerUrl || defaultControllerUrl(),
      iceServers: options.iceServers ?? DEFAULT_ICE_SERVERS,
      p2pTimeoutMs: options.p2pTimeoutMs ?? DEFAULT_P2P_TIMEOUT_MS,
      persistRoom: options.persistRoom ?? true,
    };
    this.store = new Store<HostState>({
      status: 'idle',
      transport: null,
      roomId: null,
      joinUrl: null,
      pairing: null,
      refusals: NO_REFUSALS,
      signalingOnline: false,
      emulatorUrl: null,
      latencyMs: null,
      latencyStats: null,
      link: null,
      linkHistory: [],
      sensorHz: 0,
      device: null,
      controllerStatus: null,
      error: null,
    });
  }

  // ---- public API --------------------------------------------------------

  getState = (): HostState => this.store.get();
  subscribe = (listener: () => void): (() => void) => this.store.subscribe(listener);

  /** Latest accepted sensor frame (seq -1 until a controller sends one). */
  getLatestFrame(): SensorFrame {
    return this.latest;
  }

  get isConnected(): boolean {
    return this.active !== null;
  }

  onFrame(handler: (frame: SensorFrame) => void): () => void {
    return this.events.on('frame', handler);
  }

  onAction(handler: (action: ControlAction) => void): () => void {
    return this.events.on('action', handler);
  }

  /** Fires whenever a controller becomes active (send your full sync state here). */
  onConnect(handler: (transport: TransportMode) => void): () => void {
    return this.events.on('connect', handler);
  }

  onDisconnect(handler: () => void): () => void {
    return this.events.on('disconnect', handler);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.store.set({ status: 'connecting', error: null });
    this.connectSignaling();
    this.tickTimer = setInterval(() => this.tick(), 1000);
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.tickTimer = this.reconnectTimer = null;
    this.teardownRemote();
    this.signal?.close();
    this.signal = null;
    this.stopEmulator();
    this.setTransport(null, { status: 'idle', signalingOnline: false });
  }

  /** Opens the BroadcastChannel loopback and returns the iframe URL for the virtual phone. */
  startEmulator(): string | null {
    if (!isBroadcastSupported()) {
      this.store.set({ error: 'This browser does not support BroadcastChannel (needed for the emulator).' });
      return null;
    }
    if (!this.emu) {
      const channelId = randomId(10);
      this.emu = new BroadcastLink(channelId, 'host', (ch, data) => this.handleIncoming('emulator', ch, data));
      this.store.set({ emulatorUrl: buildEmulatorUrl(this.options.controllerUrl, channelId) });
    }
    return this.store.get().emulatorUrl;
  }

  stopEmulator(): void {
    if (!this.emu) return;
    this.emu.close();
    this.emu = null;
    this.sources.emulator.hello = false;
    this.store.set({ emulatorUrl: null });
    if (this.active === 'emulator') this.deactivate();
  }

  /**
   * "Pair a different phone": the relay disconnects the paired phone, retires the code and
   * opens pairing with a new code and QR. Returns false while signaling is offline.
   */
  reopenPairing(): boolean {
    if (!this.signal) return false;
    return this.signal.send({ t: 'reopen_pairing' });
  }

  /** Send feedback / sync state to the active controller over the reliable channel. */
  sendFeedback(input: FeedbackInput): boolean {
    const event: FeedbackEvent = { v: 1, type: 'feedback', ...input };
    if (input.vibratePattern) event.vibratePattern = sanitizeVibrationPattern(input.vibratePattern);
    return this.sendMessage(event);
  }

  // ---- signaling ---------------------------------------------------------

  private storageKey(): string {
    return `tetherkit:${this.options.app}:room`;
  }

  private loadRoom(): SavedRoom | null {
    if (!this.options.persistRoom || typeof sessionStorage === 'undefined') return this.room;
    try {
      const raw = sessionStorage.getItem(this.storageKey());
      const parsed = raw ? (JSON.parse(raw) as Partial<Record<keyof SavedRoom, unknown>>) : null;
      // Entries from before single-use pairing have no host key: ignored, so the host gets a fresh room.
      if (parsed && typeof parsed.roomId === 'string' && typeof parsed.hostKey === 'string') {
        return {
          roomId: parsed.roomId,
          hostKey: parsed.hostKey,
          ...(typeof parsed.token === 'string' ? { token: parsed.token } : {}),
        };
      }
    } catch {
      /* storage blocked */
    }
    return this.room;
  }

  private saveRoom(room: SavedRoom): void {
    this.room = room;
    if (!this.options.persistRoom || typeof sessionStorage === 'undefined') return;
    try {
      sessionStorage.setItem(this.storageKey(), JSON.stringify(room));
    } catch {
      /* storage blocked */
    }
  }

  private forgetRoom(): void {
    this.room = null;
    if (!this.options.persistRoom || typeof sessionStorage === 'undefined') return;
    try {
      sessionStorage.removeItem(this.storageKey());
    } catch {
      /* storage blocked */
    }
  }

  private joinUrlFor(roomId: string, token: string | undefined): string | null {
    return token ? buildJoinUrl(this.options.controllerUrl, roomId, token) : null;
  }

  private connectSignaling(): void {
    const client = new SignalingClient(this.options.signalingUrl, {
      onOpen: () => {
        this.reconnectDelay = 1000;
        this.store.set({ signalingOnline: true });
        const saved = this.loadRoom();
        client.send({
          t: 'register_host',
          app: this.options.app,
          ...(saved ? { resume: { roomId: saved.roomId, hostKey: saved.hostKey } } : {}),
        });
      },
      onMessage: (message) => this.handleSignal(message),
      onClose: () => {
        this.signal = null;
        this.store.set({ signalingOnline: false });
        // Relay traffic dies with the socket; a P2P link survives on its own.
        if (this.relay) this.teardownRemote();
        if (!this.active) this.store.set({ status: 'offline' });
        this.scheduleReconnect();
      },
    });
    this.signal = client;
    client.connect();
  }

  private scheduleReconnect(): void {
    if (!this.started || this.reconnectTimer) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 10_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.started && !this.signal) this.connectSignaling();
    }, delay);
  }

  private handleSignal(message: ServerToClient): void {
    switch (message.t) {
      case 'room_created': {
        this.relayIceServers = validateIceServers(message.iceServers) ?? [];
        const previous = this.loadRoom();
        const sentToken = typeof message.token === 'string' && message.token ? message.token : undefined;
        // A relay from before single-use pairing sends no `pairing` and no host key; its rooms
        // are open whenever it sends a token (Req 9.4: the QR keeps working during a rollout).
        const legacy = message.pairing !== 'open' && message.pairing !== 'claimed';
        const pairing: PairingState | null = legacy ? (sentToken ? 'open' : null) : message.pairing;
        const open = pairing === 'open';
        // A resumed host reuses the QR token it saved; a new room comes with a fresh one.
        const token = !open
          ? undefined
          : (sentToken ?? (message.resumed && previous?.roomId === message.roomId ? previous.token : undefined));
        if (typeof message.hostKey === 'string' && message.hostKey) {
          this.saveRoom({ roomId: message.roomId, hostKey: message.hostKey, ...(token ? { token } : {}) });
        } else {
          this.forgetRoom(); // nothing to resume with
        }
        this.store.set({
          roomId: message.roomId,
          joinUrl: open ? this.joinUrlFor(message.roomId, token) : null,
          pairing,
          ...(message.resumed ? {} : { refusals: NO_REFUSALS }),
          error: null,
          status: this.active ? 'connected' : 'waiting',
        });
        // Open, but the token was lost (storage cleared mid-session): ask for a new code and QR.
        // Only a relay that announced single-use pairing knows `reopen_pairing`.
        if (open && !token && !legacy) this.reopenPairing();
        break;
      }
      case 'pairing_claimed': {
        const saved = this.loadRoom();
        if (saved) this.saveRoom({ roomId: saved.roomId, hostKey: saved.hostKey });
        this.store.set({ pairing: 'claimed', joinUrl: null });
        break;
      }
      case 'pairing_opened': {
        const saved = this.loadRoom();
        if (saved) this.saveRoom({ roomId: message.roomId, hostKey: saved.hostKey, token: message.token });
        this.store.set({
          roomId: message.roomId,
          pairing: 'open',
          joinUrl: this.joinUrlFor(message.roomId, message.token),
          refusals: NO_REFUSALS,
        });
        break;
      }
      case 'pairing_refused': {
        const { count } = this.store.get().refusals;
        this.store.set({ refusals: { count: count + 1, lastAt: Date.now(), lastReason: message.reason } });
        break;
      }
      case 'peer_ready':
        this.beginNegotiation();
        break;
      case 'signal_answer':
        void this.rtc?.handleSignal('answer', message.data);
        break;
      case 'signal_ice':
        void this.rtc?.handleSignal('ice', message.data);
        break;
      case 'use_relay':
        this.activateRelay(false, message.reason ?? 'peer-request');
        break;
      case 'relay_frame':
        if (!this.relay) this.activateRelay(false, 'peer-relay-traffic');
        this.handleIncoming('remote', message.ch, message.d);
        break;
      case 'peer_left':
        if (message.role === 'controller') {
          this.teardownRemote();
          if (!this.active) this.store.set({ status: 'waiting' });
        }
        break;
      case 'error':
        this.store.set({ error: `${message.code}: ${message.message}` });
        if (message.code === 'TOO_MANY_ROOMS' || message.code === 'RATE_LIMITED') {
          this.store.set({ status: this.active ? 'connected' : 'error' });
          this.signal?.close();
          this.signal = null;
          this.store.set({ signalingOnline: false });
          this.reconnectDelay = Math.max(this.reconnectDelay, 5000);
          this.scheduleReconnect();
        }
        break;
      default:
        break;
    }
  }

  private beginNegotiation(): void {
    this.teardownRemote();
    this.negotiationStartedAt = Date.now();
    if (!this.active) this.store.set({ status: 'negotiating' });
    if (!isWebRtcSupported()) {
      this.activateRelay(true, 'webrtc-unsupported');
      return;
    }
    const session = new RtcSession({
      role: 'offerer',
      iceServers: [...this.options.iceServers, ...this.relayIceServers],
      sendSignal: (kind, data) =>
        this.signal?.send({ t: kind === 'offer' ? 'signal_offer' : kind === 'answer' ? 'signal_answer' : 'signal_ice', data }),
      onOpen: () => {
        if (this.p2pTimer) clearTimeout(this.p2pTimer);
        this.p2pTimer = null;
        if (this.relay) {
          // We already committed to the relay for this session; keep it simple.
          session.close();
          if (this.rtc === session) this.rtc = null;
          return;
        }
        const record: LinkRecord = { at: Date.now(), transport: 'p2p', iceServers: this.iceServerCounts() };
        this.recordLink(record);
        // getStats names the chosen pair once ICE has settled (Req 5.3).
        if (this.pairTimer) clearTimeout(this.pairTimer);
        this.pairTimer = setTimeout(() => {
          this.pairTimer = null;
          void session.selectedPair().then((pair) => {
            if (pair && this.rtc === session) this.replaceLink(record, { ...record, pair });
          });
        }, 1000);
      },
      onMessage: (ch, data) => {
        if (!this.relay) this.handleIncoming('remote', ch, data);
      },
      onFailed: (reason) => {
        if (this.rtc === session) this.activateRelay(true, reason);
      },
    });
    this.rtc = session;
    session.start().catch((error) => {
      console.warn('[tetherkit] Could not create WebRTC offer', error);
      this.activateRelay(true, 'offer-failed');
    });
    this.p2pTimer = setTimeout(() => {
      this.p2pTimer = null;
      if (this.rtc === session && !session.isOpen) this.activateRelay(true, 'p2p-timeout');
    }, this.options.p2pTimeoutMs);
  }

  private activateRelay(notifyPeer: boolean, reason: string): void {
    if (this.p2pTimer) clearTimeout(this.p2pTimer);
    this.p2pTimer = null;
    const session = this.rtc?.diagnostics ?? null;
    if (this.rtc) {
      this.rtc.close();
      this.rtc = null;
    }
    if (this.relay) return;
    this.relay = true;
    const now = Date.now();
    this.recordLink({
      at: now,
      transport: 'ws-relay',
      fallback: {
        // The phone's reason (use_relay) is capped at 64 characters by the relay; cap it here too.
        reason: reason.slice(0, 64),
        decidedBy: notifyPeer ? 'host' : 'phone',
        afterMs: this.negotiationStartedAt ? Math.max(0, now - this.negotiationStartedAt) : 0,
        session,
      },
      iceServers: this.iceServerCounts(),
    });
    if (notifyPeer) this.signal?.send({ t: 'use_relay', reason });
    if (this.active === 'remote') this.setTransport('ws-relay');
  }

  private recordLink(record: LinkRecord): void {
    this.store.set({ link: record, linkHistory: [record, ...this.store.get().linkHistory].slice(0, 5) });
  }

  private replaceLink(old: LinkRecord, next: LinkRecord): void {
    const { link, linkHistory } = this.store.get();
    this.store.set({ link: link === old ? next : link, linkHistory: linkHistory.map((r) => (r === old ? next : r)) });
  }

  /** STUN and TURN URLs this host uses, and how many of them the relay issued. */
  private iceServerCounts(): LinkRecord['iceServers'] {
    let stun = 0;
    let turn = 0;
    let fromRelay = 0;
    const urlsOf = (server: RTCIceServer) => (Array.isArray(server.urls) ? server.urls : [server.urls]);
    for (const server of [...this.options.iceServers, ...this.relayIceServers]) {
      for (const url of urlsOf(server)) {
        if (/^stun:/i.test(url)) stun++;
        else if (/^turns?:/i.test(url)) turn++;
      }
    }
    for (const server of this.relayIceServers) fromRelay += urlsOf(server).length;
    return { stun, turn, fromRelay };
  }

  /** Every transport change starts the latency numbers afresh (Req 6.4). */
  private setTransport(transport: TransportMode | null, patch: Partial<HostState> = {}): void {
    if (transport !== this.store.get().transport) {
      this.latencySamples = [];
      this.store.set({ ...patch, transport, latencyMs: null, latencyStats: null });
    } else {
      this.store.set({ ...patch, transport });
    }
  }

  /** Forget the phone link (WebRTC + relay). The emulator link is unaffected. */
  private teardownRemote(): void {
    if (this.p2pTimer) clearTimeout(this.p2pTimer);
    this.p2pTimer = null;
    if (this.pairTimer) clearTimeout(this.pairTimer);
    this.pairTimer = null;
    this.rtc?.close();
    this.rtc = null;
    this.relay = false;
    this.sources.remote.hello = false;
    if (this.active === 'remote') this.deactivate();
    // The phone is gone: its record stays in the history, but it is no longer the current link.
    if (this.store.get().link) this.store.set({ link: null });
  }

  // ---- link handling -----------------------------------------------------

  private sendOn(source: Source, channel: LinkChannel, data: string): boolean {
    if (source === 'emulator') return this.emu?.send(channel, data) ?? false;
    if (this.relay) {
      if (!this.signal) return false;
      if (channel === 'sensor' && this.signal.bufferedAmount > 64 * 1024) return false;
      return this.signal.send({ t: 'relay_frame', ch: channel, d: data });
    }
    return this.rtc?.send(channel, data) ?? false;
  }

  private sendMessage(message: TetherMessage, source: Source | null = this.active): boolean {
    if (!source) return false;
    return this.sendOn(source, channelFor(message.type), encodeMessage(message));
  }

  private transportOf(source: Source): TransportMode {
    return source === 'emulator' ? 'local-emulator' : this.relay ? 'ws-relay' : 'p2p';
  }

  private isFresh(source: Source): boolean {
    const s = this.sources[source];
    return s.hello && performance.now() - s.lastSeen < STALE_AFTER_MS;
  }

  private activate(source: Source, newSession: boolean): void {
    if (newSession) this.guard.reset();
    this.active = source;
    const transport = this.transportOf(source);
    this.setTransport(transport, { status: 'connected', error: null });
    this.events.emit('connect', transport);
  }

  private deactivate(): void {
    this.active = null;
    this.latest = { ...this.latest, primaryHeld: false };
    // Fall back to another live link if there is one.
    const other: Source | null = this.isFresh('remote') ? 'remote' : this.isFresh('emulator') ? 'emulator' : null;
    if (other) {
      this.activate(other, true);
      return;
    }
    this.setTransport(null, {
      status: this.room ? 'waiting' : this.signal ? 'connecting' : 'offline',
      latencyMs: null,
      sensorHz: 0,
      device: null,
      controllerStatus: null,
    });
    this.events.emit('disconnect');
  }

  private handleIncoming(source: Source, _channel: LinkChannel, raw: string): void {
    const message = decodeMessage(raw);
    if (!message) return;
    const state = this.sources[source];

    if (message.type === 'hello') {
      state.hello = true;
      state.lastSeen = performance.now();
      this.sendMessage({ v: 1, type: 'ack', app: this.options.app, sessionId: message.sessionId }, source);
      this.store.set({ device: message.device });
      this.activate(source, true);
      return;
    }
    if (!state.hello) return;
    state.lastSeen = performance.now();

    if (this.active !== source) {
      if (this.active && this.isFresh(this.active)) return;
      this.activate(source, false);
    }

    switch (message.type) {
      case 'sensor':
        if (this.guard.accept(message.seq)) {
          this.latest = message;
          this.framesThisSecond++;
          this.events.emit('frame', message);
        }
        break;
      case 'action':
        this.events.emit('action', message);
        break;
      case 'pong': {
        const sample = (performance.now() - message.t) / 2;
        if (sample >= 0 && sample < 10_000) {
          this.latencySamples.push(sample);
          if (this.latencySamples.length > MAX_LATENCY_SAMPLES) this.latencySamples.shift();
          const prev = this.store.get().latencyMs;
          const smoothed = prev === null ? sample : prev * 0.7 + sample * 0.3;
          this.store.set({ latencyMs: Math.round(smoothed * 10) / 10 });
        }
        break;
      }
      case 'status':
        this.store.set({ controllerStatus: message });
        break;
      default:
        break;
    }
  }

  private tick(): void {
    this.store.set({ sensorHz: this.framesThisSecond, latencyStats: latencyStats(this.latencySamples) });
    this.framesThisSecond = 0;
    if (this.active && !this.isFresh(this.active)) {
      this.deactivate();
      return;
    }
    if (this.active) {
      this.sendMessage({ v: 1, type: 'ping', id: ++this.pingId, t: performance.now() });
    }
  }
}
