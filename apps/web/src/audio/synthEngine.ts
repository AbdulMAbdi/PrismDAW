import type { SynthParams } from "@prismdaw/shared";

export function midiToFrequency(midi: number): number {
  // TODO(audio): convert MIDI note number to Hz via 440 * Math.pow(2, (midi - 69) / 12)
  void midi;
  return 440;
}

export class SynthEngine {
  private ctx: BaseAudioContext;
  public masterGain: GainNode;
  private compressor: DynamicsCompressorNode;
  private noiseBuffer: AudioBuffer;
  private guitarBufferCache = new Map<number, AudioBuffer>();

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.8;
    this.compressor = ctx.createDynamicsCompressor();
    this.masterGain.connect(this.compressor);
    this.compressor.connect(this.ctx.destination);
    this.noiseBuffer = this.createNoiseBuffer();
  }

  private createNoiseBuffer(): AudioBuffer {
    const length = this.ctx.sampleRate; // 1 second of white noise
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  // Kick: Sine wave with a fast pitch drop (150Hz -> 40Hz)
  triggerKick(time: number, velocity = 1): void {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(150, time);
    osc.frequency.exponentialRampToValueAtTime(40, time + 0.12);

    gain.gain.setValueAtTime(velocity, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.3);

    osc.connect(gain);
    gain.connect(this.masterGain);

    osc.start(time);
    osc.stop(time + 0.31);
  }

  // Snare: Bandpass-filtered noise burst + short 180Hz body tone
  triggerSnare(time: number, velocity = 1): void {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.setValueAtTime(1000, time);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(velocity * 0.7, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    noise.start(time);
    noise.stop(time + 0.2);
  }

  // Hi-Hat: Highpass-filtered noise with very tight decay
  triggerHiHat(time: number, velocity = 1): void {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.setValueAtTime(7000, time);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(velocity * 0.4, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    noise.start(time);
    noise.stop(time + 0.06);
  }

  // Mono Synth: Sawtooth through a lowpass filter envelope
  triggerSynthNote(time: number, freqHz = 220, velocity = 0.8): void {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(freqHz, time);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1800, time);
    filter.frequency.exponentialRampToValueAtTime(300, time + 0.2);

    gain.gain.setValueAtTime(velocity * 0.5, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.25);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc.start(time);
    osc.stop(time + 0.26);
  }

  triggerPiano(time: number, freqHz: number, durationSec: number, velocity = 0.8): void {
    // TODO(audio): implement 2-operator FM electric piano graph (carrier + decaying modulator tine)
    void time;
    void freqHz;
    void durationSec;
    void velocity;
  }

  triggerGuitar(time: number, freqHz: number, durationSec: number, velocity = 0.85): void {
    // TODO(audio): implement Karplus-Strong plucked-string AudioBuffer synthesis with frequency buffer caching
    void this.guitarBufferCache;
    void time;
    void freqHz;
    void durationSec;
    void velocity;
  }
}