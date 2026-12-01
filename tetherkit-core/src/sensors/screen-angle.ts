/**
 * The screen's rotation from its natural orientation, counter-clockwise (W3C Screen
 * Orientation). `screen.orientation` is Baseline since 2023 (Safari 16.4); older iOS only has
 * `window.orientation` (−90, 0, 90, 180), where −90 means 270.
 */
export type ScreenAngle = 0 | 90 | 180 | 270;

/** 0, 90, 180 or 270 for any input: the nearest quadrant of a finite number, otherwise 0. */
export function normalizeScreenAngle(raw: unknown): ScreenAngle {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  const quadrant = ((Math.round(raw / 90) % 4) + 4) % 4;
  return (quadrant * 90) as ScreenAngle;
}

interface OrientationLike extends EventTarget {
  angle?: unknown;
}

function screenOrientation(): OrientationLike | null {
  const s = (globalThis as { screen?: { orientation?: OrientationLike } }).screen;
  return s?.orientation && typeof s.orientation.addEventListener === 'function' ? s.orientation : null;
}

function legacyWindow(): (EventTarget & { orientation?: unknown }) | null {
  const w = (globalThis as { window?: EventTarget & { orientation?: unknown } }).window;
  return w && typeof w.addEventListener === 'function' ? w : null;
}

/** The current screen angle; 0 where neither API exists. */
export function readScreenAngle(): ScreenAngle {
  const orientation = screenOrientation();
  if (orientation) return normalizeScreenAngle(orientation.angle);
  return normalizeScreenAngle(legacyWindow()?.orientation);
}

/** Calls `onChange` with the new angle on every rotation. Returns the unsubscribe function. */
export function watchScreenAngle(onChange: (angle: ScreenAngle) => void): () => void {
  const target = screenOrientation() ?? legacyWindow();
  if (!target) return () => {};
  const type = screenOrientation() ? 'change' : 'orientationchange';
  const listener = () => onChange(readScreenAngle());
  target.addEventListener(type, listener);
  return () => target.removeEventListener(type, listener);
}
