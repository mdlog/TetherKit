/**
 * Pure helpers for the phone's jar shelf and capture animation (haunting G1).
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
import type { EntityKind } from '../shared/phantom-protocol';

/** The most jars the shelf ever shows, whatever `total` says. */
export const MAX_JARS = 8;

/**
 * Kinds caught since `prev`, in order, so each one gets its own capture animation.
 * A shorter list means a new hunt started: nothing new to animate.
 */
export function newCaptures(prev: readonly EntityKind[], next: readonly EntityKind[]): EntityKind[] {
  if (next.length < prev.length) return [];
  const continues = prev.every((kind, i) => next[i] === kind);
  return continues ? next.slice(prev.length) : [...next];
}

/**
 * What the phone treats as caught. A desktop from before the haunting upgrade sends only the
 * `banished` count, not the kinds: pad with Wraiths up to that count (at most a shelf's worth), so
 * a new phone on an old desktop still fills a jar per banish.
 */
export function caughtKinds(captured: readonly EntityKind[], banished: unknown): EntityKind[] {
  const count = typeof banished === 'number' && Number.isFinite(banished) ? Math.min(MAX_JARS, Math.floor(banished)) : 0;
  const out = [...captured];
  while (out.length < count) out.push('wraith');
  return out;
}

/** One slot per jar: the captured kinds first, then empty jars (null) up to `total`. */
export function jarSlots(captured: readonly EntityKind[], total: number): (EntityKind | null)[] {
  const wanted = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : MAX_JARS;
  const count = Math.min(MAX_JARS, Math.max(wanted, captured.length));
  return Array.from({ length: count }, (_, i) => captured[i] ?? null);
}
