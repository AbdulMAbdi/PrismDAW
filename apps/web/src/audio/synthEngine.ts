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
   * Dispatches melodic bass notes by catalog `instrumentId` against `BaseAudioContext`,
   * with a click-free sine fallback for unknown custom IDs.
   */
  triggerBass(
    instrumentId: InstrumentId,
    time: number,
    freqHz: number,
    durationSec = 0.4,
    velocity = 0.85,
    reverbSend = 0,
  ): void {
    const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
    const safeFreq = Number.isFinite(freqHz) ? Math.max(20, freqHz) : 65.41;
    const safeDuration = Number.isFinite(durationSec) ? Math.max(0.04, durationSec) : 0.4;
    const safeVelocity = Number.isFinite(velocity) ? Math.max(0, Math.min(1, velocity)) : 0.85;
    const safeReverb = Number.isFinite(reverbSend) ? Math.max(0, Math.min(1, reverbSend)) : 0;

    if (safeVelocity <= 0) return;

    switch (instrumentId) {
      case "sub-bass":
        this.triggerSubBass(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "acid-bass":
        this.triggerAcidBass(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "reese-bass":
        this.triggerReeseBass(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "pluck-bass":
        this.triggerPluckBass(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "fm-bass":
        this.triggerFmBass(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "analog-bass":
        this.triggerAnalogBass(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "dub-bass":
        this.triggerDubBass(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      default:
        this.triggerBassSineFallback(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
    }
  }

  private triggerDubBass(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(28, Math.min(freqHz, 800));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.06, durationSec);
    const attackSec = 0.012;
    const releaseSec = 0.12;

    const sustainEnd = time + Math.max(attackSec + 0.02, safeDuration);
    const stopTime = sustainEnd + releaseSec;
    const filterDecayEnd = time + Math.max(attackSec + 0.03, safeDuration * 0.8);

    // 1. Warm triangle main body
    const bodyOsc = this.ctx.createOscillator();
    bodyOsc.type = "triangle";
    bodyOsc.frequency.setValueAtTime(safeFreq, time);

    const bodyGain = this.ctx.createGain();
    bodyGain.gain.setValueAtTime(0.6, time);

    // 2. Deep sub-octave sine (-1 octave) for heavy dub low end
    const subOsc = this.ctx.createOscillator();
    subOsc.type = "sine";
    subOsc.frequency.setValueAtTime(Math.max(20, safeFreq * 0.5), time);

    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(0.55 * safeVel, time);

    // 3. Gentle lowpass filter for round, non-harsh dub warmth
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";

    const peakCutoff = Math.min(2400, Math.max(220, safeFreq * (2.2 + safeVel * 2.4)));
    const restCutoff = Math.min(peakCutoff * 0.65, Math.max(95, safeFreq * 1.15));

    filter.Q.setValueAtTime(1.2 + safeVel * 1.2, time);
    filter.frequency.setValueAtTime(peakCutoff, time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(45, restCutoff), filterDecayEnd);

    // 4. Click-free amplitude envelope with smooth release
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.82);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    bodyOsc.connect(bodyGain);
    subOsc.connect(subGain);

    bodyGain.connect(filter);
    subGain.connect(filter);

    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    bodyOsc.start(time);
    subOsc.start(time);
    bodyOsc.stop(stopTime + 0.01);
    subOsc.stop(stopTime + 0.01);
  }

  private triggerAnalogBass(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(28, Math.min(freqHz, 900));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.05, durationSec);
    const attackSec = 0.006;
    const releaseSec = 0.08;

    const sustainEnd = time + Math.max(attackSec + 0.015, safeDuration);
    const stopTime = sustainEnd + releaseSec;
    const filterDecayEnd = time + Math.max(attackSec + 0.02, Math.min(safeDuration, 0.25));

    // 1. Primary sawtooth oscillator with subtle analog pitch drift
    const sawOsc = this.ctx.createOscillator();
    sawOsc.type = "sawtooth";
    sawOsc.frequency.setValueAtTime(safeFreq, time);
    sawOsc.detune.setValueAtTime(4, time);

    const sawGain = this.ctx.createGain();
    sawGain.gain.setValueAtTime(0.65, time);

    // 2. Sub-octave triangle oscillator (-1 octave) for warm low-end foundation
    const subOsc = this.ctx.createOscillator();
    subOsc.type = "triangle";
    subOsc.frequency.setValueAtTime(Math.max(20, safeFreq * 0.5), time);

    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(0.45 * safeVel, time);

    // 3. Warm lowpass filter with classic analog envelope sweep
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";

    const peakCutoff = Math.min(5500, Math.max(320, safeFreq * (3.2 + safeVel * 4.2)));
    const sustainCutoff = Math.min(peakCutoff * 0.7, Math.max(110, safeFreq * 1.5));
    const resonanceQ = 2.5 + safeVel * 3.0;

    filter.Q.setValueAtTime(resonanceQ, time);
    filter.frequency.setValueAtTime(Math.max(70, sustainCutoff), time);
    filter.frequency.linearRampToValueAtTime(peakCutoff, time + attackSec);
    filter.frequency.exponentialRampToValueAtTime(Math.max(45, sustainCutoff), filterDecayEnd);

    // 4. Click-free amplitude envelope
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.78);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    sawOsc.connect(sawGain);
    subOsc.connect(subGain);

    sawGain.connect(filter);
    subGain.connect(filter);

    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    sawOsc.start(time);
    subOsc.start(time);
    sawOsc.stop(stopTime + 0.01);
    subOsc.stop(stopTime + 0.01);
  }

  private triggerFmBass(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(24, Math.min(freqHz, 1000));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.05, durationSec);
    const attackSec = 0.004;
    const modDecaySec = Math.min(safeDuration, 0.14);
    const releaseSec = 0.06;

    const sustainEnd = time + Math.max(attackSec + 0.015, safeDuration);
    const modDecayEnd = time + Math.max(attackSec + 0.015, modDecaySec);
    const stopTime = sustainEnd + releaseSec;

    // 2:1 harmonic ratio gives classic punchy FM bass presence
    const modRatio = 2;
    const modFreq = safeFreq * modRatio;

    // 1. Modulator oscillator driving carrier frequency deviation (in Hz)
    const modulator = this.ctx.createOscillator();
    modulator.type = "sine";
    modulator.frequency.setValueAtTime(modFreq, time);

    const modIndexGain = this.ctx.createGain();
    // Peak deviation scales with frequency and velocity for crisp transient bite
    const peakDeviationHz = safeFreq * (1.4 + safeVel * 2.6);
    const restDeviationHz = Math.max(0.5, safeFreq * 0.12 * safeVel);

    modIndexGain.gain.setValueAtTime(0.0001, time);
    modIndexGain.gain.linearRampToValueAtTime(peakDeviationHz, time + attackSec);
    modIndexGain.gain.exponentialRampToValueAtTime(restDeviationHz, modDecayEnd);
    modIndexGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    // 2. Carrier oscillator
    const carrier = this.ctx.createOscillator();
    carrier.type = "sine";
    carrier.frequency.setValueAtTime(safeFreq, time);

    modulator.connect(modIndexGain);
    modIndexGain.connect(carrier.frequency);

    // 3. Gentle lowpass filter to keep upper sidebands clean
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.min(6000, Math.max(500, safeFreq * 10)), time);
    filter.Q.setValueAtTime(1.1, time);

    // 4. Click-free amplitude envelope
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.8);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    carrier.connect(filter);
    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    modulator.start(time);
    carrier.start(time);
    modulator.stop(stopTime + 0.01);
    carrier.stop(stopTime + 0.01);
  }

  private triggerPluckBass(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(24, Math.min(freqHz, 1000));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.04, durationSec);
    const attackSec = 0.003;
    const pluckDecaySec = Math.min(safeDuration, 0.16);
    const releaseSec = 0.045;

    const decayEnd = time + Math.max(attackSec + 0.015, pluckDecaySec);
    const stopTime = decayEnd + releaseSec;

    // 1. Main body oscillator (triangle has a warm, woody fundamental + odd harmonics)
    const bodyOsc = this.ctx.createOscillator();
    bodyOsc.type = "triangle";
    bodyOsc.frequency.setValueAtTime(safeFreq, time);

    // 2. Subtle harmonic overtone layer for crisp pluck definition
    const overtoneOsc = this.ctx.createOscillator();
    overtoneOsc.type = "sawtooth";
    overtoneOsc.frequency.setValueAtTime(safeFreq * 2, time);

    const overtoneGain = this.ctx.createGain();
    const overtonePeak = 0.25 * safeVel;
    overtoneGain.gain.setValueAtTime(0.0001, time);
    overtoneGain.gain.linearRampToValueAtTime(overtonePeak, time + attackSec);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, decayEnd);

    // 3. Snappy lowpass filter envelope
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    const peakCutoff = Math.min(7000, Math.max(350, safeFreq * (4.5 + safeVel * 5.0)));
    const restCutoff = Math.min(peakCutoff * 0.5, Math.max(120, safeFreq * 1.5));

    filter.Q.setValueAtTime(2.2 + safeVel * 2.5, time);
    filter.frequency.setValueAtTime(Math.max(80, restCutoff), time);
    filter.frequency.linearRampToValueAtTime(peakCutoff, time + attackSec);
    filter.frequency.exponentialRampToValueAtTime(Math.max(45, restCutoff), decayEnd);

    // 4. Tight amplitude envelope with click-free attack and release
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.8);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    bodyOsc.connect(filter);
    overtoneOsc.connect(overtoneGain);
    overtoneGain.connect(filter);

    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    bodyOsc.start(time);
    overtoneOsc.start(time);
    bodyOsc.stop(stopTime + 0.01);
    overtoneOsc.stop(stopTime + 0.01);
  }

  private triggerReeseBass(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(24, Math.min(freqHz, 800));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.06, durationSec);
    const attackSec = 0.008;
    const releaseSec = 0.12;

    const sustainEnd = time + Math.max(attackSec + 0.02, safeDuration);
    const stopTime = sustainEnd + releaseSec;

    // Detune spread in cents creates natural phase beating/movement
    const detuneSpreadCents = 8 + safeVel * 5; // ~8.5 to 13 cents each side

    const oscA = this.ctx.createOscillator();
    oscA.type = "sawtooth";
    oscA.frequency.setValueAtTime(safeFreq, time);
    oscA.detune.setValueAtTime(-detuneSpreadCents, time);

    const oscB = this.ctx.createOscillator();
    oscB.type = "sawtooth";
    oscB.frequency.setValueAtTime(safeFreq, time);
    oscB.detune.setValueAtTime(detuneSpreadCents, time);

    // Balance two oscillators so summed gain stays controlled
    const oscMixGain = this.ctx.createGain();
    oscMixGain.gain.setValueAtTime(0.55, time);

    // Warm lowpass filter to shape detuned harmonics without harshness
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    const peakCutoff = Math.min(4200, Math.max(280, safeFreq * (2.6 + safeVel * 3.2)));
    const restCutoff = Math.min(peakCutoff * 0.7, Math.max(120, safeFreq * 1.35));
    const filterEnd = time + Math.max(attackSec + 0.03, safeDuration * 0.85);

    filter.Q.setValueAtTime(1.8 + safeVel * 1.4, time);
    filter.frequency.setValueAtTime(peakCutoff, time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(50, restCutoff), filterEnd);

    // Click-free amplitude envelope
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.78);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    oscA.connect(oscMixGain);
    oscB.connect(oscMixGain);
    oscMixGain.connect(filter);
    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    oscA.start(time);
    oscB.start(time);
    oscA.stop(stopTime + 0.01);
    oscB.stop(stopTime + 0.01);
  }

  private triggerAcidBass(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(24, Math.min(freqHz, 1000));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.05, durationSec);
    const attackSec = 0.005;
    const releaseSec = 0.06;

    const sustainEnd = time + Math.max(attackSec + 0.01, safeDuration);
    const stopTime = sustainEnd + releaseSec;

    // 1. Harmonically rich sawtooth source for filter sweep squelch
    const osc = this.ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(safeFreq, time);

    // 2. Resonant lowpass filter with fast cutoff decay ("accent" scales with velocity)
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";

    const maxCutoff = Math.min(8000, Math.max(400, safeFreq * (3.5 + safeVel * 5.5)));
    const restCutoff = Math.min(maxCutoff * 0.65, Math.max(110, safeFreq * 1.4));
    const filterDecayEnd = time + Math.min(safeDuration + 0.04, 0.22);
    const resonanceQ = 5.5 + safeVel * 7.5;

    filter.Q.setValueAtTime(resonanceQ, time);
    filter.frequency.setValueAtTime(Math.max(60, restCutoff), time);
    filter.frequency.linearRampToValueAtTime(maxCutoff, time + attackSec);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(40, restCutoff),
      Math.max(time + attackSec + 0.02, filterDecayEnd),
    );

    // 3. Click-free amplitude envelope
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.72);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    osc.connect(filter);
    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    osc.start(time);
    osc.stop(stopTime + 0.01);
  }

  private createSoftSaturationCurve(
    drive = 2.0,
    samples = 256,
  ): Float32Array<ArrayBuffer> {
    const buffer = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
    const curve = new Float32Array(buffer);
    const norm = Math.tanh(drive);

    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(drive * x) / norm;
    }
    return curve;
  }

  private triggerSubBass(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(24, Math.min(freqHz, 500));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.05, durationSec);
    const attackSec = 0.006;
    const releaseSec = 0.06;

    const sustainEnd = time + Math.max(attackSec + 0.01, safeDuration);
    const stopTime = sustainEnd + releaseSec;

    // 1. Sub fundamental + subtle 2nd harmonic (octave above)
    const subOsc = this.ctx.createOscillator();
    subOsc.type = "sine";
    subOsc.frequency.setValueAtTime(safeFreq, time);

    const harmonicOsc = this.ctx.createOscillator();
    harmonicOsc.type = "sine";
    harmonicOsc.frequency.setValueAtTime(safeFreq * 2, time);

    const harmonicGain = this.ctx.createGain();
    const harmonicPeak = 0.14 * safeVel;
    harmonicGain.gain.setValueAtTime(0.0001, time);
    harmonicGain.gain.linearRampToValueAtTime(harmonicPeak, time + attackSec);
    harmonicGain.gain.setValueAtTime(harmonicPeak, sustainEnd);
    harmonicGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    // 2. Gentle lowpass filter to keep sub weight smooth
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    const cutoffHz = Math.min(550, Math.max(160, safeFreq * 3.5 + safeVel * 120));
    filter.frequency.setValueAtTime(cutoffHz, time);
    filter.Q.setValueAtTime(0.8, time);

    // 3. Soft tanh saturation for warm low-end presence
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this.createSoftSaturationCurve(1.4 + safeVel * 0.8);
    shaper.oversample = "2x";

    // 4. Click-free amplitude envelope
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.85);
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    subOsc.connect(filter);
    harmonicOsc.connect(harmonicGain);
    harmonicGain.connect(filter);

    filter.connect(shaper);
    shaper.connect(ampGain);

    this.routeWithReverbSend(ampGain, reverbSend);

    subOsc.start(time);
    harmonicOsc.start(time);
    subOsc.stop(stopTime + 0.01);
    harmonicOsc.stop(stopTime + 0.01);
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