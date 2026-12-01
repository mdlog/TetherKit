import type { ReactNode } from 'react';
import type { ControllerState, TetherController } from '../controller';
import { TransportBadge } from './TransportBadge';

export interface ControllerStatusBarProps {
  controller: TetherController;
  state: ControllerState;
  recenterLabel?: string;
  children?: ReactNode;
}

function statusLabel(state: ControllerState): string {
  switch (state.status) {
    case 'connected':
      return 'Linked';
    case 'negotiating':
      return 'Linking…';
    case 'connecting':
      return 'Connecting…';
    case 'reconnecting':
      return 'Reconnecting…';
    case 'host-left':
      return 'Desktop away';
    case 'error':
      return 'Error';
    default:
      return 'Idle';
  }
}

const iconProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

function GyroIcon() {
  return (
    <svg {...iconProps}>
      <rect x="8" y="3" width="8" height="18" rx="2" />
      <path d="M4 8a9 9 0 0 0 0 8M20 8a9 9 0 0 1 0 8" />
    </svg>
  );
}

function TouchIcon() {
  return (
    <svg {...iconProps}>
      <path d="M9 11V5a2 2 0 0 1 4 0v6" />
      <path d="M13 10a2 2 0 0 1 4 0v1a2 2 0 0 1 3 1.7V15a6 6 0 0 1-6 6h-1.5a6 6 0 0 1-5-2.7L5 15a2 2 0 0 1 3.2-2.4L9 13.5" />
    </svg>
  );
}

function RecenterIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  );
}

/**
 * Top strip on every controller: transport, link state, input source switch, recenter.
 * It must fit a 360 px phone with app buttons added as children, so it never wraps:
 * the state text and button labels drop out on narrow screens (see tetherkit.css).
 */
export function ControllerStatusBar({ controller, state, recenterLabel = 'Recenter', children }: ControllerStatusBarProps) {
  const canGyro = controller.env.hasOrientationEvent && !controller.env.isInAppBrowser && state.target?.kind === 'room';
  const gyro = state.inputSource === 'gyro';
  const toggleInput = () => {
    if (gyro) controller.useTouch();
    else void controller.enableSensors(); // runs inside this tap (iOS permission)
  };
  return (
    <header className="tk-statusbar">
      <TransportBadge transport={state.transport} idleLabel={statusLabel(state).toUpperCase()} />
      <span className={`tk-statusbar__state tk-statusbar__state--${state.status}`}>{statusLabel(state)}</span>
      <span className="tk-statusbar__spacer" />
      {children}
      {canGyro && (
        <button
          type="button"
          className="tk-btn tk-btn--ghost tk-btn--small tk-statusbar__btn tk-statusbar__btn--collapse"
          onClick={toggleInput}
          aria-label={gyro ? 'Input: gyro. Switch to touch' : 'Input: touch. Switch to gyro'}
          title={gyro ? 'Using the gyro. Tap to use the touch pad' : 'Using the touch pad. Tap to use the gyro'}
        >
          {gyro ? <GyroIcon /> : <TouchIcon />}
          <span className="tk-statusbar__label">{gyro ? 'Gyro' : 'Touch'}</span>
        </button>
      )}
      <button
        type="button"
        className="tk-btn tk-btn--small tk-statusbar__btn"
        onClick={() => controller.recenter()}
        aria-label={recenterLabel}
      >
        <RecenterIcon />
        <span className="tk-statusbar__label">{recenterLabel}</span>
      </button>
    </header>
  );
}
