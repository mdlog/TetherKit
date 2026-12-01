import type { ReactNode } from 'react';

/**
 * Line icons for the phone status bar, drawn on a 24×24 grid. Stroke, size and
 * colour come from CSS (`.tk-statusbar__btn svg`), so every icon matches.
 */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

/** Phone with motion arcs: "aim by tilting the phone". */
export const TiltIcon = () => (
  <Icon>
    <rect x="8.5" y="4" width="7" height="16" rx="1.8" transform="rotate(-18 12 12)" />
    <path d="M3.6 14.6a8.6 8.6 0 0 0 3.1 4.6M20.4 9.4a8.6 8.6 0 0 0-3.1-4.6" />
  </Icon>
);

/** Crosshair: "make the current pose the centre". */
export const RecenterIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="6.5" />
    <circle cx="12" cy="12" r="1.2" />
    <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
  </Icon>
);

/** Phone between vibration marks: a hardware motor is present. */
export const VibrateIcon = () => (
  <Icon>
    <rect x="8" y="4" width="8" height="16" rx="2" />
    <path d="M4.5 8.5v7M19.5 8.5v7M1.5 10.5v3M22.5 10.5v3" />
  </Icon>
);

/** Phone sending sound waves: no motor, the audio pulse and edge glow stand in. */
export const AudioPulseIcon = () => (
  <Icon>
    <rect x="3.5" y="4" width="8" height="16" rx="2" />
    <path d="M15 9.5a3.6 3.6 0 0 1 0 5M18 7a7.2 7.2 0 0 1 0 10" />
  </Icon>
);

export const SpeakerIcon = ({ muted }: { muted: boolean }) => (
  <Icon>
    <path d="M3.5 9.5h3.5l4.5-4v13l-4.5-4H3.5z" />
    {muted ? <path d="M15.5 9.5l5 5M20.5 9.5l-5 5" /> : <path d="M15 9.5a3.6 3.6 0 0 1 0 5M18 7a7.2 7.2 0 0 1 0 10" />}
  </Icon>
);

/** Circle with a bar: a device was refused. */
export const RefusedIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M6 18L18 6" />
  </Icon>
);
