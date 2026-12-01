import type { PairingRefusal, PairingState, SignalErrorCode } from 'tetherkit-core/signal';

/**
 * What the relay knows about a join attempt, before any side effect.
 * - `code`: the room code is unknown, a retired code of a room, or a room's current code.
 * - `pairing`: the room's state (null for an unknown code).
 * - `resume` / `token`: whether each credential was sent and whether it matches.
 */
export interface JoinFacts {
  code: 'unknown' | 'retired' | 'current';
  pairing: PairingState | null;
  resume: 'absent' | 'matches' | 'wrong';
  token: 'absent' | 'matches' | 'wrong';
}

export type JoinDecision =
  /** The claiming phone is back (resume secret matches). */
  | { kind: 'admit' }
  /** First join of an open pairing window: this phone claims the room. */
  | { kind: 'claim' }
  | { kind: 'refuse'; code: SignalErrorCode; notifyHost: PairingRefusal | null };

/**
 * The join decision table of `.kiro/specs/pairing-security/design.md`. Pure, so the
 * relay's behaviour can be read and tested row by row.
 */
export function decideJoin(facts: JoinFacts): JoinDecision {
  if (facts.code === 'unknown') return { kind: 'refuse', code: 'ROOM_NOT_FOUND', notifyHost: null };
  // A retired code looks exactly like an unknown one to the device; only the host learns of it.
  if (facts.code === 'retired') return { kind: 'refuse', code: 'ROOM_NOT_FOUND', notifyHost: 'retired_code' };
  if (facts.pairing === 'claimed') {
    return facts.resume === 'matches'
      ? { kind: 'admit' }
      : { kind: 'refuse', code: 'ROOM_CLAIMED', notifyHost: 'claimed' };
  }
  // Open: a resume secret can't be valid here (it was revoked on reopen, or never issued).
  if (facts.token === 'wrong') return { kind: 'refuse', code: 'BAD_TOKEN', notifyHost: 'bad_token' };
  return { kind: 'claim' };
}
