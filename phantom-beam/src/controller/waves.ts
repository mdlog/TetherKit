/**
 * When the phone shows a wave card (haunting G3, written outside Kiro). Pure, so the rule is
 * tested without React.
 */
import { WAVE_TITLES, type Phase } from '../shared/phantom-protocol';

/** `last` is the wave the phone saw before this sync. Returns the new `last`, and the wave to announce (or null). */
export function waveCardFor(last: number, phase: Phase, wave: number): { last: number; show: number | null } {
  // Between hunts the count starts over, so the next hunt's wave 1 is announced even when its
  // first sync already says wave 1.
  if (phase !== 'playing') return { last: 0, show: null };
  return { last: wave, show: wave > last && WAVE_TITLES[wave] ? wave : null };
}
