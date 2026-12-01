export interface RotateHintProps {
  /** Default true. Lets an app keep the component mounted and switch it per screen. */
  enabled?: boolean;
  message?: string;
}

/**
 * A full-screen "Turn your phone upright" overlay that shows only when a phone is held
 * sideways (landscape, height ≤ 500 px). For apps that cannot offer a usable landscape layout
 * (controller-reliability Req 4.4). Opt-in: tether-deck and phantom-beam have landscape
 * layouts and do not use it (decision D5).
 */
export function RotateHint({ enabled = true, message = 'Turn your phone upright' }: RotateHintProps) {
  if (!enabled) return null;
  return (
    <div className="tk-rotate-hint" role="status">
      <svg className="tk-rotate-hint__phone" viewBox="0 0 48 48" aria-hidden>
        <rect x="15" y="6" width="18" height="36" rx="3" fill="none" stroke="currentColor" strokeWidth="2.5" />
        <path d="M21 37h6" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      <p>{message}</p>
    </div>
  );
}
