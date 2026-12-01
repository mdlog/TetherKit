/**
 * A row of glass jars, one per entity: filled jars hold what this hunt caught (haunting G1.3).
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
import type { CSSProperties } from 'react';
import type { EntityKind } from '../shared/phantom-protocol';
import { jarSlots } from './jars';

export const KIND_COLORS: Record<EntityKind, string> = {
  wraith: '#7fe8ff',
  mimic: '#ff2a4a',
  matron: '#c3a2ff',
};

/** A sheet-ghost silhouette for a 12×16 jar, sitting inside the glass. */
export const GHOST_PATH = 'M6 4.6c-2 0-3.2 1.5-3.2 3.4v5.4l1.05-0.9 1.05 0.9 1.1-0.9 1.1 0.9 1.05-0.9 1.05 0.9V8c0-1.9-1.2-3.4-3.2-3.4z';

export function Jar({ kind }: { kind: EntityKind | null }) {
  return (
    <svg className={`pc-jar ${kind ? 'is-full' : ''}`} viewBox="0 0 12 16" aria-hidden style={kind ? ({ '--jar-color': KIND_COLORS[kind] } as CSSProperties) : undefined}>
      <rect className="pc-jar__lid" x="2.2" y="0.6" width="7.6" height="2.2" rx="0.6" />
      <rect className="pc-jar__glass" x="1" y="2.8" width="10" height="12.6" rx="2.6" />
      {kind && <path className="pc-jar__ghost" d={GHOST_PATH} />}
    </svg>
  );
}

export interface JarShelfProps {
  captured: readonly EntityKind[];
  total: number;
  /** Accessible name; defaults to "Purified N of M". */
  label?: string;
}

export function JarShelf({ captured, total, label }: JarShelfProps) {
  const slots = jarSlots(captured, total);
  const columns = slots.length > 4 ? Math.ceil(slots.length / 2) : Math.max(1, slots.length);
  return (
    <span
      className="pc-jars"
      role="img"
      aria-label={label ?? `Purified ${captured.length} of ${total}`}
      style={{ '--jar-cols': String(columns) } as CSSProperties}
    >
      {slots.map((kind, i) => (
        <Jar key={i} kind={kind} />
      ))}
    </span>
  );
}
