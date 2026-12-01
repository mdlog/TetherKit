/**
 * Adaptive graphics quality (haunting G5): the desktop measures its frame rate and, below 30 fps
 * for 2 s, steps down one level. It never steps back up by itself; `?quality=high|low` or the
 * toolbar button overrides it.
 *
 *   3 HIGH  post-processing, shadows, pixel ratio up to 1.5
 *   2 MED   no post-processing
 *   1 LOW   no shadows either
 *   0 MIN   pixel ratio 1 as well
 *
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
export type QualityLevel = 0 | 1 | 2 | 3;

export const LOW_FPS = 30;
export const LOW_FPS_MS = 2000;
/**
 * Readings come every 500 ms while frames render. A longer gap means the page was hidden or the
 * main thread stalled (a shader compile): that reading measures the gap, not the machine.
 */
export const READING_GAP_MS = 1500;

const LABELS = ['MIN', 'LOW', 'MED', 'HIGH'] as const;

export function qualityLabel(level: QualityLevel): (typeof LABELS)[number] {
  return LABELS[level];
}

/** `?quality=high` and `?quality=low` fix the level; anything else starts high and adapts. */
export function qualityFromQuery(search: string): { level: QualityLevel; auto: boolean } {
  const value = new URLSearchParams(search).get('quality');
  if (value === 'high') return { level: 3, auto: false };
  if (value === 'low') return { level: 0, auto: false };
  return { level: 3, auto: true };
}

export class QualityGovernor {
  private current: QualityLevel;
  private automatic: boolean;
  /** When the frame rate was last fine (or when watching began); null before the first reading. */
  private since: number | null = null;
  /** When the previous reading came. */
  private last: number | null = null;

  constructor(start: { level: QualityLevel; auto: boolean }) {
    this.current = start.level;
    this.automatic = start.auto;
  }

  get level(): QualityLevel {
    return this.current;
  }

  get auto(): boolean {
    return this.automatic;
  }

  /** One frame-rate reading; returns the level to use. */
  observe(fps: number, now: number): QualityLevel {
    if (!this.automatic || !Number.isFinite(fps) || !Number.isFinite(now)) return this.current;
    const gap = this.last === null ? 0 : now - this.last;
    this.last = now;
    if (fps >= LOW_FPS || this.since === null || gap > READING_GAP_MS) {
      this.since = now;
      return this.current;
    }
    if (now - this.since >= LOW_FPS_MS && this.current > 0) {
      this.current = (this.current - 1) as QualityLevel;
      this.since = now;
    }
    return this.current;
  }

  /** A level picked by hand: it stays until the next pick. */
  choose(level: QualityLevel): void {
    this.current = level;
    this.automatic = false;
  }
}
