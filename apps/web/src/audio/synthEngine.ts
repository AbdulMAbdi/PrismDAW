import type { InstrumentId } from "@prismdaw/shared";

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function createReverbImpulseResponse(
  ctx: BaseAudioContext,
  durationSec = 1.8,
  decay = 2.5,
): AudioBuffer {
  const safeDuration = Math.max(0.05, durationSec);
  const safeDecay = Math.max(0.1, decay);
  const length = Math.max(1, Math.floor(ctx.sampleRate * safeDuration));
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const channelData = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, safeDecay);
      channelData[i] = (Math.random() * 2 - 1) * env;
    }
  }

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
      convolver.buffer = createReverbImpulseResponse(ctx, 1.8, 2.5);
      returnGain.gain.value = 0.4;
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
    sourceNode.connect(this.masterGain);

    if (!this.reverbConvolver || !Number.isFinite(reverbSend) || reverbSend <= 0) {
      return;
    }

    const clampedSend = Math.max(0, Math.min(1, reverbSend));
    const sendGain = this.ctx.createGain();
    sendGain.gain.value = clampedSend;
    sourceNode.connect(sendGain);
    sendGain.connect(this.reverbConvolver);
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
  triggerKick(time: number, velocity = 1, reverbSend = 0): void {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(150, time);
    osc.frequency.exponentialRampToValueAtTime(40, time + 0.12);

    gain.gain.setValueAtTime(velocity, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.3);

    osc.connect(gain);
    this.routeWithReverbSend(gain, reverbSend);

    osc.start(time);
    osc.stop(time + 0.31);
  }

  // Snare: Bandpass-filtered noise burst + short 180Hz body tone
  triggerSnare(time: number, velocity = 1, reverbSend = 0): void {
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
    this.routeWithReverbSend(gain, reverbSend);

    noise.start(time);
    noise.stop(time + 0.2);
  }

  // Hi-Hat: Highpass-filtered noise with very tight decay
  triggerHiHat(time: number, velocity = 1, reverbSend = 0): void {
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
    this.routeWithReverbSend(gain, reverbSend);

    noise.start(time);
    noise.stop(time + 0.06);
  }

  // Mono Synth: Sawtooth through a lowpass filter envelope
  triggerSynthNote(
    time: number,
    freqHz = 220,
    velocity = 0.8,
    reverbSend = 0,
    durationSec = 0.25,
  ): void {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    const safeDuration = Math.max(0.08, durationSec);
    const stopTime = time + safeDuration;

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(freqHz, time);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1800, time);
    filter.frequency.exponentialRampToValueAtTime(300, time + Math.min(0.2, safeDuration));

    gain.gain.setValueAtTime(velocity * 0.5, time);
    gain.gain.exponentialRampToValueAtTime(0.001, stopTime);

    osc.connect(filter);
    filter.connect(gain);
    this.routeWithReverbSend(gain, reverbSend);

    osc.start(time);
    osc.stop(stopTime + 0.01);
  }

  triggerPiano(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity = 0.8,
    reverbSend = 0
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
    this.routeWithReverbSend(ampGain, reverbSend);

    carrier.start(time);
    modulator.start(time);
    carrier.stop(stopTime + 0.01);
    modulator.stop(stopTime + 0.01);
  }
  triggerGuitar(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity = 0.85,
    reverbSend = 0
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
    this.routeWithReverbSend(ampGain, reverbSend);

    source.start(time);
    source.stop(stopTime + 0.01);
  }

  /**
   * Dispatches melodic bass notes by catalog `instrumentId` against `BaseAudioContext`.
   * Uses a temporary click-free sine fallback until each individual bass DSP recipe is built.
   */
  triggerBass(
    instrumentId: InstrumentId,
    time: number,
    freqHz: number,
    durationSec = 0.4,
    velocity = 0.85,
    reverbSend = 0,
  ): void {
    switch (instrumentId) {
      case "sub-bass":
        // TODO(dsp): pure sine sub + subtle 2nd harmonic warmth / soft saturation + tight click-free sub envelope
        this.triggerBassSineFallback(time, freqHz, durationSec, velocity, reverbSend);
        break;
      case "acid-bass":
        // TODO(dsp): TB-303 style saw/square oscillator + resonant lowpass filter envelope with accent/decay
        this.triggerBassSineFallback(time, freqHz, durationSec, velocity, reverbSend);
        break;
      case "reese-bass":
        // TODO(dsp): dual detuned sawtooth oscillators + warm lowpass filter + subtle chorus/phase movement
        this.triggerBassSineFallback(time, freqHz, durationSec, velocity, reverbSend);
        break;
      case "pluck-bass":
        // TODO(dsp): snappy lowpass filter decay pluck with woody attack transient
        this.triggerBassSineFallback(time, freqHz, durationSec, velocity, reverbSend);
        break;
      case "fm-bass":
        // TODO(dsp): 2-op FM bass (modulator ratio 1:1 or 2:1) with fast mod-index decay for metallic punch
        this.triggerBassSineFallback(time, freqHz, durationSec, velocity, reverbSend);
        break;
      case "analog-bass":
        // TODO(dsp): classic Moog-style dual-oscillator saw+sub with warm lowpass filter envelope
        this.triggerBassSineFallback(time, freqHz, durationSec, velocity, reverbSend);
        break;
      case "dub-bass":
        // TODO(dsp): deep filtered triangle/sine with soft sub-octave weight and warm lowpass
        this.triggerBassSineFallback(time, freqHz, durationSec, velocity, reverbSend);
        break;
      default:
        this.triggerBassSineFallback(time, freqHz, durationSec, velocity, reverbSend);
        break;
    }
  }

  private triggerBassSineFallback(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeDuration = Math.max(0.05, durationSec);
    const releaseSec = 0.08;
    const stopTime = time + safeDuration + releaseSec;
    const peakGain = Math.max(0.001, velocity * 0.75);

    const osc = this.ctx.createOscillator();
    const ampGain = this.ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(Math.max(24, freqHz), time);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + 0.008);
    ampGain.gain.setValueAtTime(peakGain, time + safeDuration);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    osc.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    osc.start(time);
    osc.stop(stopTime + 0.01);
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