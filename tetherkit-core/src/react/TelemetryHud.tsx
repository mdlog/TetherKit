import { useId, useState } from 'react';
import type { HostState } from '../host';
import { linkDetails } from '../link/link-details';
import { TransportBadge } from './TransportBadge';

export interface TelemetryHudProps {
  state: HostState;
  /** Render FPS measured by the app's own loop. */
  fps?: number;
  className?: string;
}

/**
 * Compact live link metrics: transport, latency, sensor rate, FPS, phone battery. "Link details"
 * opens a panel that says why the link is on the relay (or which path P2P took), with a hint
 * and the latency statistics (controller-reliability Req 6).
 */
export function TelemetryHud({ state, fps, className }: TelemetryHudProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const idle =
    state.status === 'negotiating' ? 'LINKING' : state.status === 'offline' ? 'OFFLINE' : 'NO PHONE';
  const battery = state.controllerStatus?.battery;
  const input = state.controllerStatus?.inputSource ?? state.device?.inputSource;
  return (
    <div
      className={`tk-hud ${className ?? ''}`}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) setOpen(false);
      }}
    >
      <span className="tk-hud__live" role="status" aria-live="polite">
      <TransportBadge transport={state.transport} idleLabel={idle} />
      <span className="tk-hud__metric" title="Estimated one-way latency (RTT / 2)">
        <b>{state.latencyMs !== null ? state.latencyMs.toFixed(1) : '—'}</b> ms
      </span>
      <span className="tk-hud__metric" title="Sensor frames received per second">
        <b>{state.sensorHz}</b> Hz
      </span>
      {fps !== undefined && (
        <span className="tk-hud__metric" title="Render frames per second">
          <b>{fps}</b> fps
        </span>
      )}
      {input && <span className="tk-hud__metric tk-hud__tag">{input === 'gyro' ? 'GYRO' : 'TOUCH'}</span>}
      {battery !== undefined && (
        <span className="tk-hud__metric" title="Phone battery">
          <b>{Math.round(battery * 100)}</b>%
        </span>
      )}
      </span>
      <button
        type="button"
        className="tk-hud__toggle"
        aria-label="Link details"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        details
      </button>
      <div id={panelId} className="tk-hud__details" hidden={!open}>
        {open && (
          <dl>
            {linkDetails(state.link, state.latencyStats).map((row) => (
              <div key={row.label} className="tk-hud__row">
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}
