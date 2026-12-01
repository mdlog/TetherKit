/**
 * App-level contract between the phantom-beam host and the phone EMF reader,
 * layered on TetherProtocol. Spec: .kiro/specs/phantom-beam/design.md
 */
import { clamp01 } from 'tetherkit-core';

export type Phase = 'lobby' | 'playing' | 'won' | 'lost';
/** Every entity kind the phone may be told about (the final entity is the Matron). */
export type EntityKind = 'wraith' | 'mimic' | 'matron';
const ENTITY_KINDS: readonly string[] = ['wraith', 'mimic', 'matron'];
export type LostReason = 'sanity' | 'time' | null;

export const PhantomAction = {
  start: 'game_start',
  restart: 'game_restart',
} as const;

export interface PhantomSync extends Record<string, unknown> {
  phase: Phase;
  lostReason: LostReason;
  timeLeft: number;
  sanity: number;
  score: number;
  banished: number;
  total: number;
  /** 0-1 UV Surge progress on the locked ghost. */
  progress: number;
  /** Beam is locked on a revealed ghost (10° acquire cone, 14° hold hysteresis). */
  locked: boolean;
  touching: boolean;
  /** Metres walked into the corridor. */
  depth: number;
  /** The player is currently advancing. */
  walking: boolean;
  /** Increments on every jump scare; the phone shows its own scare when it changes. */
  scare: number;
  /** Which entity caused the latest scare. */
  scareKind: 'wraith' | 'mimic';
  /** Jump scares enabled (desktop toggle). */
  scares: boolean;
  /** Kinds caught this hunt, in banish order (haunting G1). */
  captured: EntityKind[];
  /** The current wave, 1–3 (0 in the lobby); haunting G3. */
  wave: number;
  /** The locked entity's voice, played by the phone's own speaker (haunting G4); null when nothing is locked. */
  handVoice: HandVoiceSync | null;
}

/** What the phone needs to voice the entity in its beam. */
export interface HandVoiceSync {
  kind: EntityKind;
  /** Loudness 0–1, in steps of 0.05 (the desktop voice's proximity ** 1.6). */
  level: number;
  /** UV Surge progress 0–1, in steps of 0.05: the voice rises as it is banished. */
  banish: number;
}

/** Reads a synced hand voice; never throws. A known kind with numeric level and banish, clamped to [0, 1], or null. */
export function parseHandVoice(value: unknown): HandVoiceSync | null {
  if (typeof value !== 'object' || value === null) return null;
  const { kind, level, banish } = value as Record<string, unknown>;
  if (typeof kind !== 'string' || !ENTITY_KINDS.includes(kind)) return null;
  if (typeof level !== 'number' || typeof banish !== 'number') return null;
  return { kind: kind as EntityKind, level: clamp01(level), banish: clamp01(banish) };
}

export const initialPhantomSync: PhantomSync = {
  phase: 'lobby',
  lostReason: null,
  timeLeft: 90,
  sanity: 100,
  score: 0,
  banished: 0,
  total: 6,
  progress: 0,
  locked: false,
  touching: false,
  depth: 0,
  walking: false,
  scare: 0,
  scareKind: 'wraith',
  scares: true,
  captured: [],
  wave: 0,
  handVoice: null,
};

/** The card both screens show when a wave starts (haunting G3). */
export const WAVE_TITLES: Readonly<Record<number, string>> = {
  1: 'WAVE 1 · THE CORRIDOR STIRS',
  2: 'WAVE 2 · THEY MULTIPLY',
  3: 'FINAL WAVE · THE MATRON',
};

/**
 * Reads `captured` from a sync that may come from another deploy. Never throws: a non-array gives
 * [], an unknown kind name becomes 'wraith', anything that is not a string is dropped, and the list
 * is cut to `max`.
 */
export function capturedKinds(value: unknown, max = 12): EntityKind[] {
  if (!Array.isArray(value)) return [];
  const kinds: EntityKind[] = [];
  for (const item of value) {
    if (kinds.length >= max) break;
    if (typeof item !== 'string') continue;
    kinds.push(ENTITY_KINDS.includes(item) ? (item as EntityKind) : 'wraith');
  }
  return kinds;
}

export type ScareKind = 'wraith' | 'mimic';

/** EMF meter levels shared by the desktop HUD and the phone LEDs. */
export const EMF_THRESHOLDS = [0.15, 0.35, 0.55, 0.75, 0.9] as const;

export function emfLevel(emf: number): number {
  let level = 0;
  for (const threshold of EMF_THRESHOLDS) if (emf > threshold) level++;
  return level;
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
