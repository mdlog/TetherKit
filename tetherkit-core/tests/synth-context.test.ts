/**
 * TactileSynth.context (phantom-haunting Task 9, written outside Kiro): an app can build its own
 * sounds on the AudioContext the user gesture unlocked, instead of opening a second one.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TactileSynth } from '../src/feedback/synth';

const node = () => ({ connect: (next: unknown) => next, start: () => undefined, gain: { value: 0 }, buffer: null as unknown });

class StubAudioContext {
  state: AudioContextState = 'running';
  sampleRate = 8000;
  currentTime = 0;
  destination = {};
  createGain = node;
  createBufferSource = node;
  createBuffer = (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) });
  resume = () => Promise.resolve();
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TactileSynth.context', () => {
  it('is null before unlock()', () => {
    vi.stubGlobal('window', { AudioContext: StubAudioContext });
    expect(new TactileSynth().context).toBeNull();
  });

  it('is the unlocked AudioContext after unlock()', () => {
    vi.stubGlobal('window', { AudioContext: StubAudioContext });
    const synth = new TactileSynth();
    synth.unlock();
    expect(synth.context).toBeInstanceOf(StubAudioContext);
  });

  it('is null again once the context is closed', () => {
    vi.stubGlobal('window', { AudioContext: StubAudioContext });
    const synth = new TactileSynth();
    synth.unlock();
    (synth.context as unknown as StubAudioContext).state = 'closed';
    expect(synth.context).toBeNull();
  });
});
