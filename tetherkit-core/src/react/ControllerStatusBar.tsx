import { useState, type ReactNode } from 'react';
import type { ControllerState, TetherController } from '../controller';
import { AudioPulseIcon, RecenterIcon, SpeakerIcon, TiltIcon, VibrateIcon } from './icons';
import { TransportBadge } from './TransportBadge';

export interface ControllerStatusBarProps {
  controller: TetherController;
  state: ControllerState;
  /** Accessible name of the recenter button. */
  recenterLabel?: string;
  /** Adds a button that fires a test pulse: the motor when there is one, otherwise the audio + glow fallback. */
  hapticTest?: boolean;
  /** Adds a mute toggle for the controller's Web Audio cues. */
  muteToggle?: boolean;
  /** Extra app buttons, placed before the built-in ones. Give them `tk-statusbar__btn`, an SVG icon and an `aria-label`. */
  children?: ReactNode;
}

function statusLabel(state: ControllerState): string {
  switch (state.status) {
    case 'connected':
      return 'LINKED';
    case 'negotiating':
      return 'LINKING…';
    case 'connecting':
      return 'CONNECTING…';
    case 'reconnecting':
      return 'RECONNECTING…';
    case 'host-left':
      return 'DESKTOP AWAY';
    case 'error':
      return 'ERROR';
    default:
      return 'IDLE';
  }
}

/**
 * Top strip on every controller. The badge is the only link indicator: it shows the
 * transport once linked and the link state before that. Every control is a 44 px icon button.
 */
export function ControllerStatusBar({
  controller,
  state,
  recenterLabel = 'Recenter',
  hapticTest = false,
  muteToggle = false,
  children,
}: ControllerStatusBarProps) {
  const [muted, setMuted] = useState(() => controller.feedback.synth.muted);
  const canGyro = controller.env.hasOrientationEvent && !controller.env.isInAppBrowser && state.target?.kind === 'room';
  const gyro = state.inputSource === 'gyro';
  const hasMotor = controller.feedback.canVibrate;
  const linked = state.status === 'connected';

  const toggleInput = () => {
    if (gyro) controller.useTouch();
    else void controller.enableSensors(); // runs inside this tap (iOS permission)
  };
  const toggleMute = () => {
    controller.feedback.synth.setMuted(!muted);
    setMuted(!muted);
  };

  return (
    <header className="tk-statusbar">
      <span className="tk-statusbar__link" role="status">
        <TransportBadge
          transport={linked ? state.transport : null}
          idleLabel={statusLabel(state)}
          idleTone={state.status === 'error' ? 'error' : state.status === 'host-left' || state.status === 'reconnecting' ? 'warn' : 'idle'}
        />
      </span>
      <div className="tk-statusbar__actions">
        {children}
        {hapticTest && (
          <button
            type="button"
            className={`tk-statusbar__btn ${hasMotor ? 'tk-statusbar__btn--motor' : 'tk-statusbar__btn--audio'}`}
            onClick={() => controller.feedback.vibrate([45, 35, 90], 0.8)}
            aria-label={hasMotor ? 'Test the vibration motor' : 'Test feedback: no vibration motor, audio and screen glow instead'}
            title={hasMotor ? 'Vibration motor: tap to test' : 'No vibration motor: tap to test the audio and glow fallback'}
          >
            {hasMotor ? <VibrateIcon /> : <AudioPulseIcon />}
          </button>
        )}
        {muteToggle && (
          <button type="button" className="tk-statusbar__btn tk-statusbar__btn--mute" onClick={toggleMute} aria-label="Mute sound" aria-pressed={muted}>
            <SpeakerIcon muted={muted} />
          </button>
        )}
        {canGyro && (
          <button
            type="button"
            className="tk-statusbar__btn tk-statusbar__btn--toggle"
            onClick={toggleInput}
            aria-label="Aim by tilting the phone"
            aria-pressed={gyro}
            title={gyro ? 'Gyro aim is on. Tap to use the touch trackpad' : 'Touch trackpad is on. Tap to aim by tilting'}
          >
            <TiltIcon />
          </button>
        )}
        <button type="button" className="tk-statusbar__btn" onClick={() => controller.recenter()} aria-label={recenterLabel} title={recenterLabel}>
          <RecenterIcon />
        </button>
      </div>
    </header>
  );
}
