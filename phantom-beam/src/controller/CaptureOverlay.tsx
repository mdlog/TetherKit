/**
 * The capture: the entity's silhouette swirls into a glass jar and the lid seals (haunting G1.2).
 * Drawn inside the EMF panel (out of its layout flow), so the UV button stays free; it never takes touch input.
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
import { useEffect, type CSSProperties } from 'react';
import type { EntityKind } from '../shared/phantom-protocol';
import { GHOST_PATH, KIND_COLORS } from './JarShelf';

/** Whole animation, in ms. */
export const CAPTURE_MS = 1600;
/** When the lid seals (the phone plays its seal sound and buzz then), in ms. */
export const SEAL_MS = 1100;

const NAMES: Record<EntityKind, string> = { wraith: 'WRAITH', mimic: 'MIMIC', matron: 'THE MATRON' };

export function CaptureOverlay({ kind, onDone }: { kind: EntityKind; onDone: () => void }) {
  useEffect(() => {
    const id = setTimeout(onDone, CAPTURE_MS);
    return () => clearTimeout(id);
  }, [onDone]);

  return (
    // The Matron fills a large jar (haunting G3.2).
    <div className={`pc-capture ${kind === 'matron' ? 'pc-capture--large' : ''}`} aria-hidden style={{ '--jar-color': KIND_COLORS[kind] } as CSSProperties}>
      <svg className="pc-capture__jar" viewBox="0 0 12 16">
        <g className="pc-capture__ghost">
          <path d={GHOST_PATH} />
          <circle cx="5" cy="7.6" r="0.45" />
          <circle cx="7" cy="7.6" r="0.45" />
        </g>
        <rect className="pc-jar__glass" x="1" y="2.8" width="10" height="12.6" rx="2.6" />
        <rect className="pc-capture__lid" x="2.2" y="0.6" width="7.6" height="2.2" rx="0.6" />
        <rect className="pc-capture__glint" x="2.4" y="4" width="1" height="8" rx="0.5" />
      </svg>
      <strong className="pc-capture__label">{NAMES[kind]} CAUGHT</strong>
    </div>
  );
}
