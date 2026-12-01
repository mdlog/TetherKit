/**
 * Each entity's voice character, shared by the desktop soundscape (AmbientSynth) and the phone's
 * hand voice (HandVoice), so a locked entity keeps its voice when it moves into the hand
 * (haunting G4.2, written outside Kiro): a Wraith and the Matron whisper, a Mimic growls.
 */
import type { EntityKind } from '../shared/phantom-protocol';

export type VoiceShape = 'whisper' | 'growl';

export function voiceShape(kind: EntityKind): VoiceShape {
  return kind === 'mimic' ? 'growl' : 'whisper';
}

/** Centre of a whisper's band-pass: the Matron lower than a Wraith; both rise 2500 Hz as banished. */
export function whisperHz(kind: EntityKind, banish: number): number {
  return (kind === 'matron' ? 700 : 1500) + banish * 2500;
}
