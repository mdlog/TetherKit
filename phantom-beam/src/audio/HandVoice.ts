/**
 * The locked entity's voice on the phone's own speaker (haunting G4, written outside Kiro): while
 * the beam is locked, the whisper or growl comes from the player's hand, and the desktop ducks the
 * same voice to 30%. Built on the AudioContext the core synth already unlocked, so it follows the
 * phone's mute toggle and volume.
 *
 * Levels are the phone's own, not the desktop's: a phone speaker plays one voice beside the Geiger
 * clicks, so a locked voice never drops below half the volume, each shape gets back what its filter
 * removes, and the growl's low-pass opens high enough for a small speaker to carry its harmonics.
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
import { clamp, type TactileSynth } from 'tetherkit-core';
import type { EntityKind, HandVoiceSync } from '../shared/phantom-protocol';
import { voiceShape, whisperHz } from './timbre';

const TIME_CONSTANT = 0.15;
/** A locked voice is at least this share of the volume, however far the entity is. */
const FLOOR = 0.5;
/** Make-up gain after each shape's filter: a Q 7 band-pass keeps about 1% of the noise's power. */
const TRIM = { whisper: 3, growl: 0.3 } as const;
/** The growl's low-pass on the phone: above the 300 Hz a phone speaker starts at. */
const GROWL_CUTOFF_HZ = 700;

/** 0 when muted; otherwise volume × (0.5 + 0.5 × level), so a far lock is still heard. */
export function handVoiceGain(level: number, muted: boolean, volume: number): number {
  if (muted) return 0;
  return clamp(volume, 0, 1, 0) * (FLOOR + (1 - FLOOR) * clamp(level, 0, 1, 0)) + 0;
}

interface Nodes {
  kind: EntityKind;
  gain: GainNode;
  filter: BiquadFilterNode;
  sources: AudioScheduledSourceNode[];
  oscs: OscillatorNode[];
}

export class HandVoice {
  private nodes: Nodes | null = null;
  private noise: AudioBuffer | null = null;

  constructor(private readonly synth: TactileSynth) {}

  /** Call on every sync: null fades the voice out; a new kind swaps it. */
  update(v: HandVoiceSync | null): void {
    const ctx = this.synth.context;
    if (!ctx) return;
    const t = ctx.currentTime;
    if (this.nodes && (!v || this.nodes.kind !== v.kind)) this.release(ctx);
    if (!v) return;
    const nodes = this.nodes ?? (this.nodes = this.build(ctx, v.kind));
    nodes.gain.gain.setTargetAtTime(handVoiceGain(v.level, this.synth.muted, this.synth.volume), t, TIME_CONSTANT);
    if (voiceShape(v.kind) === 'growl') {
      nodes.filter.frequency.setTargetAtTime(GROWL_CUTOFF_HZ + v.banish * 1800, t, 0.08);
      nodes.oscs.forEach((osc, i) => osc.frequency.setTargetAtTime((i === 0 ? 55 : 82.4) * (1 + v.banish), t, 0.1));
    } else {
      nodes.filter.frequency.setTargetAtTime(whisperHz(v.kind, v.banish), t, 0.05);
    }
  }

  dispose(): void {
    const ctx = this.synth.context;
    if (ctx) this.release(ctx);
    else this.nodes = null;
  }

  /** Fades the current voice out and stops it. */
  private release(ctx: AudioContext): void {
    const nodes = this.nodes;
    this.nodes = null;
    if (!nodes) return;
    const t = ctx.currentTime;
    nodes.gain.gain.setTargetAtTime(0, t, 0.08);
    for (const source of nodes.sources) {
      try {
        source.stop(t + 0.5);
      } catch {
        /* already stopped */
      }
    }
  }

  private build(ctx: AudioContext, kind: EntityKind): Nodes {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    const trim = ctx.createGain();
    trim.gain.value = TRIM[voiceShape(kind)];
    filter.connect(trim).connect(gain).connect(ctx.destination);
    const sources: AudioScheduledSourceNode[] = [];
    const oscs: OscillatorNode[] = [];

    // Breath: looping noise, under every kind.
    const breath = ctx.createBufferSource();
    breath.buffer = this.noise ??= this.makeNoise(ctx);
    breath.loop = true;
    breath.connect(filter);
    breath.start(0, Math.random() * 1.5);
    sources.push(breath);

    if (voiceShape(kind) === 'growl') {
      filter.type = 'lowpass';
      filter.Q.value = 4;
      filter.frequency.value = GROWL_CUTOFF_HZ;
      for (const freq of [55, 82.4]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        osc.connect(filter);
        osc.start();
        sources.push(osc);
        oscs.push(osc);
      }
    } else {
      filter.type = 'bandpass';
      filter.Q.value = 7;
      filter.frequency.value = whisperHz(kind, 0);
    }
    return { kind, gain, filter, sources, oscs };
  }

  private makeNoise(ctx: AudioContext): AudioBuffer {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }
}
