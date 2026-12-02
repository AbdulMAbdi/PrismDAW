import type { SynthParams } from "@prismdaw/shared";

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function createReverbImpulseResponse(
  ctx: BaseAudioContext,
  durationSec = 1.8,
  decay = 2.5,
): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  // TODO(audio): populate stereo decaying white-noise impulse response for ConvolverNode using decay exponent
  void decay;
  return impulse;
}

export class SynthEngine {
  private ctx: BaseAudioContext;
  public masterGain: GainNode;
  public readonly analyser: AnalyserNode | null;
  public readonly reverbConvolver: ConvolverNode | null;
  public readonly reverbReturnGain: GainNode | null;
  private compressor: DynamicsCompressorNode;
  private noiseBuffer: AudioBuffer;
  private guitarBufferCache = new Map<number, AudioBuffer>();

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.8;
    this.compressor = ctx.createDynamicsCompressor();
    this.masterGain.connect(this.compressor);

    if (typeof ctx.createConvolver === "function") {
      const convolver = ctx.createConvolver();
      const returnGain = ctx.createGain();
      returnGain.gain.value = 0.35;
      // TODO(audio): assign createReverbImpulseResponse(ctx) buffer to convolver and tune wet return gain
      convolver.connect(returnGain);
      returnGain.connect(this.masterGain);
      this.reverbConvolver = convolver;
      this.reverbReturnGain = returnGain;
    } else {
      this.reverbConvolver = null;
      this.reverbReturnGain = null;
    }

    if (typeof ctx.createAnalyser === "function") {
      const analyser = ctx.createAnalyser();
      // 1024 FFT (~43 Hz/bin at 44.1 kHz) cleanly separates sub-bass, mid, and treble
      analyser.fftSize = 1024;
      // Preserve headroom on stacked drum/chord hits while keeping noise floor clean
      analyser.minDecibels = -85;
      analyser.maxDecibels = -15;
      // Lower symmetric smoothing so AudioAnalyser's asymmetric attack/release controls feel
      analyser.smoothingTimeConstant = 0.55;

      this.compressor.connect(analyser);
      analyser.connect(this.ctx.destination);
      this.analyser = analyser;
    } else {
      this.compressor.connect(this.ctx.destination);
      this.analyser = null;
    }

    this.noiseBuffer = this.createNoiseBuffer();
  }

  protected routeWithReverbSend(sourceNode: AudioNode, reverbSend = 0): void {
    // TODO(audio): create per-trigger wet send GainNode routed into this.reverbConvolver when reverbSend > 0
    void sourceNode;
    void reverbSend;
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

  triggerPiano(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity = 0.8
  ): void {
    const safeDuration = Math.max(0.05, durationSec);
    const releaseSec = 0.08;
    const stopTime = time + safeDuration + releaseSec;

    // 1. Carrier oscillator (fundamental pitch)
    const carrier = this.ctx.createOscillator();
    carrier.type = "sine";
    carrier.frequency.setValueAtTime(freqHz, time);

    // 2. Modulator oscillator (2x harmonic for electric-piano "tine" attack)
    const modulator = this.ctx.createOscillator();
    modulator.type = "sine";
    modulator.frequency.setValueAtTime(freqHz * 2, time);

    // 3. Modulation index envelope (bright attack -> warm sine body)
    const modGain = this.ctx.createGain();
    const peakModDepth = freqHz * 1.8 * velocity;
    modGain.gain.setValueAtTime(peakModDepth, time);
    modGain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

    // 4. Main amplitude envelope
    const ampGain = this.ctx.createGain();
    const peakLevel = Math.max(0.001, velocity * 0.45);
    ampGain.gain.setValueAtTime(0.001, time);
    ampGain.gain.linearRampToValueAtTime(peakLevel, time + 0.01); // 10ms soft attack
    ampGain.gain.exponentialRampToValueAtTime(
      Math.max(0.001, peakLevel * 0.65),
      time + safeDuration
    );
    ampGain.gain.exponentialRampToValueAtTime(0.001, stopTime);

    // Wire FM graph: modulator -> modGain -> carrier.frequency
    modulator.connect(modGain);
    modGain.connect(carrier.frequency);

    // Wire audio output: carrier -> ampGain -> masterGain
    carrier.connect(ampGain);
    ampGain.connect(this.masterGain);

    carrier.start(time);
    modulator.start(time);
    carrier.stop(stopTime + 0.01);
    modulator.stop(stopTime + 0.01);
  }
  triggerGuitar(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity = 0.85
  ): void {
    const safeDuration = Math.max(0.08, durationSec);
    const releaseSec = 0.07;
    const stopTime = time + safeDuration + releaseSec;

    const buffer = this.getOrCreateGuitarBuffer(freqHz);

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;

    // Gentle body warmth filter
    const bodyFilter = this.ctx.createBiquadFilter();
    bodyFilter.type = "lowpass";
    bodyFilter.frequency.setValueAtTime(3200, time);

    const ampGain = this.ctx.createGain();
    const peakLevel = Math.max(0.001, velocity * 0.7);
    ampGain.gain.setValueAtTime(peakLevel, time);
    ampGain.gain.setValueAtTime(peakLevel, time + safeDuration);
    ampGain.gain.exponentialRampToValueAtTime(0.001, stopTime);

    source.connect(bodyFilter);
    bodyFilter.connect(ampGain);
    ampGain.connect(this.masterGain);

    source.start(time);
    source.stop(stopTime + 0.01);
  }

  private getOrCreateGuitarBuffer(freqHz: number): AudioBuffer {
    // Round to 0.1 Hz so identical pitches hit the cache reliably
    const cacheKey = Math.round(freqHz * 10);
    const cached = this.guitarBufferCache.get(cacheKey);
    if (cached) return cached;

    const sampleRate = this.ctx.sampleRate;
    const bufferLength = sampleRate * 2; // 2 seconds max ring time
    const audioBuffer = this.ctx.createBuffer(1, bufferLength, sampleRate);
    const output = audioBuffer.getChannelData(0);

    // Delay line length determines fundamental pitch (N = sampleRate / f0)
    const period = Math.max(2, Math.round(sampleRate / freqHz));
    const delayLine = new Float32Array(period);

    // Seed delay line with a burst of white noise (the "pluck")
    for (let i = 0; i < period; i++) {
      delayLine[i] = Math.random() * 2 - 1;
    }

    // Two-point averaging lowpass filter + damping factor simulates string energy loss
    const damping = 0.996;
    let pointer = 0;

    for (let i = 0; i < bufferLength; i++) {
      const currentSample = delayLine[pointer] ?? 0;
      const nextPointer = (pointer + 1) % period;
      const nextSample = delayLine[nextPointer] ?? 0;

      const filtered = 0.5 * (currentSample + nextSample) * damping;
      output[i] = currentSample;
      delayLine[pointer] = filtered;
      pointer = nextPointer;
    }

    this.guitarBufferCache.set(cacheKey, audioBuffer);
    return audioBuffer;
  }
}