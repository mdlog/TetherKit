import { useEffect, useState } from 'react';
import { isLoopbackHost } from '../config';
import type { HostState, PairingRefusals } from '../host';
import type { DeviceInfo } from '../protocol/types';
import { RefusedIcon } from './icons';
import { QrCode } from './QrCode';
import { TransportBadge } from './TransportBadge';

export interface PairingCardProps {
  state: HostState;
  emulatorOpen: boolean;
  onToggleEmulator: () => void;
  /** "Pair a different phone" (after a confirmation). Pass `() => host.reopenPairing()`. */
  onReopenPairing: () => void;
  title?: string;
  className?: string;
}

const PLATFORM_LABEL: Record<DeviceInfo['platform'], string> = {
  ios: 'iOS',
  android: 'Android',
  desktop: 'desktop browser',
  other: 'phone',
};

/** Status line once a phone has paired (the room is claimed). */
function claimedText(state: HostState): string {
  if (state.status === 'connected') {
    if (state.transport === 'local-emulator') return 'Virtual Phone linked';
    return state.device ? `Phone paired · ${PLATFORM_LABEL[state.device.platform]}` : 'Phone paired';
  }
  if (!state.signalingOnline) return 'Signaling offline — retrying.';
  if (state.status === 'negotiating') return 'Phone back — opening the link…';
  return 'Phone disconnected, waiting for it to reconnect';
}

function ago(ms: number): string {
  if (ms < 60_000) return 'just now';
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min ago`;
  return `${Math.floor(ms / 3_600_000)} h ago`;
}

/** "1 device was refused · just now": someone used a stale QR or tried to join the paired room. */
function RefusalNotice({ refusals }: { refusals: PairingRefusals }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (refusals.count === 0) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [refusals.count, refusals.lastAt]);
  // The live region is always present, so screen readers announce the first refusal too.
  return (
    <p className="tk-refusals" role="status">
      {refusals.count > 0 && (
        <>
          <RefusedIcon />
          <span>
            {refusals.count === 1 ? '1 device was refused' : `${refusals.count} devices were refused`} ·{' '}
            {ago(Math.max(0, now - (refusals.lastAt ?? now)))}
          </span>
        </>
      )}
    </p>
  );
}

/** "Pair a different phone", with an inline confirmation because it disconnects the phone. */
function ReopenControl({ onReopen, disabled }: { onReopen: () => void; disabled: boolean }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button type="button" className="tk-btn tk-btn--ghost" onClick={() => setConfirming(true)} disabled={disabled}>
        Pair a different phone
      </button>
    );
  }
  return (
    <div className="tk-reopen" role="group" aria-label="Pair a different phone">
      <span className="tk-reopen__question">Disconnect this phone and show a new code?</span>
      <button
        type="button"
        className="tk-btn tk-btn--small tk-btn--danger"
        disabled={disabled}
        onClick={() => {
          setConfirming(false);
          onReopen();
        }}
      >
        Disconnect and show new code
      </button>
      <button type="button" className="tk-btn tk-btn--ghost tk-btn--small" onClick={() => setConfirming(false)}>
        Cancel
      </button>
    </div>
  );
}

function statusText(state: HostState): string {
  switch (state.status) {
    case 'connecting':
      return 'Contacting signaling server…';
    case 'waiting':
      return 'Scan with your phone camera';
    case 'negotiating':
      return 'Phone found — opening WebRTC link…';
    case 'connected':
      return state.transport === 'local-emulator' ? 'Virtual Phone linked' : 'Controller connected';
    case 'offline':
      return 'Signaling offline — retrying. The emulator still works.';
    case 'error':
      return state.error ?? 'Something went wrong';
    default:
      return 'Starting…';
  }
}

/**
 * QR + 6-character room code + copy link + "Try Virtual Phone" button.
 * The QR is single-use: once a phone pairs, the card becomes a compact bar with no QR, no
 * code and no "Show QR", only the link state and "Pair a different phone", and it stays
 * compact while the phone is away. While pairing is open it collapses when a link is up.
 */
export function PairingCard({
  state,
  emulatorOpen,
  onToggleEmulator,
  onReopenPairing,
  title = 'Pair a phone',
  className,
}: PairingCardProps) {
  const connected = state.status === 'connected';
  const [expanded, setExpanded] = useState(!connected);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setExpanded(!connected);
  }, [connected]);

  const loopback = typeof location !== 'undefined' && isLoopbackHost(location.hostname);
  const code = state.roomId ? `${state.roomId.slice(0, 3)} ${state.roomId.slice(3)}` : '··· ···';

  const copy = async () => {
    if (!state.joinUrl) return;
    try {
      await navigator.clipboard.writeText(state.joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('Copy this link', state.joinUrl);
    }
  };

  const emulatorButton = (
    <button type="button" className="tk-btn tk-btn--primary" onClick={onToggleEmulator} aria-pressed={emulatorOpen}>
      {emulatorOpen ? 'Close Virtual Phone' : 'Try Virtual Phone (Split-View)'}
    </button>
  );

  if (state.pairing === 'claimed') {
    return (
      <section className={`tk-card tk-card--slim tk-card--paired ${className ?? ''}`} aria-label={title}>
        <div className="tk-card__row">
          <TransportBadge transport={state.transport} />
          <span className="tk-card__slim-text">{claimedText(state)}</span>
          <ReopenControl onReopen={onReopenPairing} disabled={!state.signalingOnline} />
          {/* A paired presenter doesn't need the Virtual Phone offer; only a way to close it. */}
          {emulatorOpen && emulatorButton}
        </div>
        <RefusalNotice refusals={state.refusals} />
      </section>
    );
  }

  if (!expanded) {
    return (
      <section className={`tk-card tk-card--slim ${className ?? ''}`} aria-label={title}>
        <TransportBadge transport={state.transport} />
        <span className="tk-card__slim-text">{statusText(state)}</span>
        <button type="button" className="tk-btn tk-btn--ghost" onClick={() => setExpanded(true)}>
          Show QR
        </button>
        {emulatorButton}
      </section>
    );
  }

  return (
    <section className={`tk-card ${className ?? ''}`} aria-label={title}>
      <header className="tk-card__head">
        <h2 className="tk-card__title">{title}</h2>
        <span className={`tk-dot ${state.signalingOnline ? 'tk-dot--ok' : 'tk-dot--warn'}`} title="Signaling" />
        {connected && (
          <button type="button" className="tk-btn tk-btn--ghost tk-btn--small" onClick={() => setExpanded(false)}>
            Hide
          </button>
        )}
      </header>

      <div className="tk-card__qr">
        {state.joinUrl ? (
          <QrCode value={state.joinUrl} size={176} label="Scan to open the phone controller" />
        ) : (
          <div className="tk-card__qr-placeholder" aria-hidden>
            <span className="tk-spinner" />
          </div>
        )}
      </div>

      <div className="tk-card__code" aria-label="Room code">
        {code}
      </div>
      <p className="tk-card__status">{statusText(state)}</p>
      <RefusalNotice refusals={state.refusals} />

      <div className="tk-card__actions">
        <button type="button" className="tk-btn" onClick={copy} disabled={!state.joinUrl}>
          {copied ? 'Copied!' : 'Copy link'}
        </button>
        {emulatorButton}
      </div>

      {loopback && (
        <p className="tk-note tk-note--warn">
          Phones can’t reach <code>localhost</code>. Open this page through your LAN IP or an HTTPS tunnel to pair a
          real phone — or use the Virtual Phone.
        </p>
      )}
      <p className="tk-note">
        No app install. Open the link in Safari or Chrome (not an in-app browser) for full gyro control.
      </p>
    </section>
  );
}
