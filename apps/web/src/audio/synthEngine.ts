import type { BoothClip, InstrumentId } from "@prismdaw/shared";
import { reverseAudioBuffer } from "./boothCapture";

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function createReverbImpulseResponse(
  ctx: BaseAudioContext,
  durationSec = 1.8,
  decay = 2.5,
  preDelaySec = 0.018,
): AudioBuffer {
  const safeDuration = Math.max(0.05, durationSec);
  const safeDecay = Math.max(0.1, decay);
  const length = Math.max(1, Math.floor(ctx.sampleRate * safeDuration));
  const preDelaySamples = Math.min(
    Math.floor(length * 0.25),
    Math.max(0, Math.floor(ctx.sampleRate * Math.max(0, preDelaySec))),
  );
  const tailLength = Math.max(1, length - preDelaySamples);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const channelData = impulse.getChannelData(ch);
    // Keep pre-delay silent so dry transients stay crisp before the reverb tail blooms
    for (let i = 0; i < preDelaySamples; i++) {
      channelData[i] = 0;
    }
    for (let i = 0; i < tailLength; i++) {
      const env = Math.pow(1 - i / tailLength, safeDecay);
      channelData[preDelaySamples + i] = (Math.random() * 2 - 1) * env;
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
  private organWave: PeriodicWave | null = null;
  private subSaturationCurve: Float32Array<ArrayBuffer> | null = null;
  private activeDestination: AudioNode | null = null;

  constructor(ctx: BaseAudioContext, outputDestination?: AudioNode) {
    this.ctx = ctx;
    const finalDestination = outputDestination ?? this.ctx.destination;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.8;
    this.compressor = ctx.createDynamicsCompressor();
    // Explicit musical glue-compressor settings so 3–5 note chords sum cleanly without pumping
    if (
      this.compressor.threshold &&
      this.compressor.knee &&
      this.compressor.ratio &&
      this.compressor.attack &&
      this.compressor.release
    ) {
      const t0 = typeof ctx.currentTime === "number" && Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
      this.compressor.threshold.setValueAtTime(-10, t0);
      this.compressor.knee.setValueAtTime(12, t0);
      this.compressor.ratio.setValueAtTime(3.5, t0);
      this.compressor.attack.setValueAtTime(0.01, t0);
      this.compressor.release.setValueAtTime(0.15, t0);
    }
    this.masterGain.connect(this.compressor);

    if (typeof ctx.createConvolver === "function") {
      const convolver = ctx.createConvolver();
      const returnGain = ctx.createGain();
      convolver.buffer = createReverbImpulseResponse(ctx, 1.8, 2.5);
      returnGain.gain.value = 0.4;

      // EQ the reverb return (180 Hz HPF -> 3800 Hz LPF) for warm space without hiss or mud
      if (typeof ctx.createBiquadFilter === "function") {
        const t0 = typeof ctx.currentTime === "number" && Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
        const reverbHp = ctx.createBiquadFilter();
        reverbHp.type = "highpass";
        reverbHp.frequency.setValueAtTime(180, t0);
        reverbHp.Q.setValueAtTime(0.7, t0);

        const reverbLp = ctx.createBiquadFilter();
        reverbLp.type = "lowpass";
        reverbLp.frequency.setValueAtTime(3800, t0);
        reverbLp.Q.setValueAtTime(0.7, t0);

        convolver.connect(reverbHp);
        reverbHp.connect(reverbLp);
        reverbLp.connect(returnGain);
      } else {
        convolver.connect(returnGain);
      }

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
      analyser.connect(finalDestination);
      this.analyser = analyser;
    } else {
      this.compressor.connect(finalDestination);
      this.analyser = null;
    }

    this.noiseBuffer = this.createNoiseBuffer();
  }

  public setTargetOutput(node: AudioNode | null): void {
    this.activeDestination = node;
  }

  public withTargetOutput<T>(node: AudioNode | null, fn: () => T): T {
    const previous = this.activeDestination;
    this.activeDestination = node;
    try {
      return fn();
    } finally {
      this.activeDestination = previous;
    }
  }

  protected routeWithReverbSend(sourceNode: AudioNode, reverbSend = 0): void {
    const target = this.activeDestination ?? this.masterGain;
    sourceNode.connect(target);

    if (!this.reverbConvolver || !Number.isFinite(reverbSend) || reverbSend <= 0) {
      return;
    }

    const clampedSend = Math.max(0, Math.min(1, reverbSend));
    const sendGain = this.ctx.createGain();
    sendGain.gain.value = clampedSend;
    sourceNode.connect(sendGain);
    sendGain.connect(this.reverbConvolver);
  }

  /**
   * Routes a voice through a guarded StereoPannerNode (bypassing when pan === 0 or
   * createStereoPanner is unavailable in minimal/mocked contexts).
   */
  private routeWithPan(
    sourceNode: AudioNode,
    pan: number,
    time: number,
    reverbSend = 0,
  ): void {
    const clampedPan = Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0;
    if (clampedPan === 0 || typeof this.ctx.createStereoPanner !== "function") {
      this.routeWithReverbSend(sourceNode, reverbSend);
      return;
    }

    const panner = this.ctx.createStereoPanner();
    panner.pan.setValueAtTime(clampedPan, time);
    sourceNode.connect(panner);
    this.routeWithReverbSend(panner, reverbSend);
  }

  /**
   * Routes a melodic voice through a subtle pitch-tracked StereoPannerNode (low notes left,
   * high notes right) when supported by the current BaseAudioContext.
   */
  private routeWithPitchPan(
    sourceNode: AudioNode,
    freqHz: number,
    time: number,
    reverbSend = 0,
    maxSpread = 0.22,
  ): void {
    const midiApprox = 69 + 12 * Math.log2(Math.max(20, freqHz) / 440);
    const normalized = Math.max(-1, Math.min(1, (midiApprox - 60) / 30));
    this.routeWithPan(sourceNode, normalized * maxSpread, time, reverbSend);
  }

  private getOrCreateOrganWave(): PeriodicWave | null {
    if (this.organWave) return this.organWave;
    if (typeof this.ctx.createPeriodicWave !== "function") return null;

    // Classic drawbar harmonic weights: 1x (8'), 2x (4'), 3x (2-2/3'), 4x (2'), 6x (1-1/3'), 8x (1')
    const real = new Float32Array(9);
    const imag = new Float32Array([0, 0.75, 0.55, 0.28, 0.22, 0, 0.12, 0, 0.08]);
    this.organWave = this.ctx.createPeriodicWave(real, imag);
    return this.organWave;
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

  // Kick: Sine wave with a fast pitch drop (150Hz -> 40Hz) and click-free 2ms onset
  triggerKick(time: number, velocity = 1, reverbSend = 0): void {
    const safeVel = Math.max(0.01, Math.min(1, velocity));
    const peakGain = Math.max(0.001, safeVel * 0.75);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(150, time);
    osc.frequency.exponentialRampToValueAtTime(40, time + 0.12);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peakGain, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.3);

    osc.connect(gain);
    this.routeWithReverbSend(gain, reverbSend);

    osc.start(time);
    osc.stop(time + 0.31);
  }

  // Snare: Highpass-filtered noise snap + pitched 195Hz -> 115Hz body tone (click-free 2ms onset)
  triggerSnare(time: number, velocity = 1, reverbSend = 0): void {
    const safeVel = Math.max(0.01, Math.min(1, velocity));
    const attackSec = 0.002;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.setValueAtTime(1000, time);

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, time);
    noiseGain.gain.linearRampToValueAtTime(safeVel * 0.62, time + attackSec);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);

    noise.connect(filter);
    filter.connect(noiseGain);
    this.routeWithReverbSend(noiseGain, reverbSend);

    // Pitched drum shell body (195Hz -> 115Hz over 60ms, 110ms decay)
    const bodyOsc = this.ctx.createOscillator();
    bodyOsc.type = "triangle";
    bodyOsc.frequency.setValueAtTime(195, time);
    bodyOsc.frequency.exponentialRampToValueAtTime(115, time + 0.06);

    const bodyGain = this.ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, time);
    bodyGain.gain.linearRampToValueAtTime(safeVel * 0.42, time + attackSec);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);

    bodyOsc.connect(bodyGain);
    this.routeWithReverbSend(bodyGain, reverbSend);

    noise.start(time, Math.random() * 0.4);
    noise.stop(time + 0.2);
    bodyOsc.start(time);
    bodyOsc.stop(time + 0.12);
  }

  // Hi-Hat: Highpass-filtered noise with tight decay, click-free 1.5ms onset, and subtle right pan
  triggerHiHat(time: number, velocity = 1, reverbSend = 0): void {
    const safeVel = Number.isFinite(velocity) ? Math.max(0, Math.min(1, velocity)) : 0;
    if (safeVel <= 0) return;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.setValueAtTime(7000, time);

    const gain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.38);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peakGain, time + 0.0015);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);

    noise.connect(filter);
    filter.connect(gain);
    this.routeWithPan(gain, 0.15, time, reverbSend);

    noise.start(time, Math.random() * 0.4);
    noise.stop(time + 0.06);
  }

  // Mono Synth: Sawtooth through a lowpass filter envelope
  triggerSynthNote(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity = 0.8,
    reverbSend = 0
  ): void {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    const safeDuration = Math.max(0.08, durationSec);
    const stopTime = time + safeDuration;
    const peakGain = Math.max(0, velocity * 0.28);
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(freqHz, time);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1800, time);
    filter.frequency.exponentialRampToValueAtTime(300, time + Math.min(0.2, safeDuration));

    if (peakGain === 0) {
      gain.gain.setValueAtTime(0, time);
      gain.gain.setValueAtTime(0, stopTime);
    } else {
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(peakGain, time + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, stopTime);
    }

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

    // 4. Main amplitude envelope (calibrated for polyphonic chord headroom)
    const ampGain = this.ctx.createGain();
    const peakLevel = Math.max(0.001, velocity * 0.28);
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

    // Wire audio output with subtle pitch-tracked stereo width
    carrier.connect(ampGain);
    this.routeWithPitchPan(ampGain, freqHz, time, reverbSend, 0.22);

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
    const peakLevel = Math.max(0.001, velocity * 0.32);
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakLevel, time + 0.0025);
    ampGain.gain.setValueAtTime(peakLevel, time + safeDuration);
    ampGain.gain.exponentialRampToValueAtTime(0.001, stopTime);

    source.connect(bodyFilter);
    bodyFilter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    source.start(time);
    source.stop(stopTime + 0.01);
  }

  /**
   * Dispatches expanded melodic instruments by catalog `instrumentId` against `BaseAudioContext`,
   * with a smooth click-free oscillator/filter fallback for unknown custom IDs.
   */
  triggerMelodic(
    instrumentId: InstrumentId,
    time: number,
    freqHz: number,
    durationSec = 0.4,
    velocity = 0.85,
    reverbSend = 0,
  ): void {
    const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
    const safeFreq = Number.isFinite(freqHz) ? Math.max(20, freqHz) : 261.63;
    const safeDuration = Number.isFinite(durationSec) ? Math.max(0.04, durationSec) : 0.4;
    const safeVelocity = Number.isFinite(velocity) ? Math.max(0, Math.min(1, velocity)) : 0.85;
    const safeReverb = Number.isFinite(reverbSend) ? Math.max(0, Math.min(1, reverbSend)) : 0;

    if (safeVelocity <= 0) return;

    switch (instrumentId) {
      case "electric-piano":
        this.triggerElectricPiano(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "clavinet":
        this.triggerClavinet(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "organ":
        this.triggerOrgan(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "clean-guitar":
        this.triggerCleanGuitar(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "muted-guitar":
        this.triggerMutedGuitar(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "poly-pad":
        this.triggerPolyPad(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "synth-lead":
        this.triggerSynthLead(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "arp-pluck":
        this.triggerArpPluck(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "fm-marimba":
        this.triggerFmMarimba(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "lofi-keys":
        this.triggerLofiKeys(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "supersaw-lead":
        this.triggerSupersawLead(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "synth-brass":
        this.triggerSynthBrass(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "fm-bell-pluck":
        this.triggerFmBellPluck(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "choir-pad":
        this.triggerChoirPad(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      default:
        this.triggerMelodicFallback(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
    }
  }

  private triggerArpPluck(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(45, Math.min(freqHz, 3500));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.03, durationSec);
    const attackSec = 0.002;
    const pluckDecaySec = Math.min(safeDuration, 0.14);
    const releaseSec = 0.055;

    const decayEnd = time + Math.max(attackSec + 0.015, pluckDecaySec);
    const stopTime = decayEnd + releaseSec;
    const filterDecayEnd = time + Math.max(attackSec + 0.015, Math.min(pluckDecaySec * 0.7, 0.085));

    // 1. Bright sawtooth + warm triangle for crisp arpeggiated notes
    const pluckOsc = this.ctx.createOscillator();
    pluckOsc.type = "sawtooth";
    pluckOsc.frequency.setValueAtTime(safeFreq, time);

    const bodyOsc = this.ctx.createOscillator();
    bodyOsc.type = "triangle";
    bodyOsc.frequency.setValueAtTime(safeFreq, time);

    const bodyGain = this.ctx.createGain();
    bodyGain.gain.setValueAtTime(0.45, time);

    // 2. Fast lowpass pluck snap
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";

    const peakCutoff = Math.min(8500, Math.max(1500, safeFreq * (5.5 + safeVel * 4.5)));
    const settledCutoff = Math.min(peakCutoff * 0.35, Math.max(320, safeFreq * 1.4));
    const resonanceQ = 1.8 + safeVel * 1.8;

    filter.Q.setValueAtTime(resonanceQ, time);
    filter.frequency.setValueAtTime(Math.max(220, settledCutoff), time);
    filter.frequency.linearRampToValueAtTime(peakCutoff, time + attackSec);
    filter.frequency.exponentialRampToValueAtTime(Math.max(120, settledCutoff), filterDecayEnd);

    // 3. Crisp, click-free pluck amplitude envelope (calibrated for polyphonic headroom)
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.3);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    pluckOsc.connect(filter);
    bodyOsc.connect(bodyGain);
    bodyGain.connect(filter);

    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    pluckOsc.start(time);
    bodyOsc.start(time);
    pluckOsc.stop(stopTime + 0.01);
    bodyOsc.stop(stopTime + 0.01);
  }

  private triggerSynthLead(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(45, Math.min(freqHz, 3500));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.05, durationSec);
    const attackSec = 0.005;
    const releaseSec = 0.095;

    const sustainEnd = time + Math.max(attackSec + 0.015, safeDuration);
    const stopTime = sustainEnd + releaseSec;
    const filterDecayEnd = time + Math.max(attackSec + 0.02, Math.min(safeDuration * 0.8, 0.22));

    // 1. Primary sawtooth + symmetrically detuned sawtooth (-4 / +4 cents) for centered pitch
    const leadOsc = this.ctx.createOscillator();
    leadOsc.type = "sawtooth";
    leadOsc.frequency.setValueAtTime(safeFreq, time);
    leadOsc.detune.setValueAtTime(-4, time);

    const harmonyOsc = this.ctx.createOscillator();
    harmonyOsc.type = "sawtooth";
    harmonyOsc.frequency.setValueAtTime(safeFreq, time);
    harmonyOsc.detune.setValueAtTime(4, time);

    const harmonyGain = this.ctx.createGain();
    harmonyGain.gain.setValueAtTime(0.42 * safeVel, time);

    // 2. Expressive lowpass filter contour
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";

    const peakCutoff = Math.min(7500, Math.max(1200, safeFreq * (4.5 + safeVel * 4.5)));
    const sustainCutoff = Math.min(peakCutoff * 0.65, Math.max(550, safeFreq * 2.1));
    const resonanceQ = 2.0 + safeVel * 2.2;

    filter.Q.setValueAtTime(resonanceQ, time);
    filter.frequency.setValueAtTime(Math.max(240, sustainCutoff * 0.75), time);
    filter.frequency.linearRampToValueAtTime(peakCutoff, time + attackSec);
    filter.frequency.exponentialRampToValueAtTime(Math.max(180, sustainCutoff), filterDecayEnd);

    // 3. Click-free amplitude envelope with clear sustain and smooth release
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.3);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    leadOsc.connect(filter);
    harmonyOsc.connect(harmonyGain);
    harmonyGain.connect(filter);

    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    leadOsc.start(time);
    harmonyOsc.start(time);
    leadOsc.stop(stopTime + 0.01);
    harmonyOsc.stop(stopTime + 0.01);
  }

  private triggerPolyPad(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(45, Math.min(freqHz, 3500));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.1, durationSec);

    // Keep attack/release musical even on short notes/previews
    const attackSec = Math.min(safeDuration * 0.45, 0.11);
    const releaseSec = Math.max(0.14, Math.min(0.35, safeDuration * 0.5));

    const sustainEnd = time + Math.max(attackSec + 0.02, safeDuration);
    const stopTime = sustainEnd + releaseSec;

    // 1. Tightly detuned sawtooth pair (±4.5 cents) + centered triangle body for lush poly chords
    const sawLeft = this.ctx.createOscillator();
    sawLeft.type = "sawtooth";
    sawLeft.frequency.setValueAtTime(safeFreq, time);
    sawLeft.detune.setValueAtTime(-4.5, time);

    const sawRight = this.ctx.createOscillator();
    sawRight.type = "sawtooth";
    sawRight.frequency.setValueAtTime(safeFreq, time);
    sawRight.detune.setValueAtTime(4.5, time);

    const triCenter = this.ctx.createOscillator();
    triCenter.type = "triangle";
    triCenter.frequency.setValueAtTime(safeFreq, time);
    triCenter.detune.setValueAtTime(0, time);

    const sawGain = this.ctx.createGain();
    sawGain.gain.setValueAtTime(0.32, time);

    const triGain = this.ctx.createGain();
    triGain.gain.setValueAtTime(0.42, time);

    // 2. Smooth lowpass filter with gentle envelope bloom
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";

    const startCutoff = Math.max(220, safeFreq * 1.4);
    const peakCutoff = Math.min(5500, Math.max(900, safeFreq * (3.0 + safeVel * 2.5)));

    filter.Q.setValueAtTime(0.85, time);
    filter.frequency.setValueAtTime(startCutoff, time);
    filter.frequency.linearRampToValueAtTime(peakCutoff, time + attackSec);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(180, peakCutoff * 0.72),
      sustainEnd,
    );

    // 3. Soft swell attack + smooth release envelope (calibrated for stacked chords)
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.24);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    if (typeof this.ctx.createStereoPanner === "function") {
      const panLeft = this.ctx.createStereoPanner();
      panLeft.pan.setValueAtTime(-0.45, time);
      const panRight = this.ctx.createStereoPanner();
      panRight.pan.setValueAtTime(0.45, time);

      sawLeft.connect(panLeft);
      panLeft.connect(sawGain);
      sawRight.connect(panRight);
      panRight.connect(sawGain);
    } else {
      sawLeft.connect(sawGain);
      sawRight.connect(sawGain);
    }
    triCenter.connect(triGain);

    sawGain.connect(filter);
    triGain.connect(filter);

    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    sawLeft.start(time);
    sawRight.start(time);
    triCenter.start(time);

    sawLeft.stop(stopTime + 0.01);
    sawRight.stop(stopTime + 0.01);
    triCenter.stop(stopTime + 0.01);
  }

  private triggerMutedGuitar(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(45, Math.min(freqHz, 3500));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.03, durationSec);
    const attackSec = 0.002;
    const muteDecaySec = Math.min(safeDuration, 0.11);
    const releaseSec = 0.04;

    const decayEnd = time + Math.max(attackSec + 0.015, muteDecaySec);
    const stopTime = decayEnd + releaseSec;
    const filterDropEnd = time + Math.max(attackSec + 0.012, Math.min(muteDecaySec * 0.65, 0.06));

    // 1. Triangle body + sawtooth overtone for palm-muted string chunk
    const bodyOsc = this.ctx.createOscillator();
    bodyOsc.type = "triangle";
    bodyOsc.frequency.setValueAtTime(safeFreq, time);

    const overtoneOsc = this.ctx.createOscillator();
    overtoneOsc.type = "sawtooth";
    overtoneOsc.frequency.setValueAtTime(safeFreq, time);

    const overtoneGain = this.ctx.createGain();
    overtoneGain.gain.setValueAtTime(0.32 * safeVel, time);

    // 2. Rapid lowpass choke to simulate palm damping
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";

    const peakCutoff = Math.min(4200, Math.max(650, safeFreq * (3.2 + safeVel * 3.0)));
    const mutedCutoff = Math.min(peakCutoff * 0.4, Math.max(220, safeFreq * 1.15));

    filter.Q.setValueAtTime(1.4 + safeVel * 1.1, time);
    filter.frequency.setValueAtTime(Math.max(180, mutedCutoff), time);
    filter.frequency.linearRampToValueAtTime(peakCutoff, time + attackSec);
    filter.frequency.exponentialRampToValueAtTime(Math.max(90, mutedCutoff), filterDropEnd);

    // 3. Tight, click-free amplitude envelope (calibrated for polyphonic headroom)
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.3);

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

  private triggerCleanGuitar(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(45, Math.min(freqHz, 3500));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.08, durationSec);
    const attackSec = 0.0025;
    const releaseSec = 0.14;

    const sustainEnd = time + Math.max(attackSec + 0.02, safeDuration);
    const stopTime = sustainEnd + releaseSec;

    // 1. Karplus-Strong physical plucked string buffer
    const buffer = this.getOrCreateGuitarBuffer(safeFreq);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;

    // 2. Warm, velocity-sensitive lowpass tone filter (~2600–5200 Hz)
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(2600 + safeVel * 2600, time);
    filter.Q.setValueAtTime(0.85, time);

    // 3. Click-free onset + natural string ring release
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.32);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    source.connect(filter);
    filter.connect(ampGain);
    this.routeWithPitchPan(ampGain, safeFreq, time, reverbSend, 0.18);

    source.start(time);
    source.stop(stopTime + 0.01);
  }

  private triggerOrgan(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(40, Math.min(freqHz, 3500));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.05, durationSec);
    const attackSec = 0.004;
    const releaseSec = 0.075;

    const sustainEnd = time + Math.max(attackSec + 0.015, safeDuration);
    const stopTime = sustainEnd + releaseSec;

    // Gentle lowpass filter for smooth tonewheel presence
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(
      Math.min(9000, Math.max(1800, safeFreq * 6 + safeVel * 1500)),
      time,
    );
    filter.Q.setValueAtTime(0.7, time);

    // Steady organ gate envelope with click-free attack and release
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.26);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    const organWave = this.getOrCreateOrganWave();
    if (organWave) {
      // Single cached PeriodicWave oscillator replaces 4 separate sine nodes
      const osc = this.ctx.createOscillator();
      osc.setPeriodicWave(organWave);
      osc.frequency.setValueAtTime(safeFreq, time);

      osc.connect(filter);
      filter.connect(ampGain);
      this.routeWithReverbSend(ampGain, reverbSend);

      osc.start(time);
      osc.stop(stopTime + 0.01);
      return;
    }

    // Fallback multi-sine drawbar stack when createPeriodicWave is unavailable
    const drawbars: Array<[number, number]> = [
      [1, 0.75], // 8' fundamental
      [2, 0.55], // 4' octave
      [3, 0.28], // 2-2/3' fifth
      [4, 0.22], // 2' double octave
    ];

    const mixGain = this.ctx.createGain();
    mixGain.gain.setValueAtTime(0.45, time);

    const oscs: OscillatorNode[] = [];

    for (const [ratio, weight] of drawbars) {
      const harmonicFreq = safeFreq * ratio;
      if (harmonicFreq > 12000) continue;

      const osc = this.ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(harmonicFreq, time);

      const drawbarGain = this.ctx.createGain();
      drawbarGain.gain.setValueAtTime(weight * (0.65 + safeVel * 0.35), time);

      osc.connect(drawbarGain);
      drawbarGain.connect(mixGain);
      oscs.push(osc);
    }

    mixGain.connect(filter);
    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    for (const osc of oscs) {
      osc.start(time);
      osc.stop(stopTime + 0.01);
    }
  }

  private triggerClavinet(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(40, Math.min(freqHz, 3500));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.04, durationSec);
    const attackSec = 0.0025;
    const releaseSec = 0.075;

    const sustainEnd = time + Math.max(attackSec + 0.015, safeDuration);
    const stopTime = sustainEnd + releaseSec;
    const filterDecayEnd = time + Math.max(attackSec + 0.02, Math.min(safeDuration, 0.12));

    // 1. Primary sawtooth + hollow square layer for nasal clavinet bite
    const sawOsc = this.ctx.createOscillator();
    sawOsc.type = "sawtooth";
    sawOsc.frequency.setValueAtTime(safeFreq, time);

    const sqOsc = this.ctx.createOscillator();
    sqOsc.type = "square";
    sqOsc.frequency.setValueAtTime(safeFreq, time);

    const sqGain = this.ctx.createGain();
    sqGain.gain.setValueAtTime(0.45 * safeVel, time);

    // 2. Resonant lowpass filter envelope for funky pluck snap
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";

    const peakCutoff = Math.min(8500, Math.max(900, safeFreq * (5.5 + safeVel * 5.0)));
    const sustainCutoff = Math.min(peakCutoff * 0.55, Math.max(450, safeFreq * 2.2));
    // Cap Q to keep chords funky without harsh resonant spikes
    const resonanceQ = 2.2 + safeVel * 1.4;

    filter.Q.setValueAtTime(resonanceQ, time);
    filter.frequency.setValueAtTime(Math.max(250, sustainCutoff), time);
    filter.frequency.linearRampToValueAtTime(peakCutoff, time + attackSec);
    filter.frequency.exponentialRampToValueAtTime(Math.max(180, sustainCutoff), filterDecayEnd);

    // 3. Click-free amplitude envelope with crisp funk release
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.28);
    const sustainLevel = Math.max(0.001, peakGain * 0.62);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.exponentialRampToValueAtTime(sustainLevel, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    sawOsc.connect(filter);
    sqOsc.connect(sqGain);
    sqGain.connect(filter);

    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    sawOsc.start(time);
    sqOsc.start(time);
    sawOsc.stop(stopTime + 0.01);
    sqOsc.stop(stopTime + 0.01);
  }

  private triggerMelodicFallback(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(24, Math.min(freqHz, 8000));
    const safeDuration = Math.max(0.05, durationSec);
    const attackSec = 0.008;
    const releaseSec = 0.1;
    const sustainEnd = time + Math.max(attackSec + 0.01, safeDuration);
    const stopTime = sustainEnd + releaseSec;

    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(safeFreq, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.min(6000, Math.max(600, safeFreq * 5)), time);
    filter.Q.setValueAtTime(0.9, time);

    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, velocity * 0.28);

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


  private triggerElectricPiano(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(40, Math.min(freqHz, 3500));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.06, durationSec);
    const attackSec = 0.006;
    const bellDecaySec = Math.min(safeDuration + 0.02, 0.055);
    const releaseSec = 0.18;

    const sustainEnd = time + Math.max(attackSec + 0.02, safeDuration);
    const stopTime = sustainEnd + releaseSec;

    // 1. Warm Rhodes-style tine FM modulator (2x/3x ratio, gentle index, tight decay for clean chords)
    const bellRatio = safeFreq > 900 ? 2 : 3;
    const bellMod = this.ctx.createOscillator();
    bellMod.type = "sine";
    bellMod.frequency.setValueAtTime(safeFreq * bellRatio, time);

    const bellModGain = this.ctx.createGain();
    const peakBellDeviation = safeFreq * (0.25 + safeVel * 0.85);
    bellModGain.gain.setValueAtTime(0.0001, time);
    bellModGain.gain.linearRampToValueAtTime(peakBellDeviation, time + 0.003);
    bellModGain.gain.exponentialRampToValueAtTime(
      0.0001,
      time + Math.max(0.02, bellDecaySec),
    );

    // 2. Main warm carrier oscillator
    const carrier = this.ctx.createOscillator();
    carrier.type = "sine";
    carrier.frequency.setValueAtTime(safeFreq, time);

    bellMod.connect(bellModGain);
    bellModGain.connect(carrier.frequency);

    // 3. Gentle 2nd-harmonic warmth layer
    const overtoneOsc = this.ctx.createOscillator();
    overtoneOsc.type = "sine";
    overtoneOsc.frequency.setValueAtTime(safeFreq * 2, time);

    const overtoneGain = this.ctx.createGain();
    const overtonePeak = 0.16 * safeVel;
    overtoneGain.gain.setValueAtTime(0.0001, time);
    overtoneGain.gain.linearRampToValueAtTime(overtonePeak, time + attackSec);
    overtoneGain.gain.exponentialRampToValueAtTime(
      Math.max(0.0001, overtonePeak * 0.35),
      sustainEnd,
    );
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    // 4. Warm lowpass filter to keep tine chime silky
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(
      Math.min(7500, Math.max(1200, safeFreq * (4.5 + safeVel * 3.5))),
      time,
    );
    filter.Q.setValueAtTime(0.9, time);

    // 5. Click-free amplitude envelope with gentle decay over held notes
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.28);
    const sustainLevel = Math.max(0.001, peakGain * 0.68);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.exponentialRampToValueAtTime(sustainLevel, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    carrier.connect(filter);
    overtoneOsc.connect(overtoneGain);
    overtoneGain.connect(filter);

    filter.connect(ampGain);
    this.routeWithPitchPan(ampGain, safeFreq, time, reverbSend, 0.22);

    bellMod.start(time);
    carrier.start(time);
    overtoneOsc.start(time);

    bellMod.stop(stopTime + 0.01);
    carrier.stop(stopTime + 0.01);
    overtoneOsc.stop(stopTime + 0.01);
  }

  /**
   * Dispatches expanded percussion instruments by catalog `instrumentId` against `BaseAudioContext`,
   * with a short click-free noise/impulse fallback for unknown custom IDs.
   */
  triggerPercussion(
    instrumentId: InstrumentId,
    time: number,
    velocity = 0.85,
    reverbSend = 0,
  ): void {
    const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
    const safeVelocity = Number.isFinite(velocity) ? Math.max(0, Math.min(1, velocity)) : 0.85;
    const safeReverb = Number.isFinite(reverbSend) ? Math.max(0, Math.min(1, reverbSend)) : 0;

    if (safeVelocity <= 0) return;

    switch (instrumentId) {
      case "open-hat":
        this.triggerOpenHat(safeTime, safeVelocity, safeReverb);
        break;
      case "clap":
        this.triggerClap(safeTime, safeVelocity, safeReverb);
        break;
      case "rimshot":
        this.triggerRimshot(safeTime, safeVelocity, safeReverb);
        break;
      case "tom-low":
        this.triggerTom(safeTime, safeVelocity, safeReverb, {
          startFreq: 165,
          endFreq: 78,
          pitchDropSec: 0.085,
          decaySec: 0.26,
          cutoffHz: 950,
          pan: -0.25,
        });
        break;
      case "tom-mid":
        this.triggerTom(safeTime, safeVelocity, safeReverb, {
          startFreq: 240,
          endFreq: 118,
          pitchDropSec: 0.075,
          decaySec: 0.21,
          cutoffHz: 1350,
          pan: 0,
        });
        break;
      case "tom-high":
        this.triggerTom(safeTime, safeVelocity, safeReverb, {
          startFreq: 340,
          endFreq: 175,
          pitchDropSec: 0.065,
          decaySec: 0.165,
          cutoffHz: 1900,
          pan: 0.25,
        });
        break;
      case "cowbell":
        this.triggerCowbell(safeTime, safeVelocity, safeReverb);
        break;
      case "shaker":
        this.triggerShaker(safeTime, safeVelocity, safeReverb);
        break;
      case "crash-cymbal":
        this.triggerCrashCymbal(safeTime, safeVelocity, safeReverb);
        break;
      case "finger-snap":
        this.triggerFingerSnap(safeTime, safeVelocity, safeReverb);
        break;
      case "conga-808":
        this.triggerConga808(safeTime, safeVelocity, safeReverb);
        break;
      case "woodblock":
        this.triggerWoodblock(safeTime, safeVelocity, safeReverb);
        break;
      default:
        this.triggerPercussionFallback(safeTime, safeVelocity, safeReverb);
        break;
    }
  }

  private triggerCowbell(
    time: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const attackSec = 0.002;
    const snapEndSec = 0.035;
    const decaySec = 0.18 + safeVel * 0.08;
    const stopTime = time + decaySec + 0.02;

    // 1. Classic inharmonic square oscillator pair (~540 Hz + ~800 Hz)
    const oscLow = this.ctx.createOscillator();
    oscLow.type = "square";
    oscLow.frequency.setValueAtTime(540, time);

    const oscHigh = this.ctx.createOscillator();
    oscHigh.type = "square";
    oscHigh.frequency.setValueAtTime(800, time);

    const mixGain = this.ctx.createGain();
    mixGain.gain.setValueAtTime(0.45, time);

    // 2. Bandpass filter to focus metallic bell resonance
    const bpFilter = this.ctx.createBiquadFilter();
    bpFilter.type = "bandpass";
    bpFilter.frequency.setValueAtTime(780 + safeVel * 90, time);
    bpFilter.Q.setValueAtTime(2.8, time);

    // 3. Two-stage cowbell envelope (sharp strike + metallic decay)
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.5);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.exponentialRampToValueAtTime(
      Math.max(0.0001, peakGain * 0.32),
      time + snapEndSec,
    );
    ampGain.gain.exponentialRampToValueAtTime(0.0001, time + decaySec);

    oscLow.connect(mixGain);
    oscHigh.connect(mixGain);
    mixGain.connect(bpFilter);
    bpFilter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    oscLow.start(time);
    oscHigh.start(time);
    oscLow.stop(stopTime);
    oscHigh.stop(stopTime);
  }

  private triggerShaker(
    time: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const swellSec = 0.014; // softer brush attack than a hi-hat
    const decaySec = 0.055 + safeVel * 0.025;
    const totalEndSec = swellSec + decaySec;
    const stopTime = time + totalEndSec + 0.02;

    // 1. Filtered noise texture (reuses shared noiseBuffer to avoid per-hit allocation)
    const noiseSource = this.ctx.createBufferSource();
    noiseSource.buffer = this.noiseBuffer;
    noiseSource.loop = true;

    // 2. Highpass filter to isolate crisp shaker sizzle
    const hpFilter = this.ctx.createBiquadFilter();
    hpFilter.type = "highpass";
    hpFilter.frequency.setValueAtTime(5800 + safeVel * 900, time);
    hpFilter.Q.setValueAtTime(1.2, time);

    // 3. Soft swell + quick taper envelope
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.46);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + swellSec);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, time + totalEndSec);

    noiseSource.connect(hpFilter);
    hpFilter.connect(ampGain);
    this.routeWithPan(ampGain, -0.2, time, reverbSend);

    noiseSource.start(time, Math.random() * 0.4);
    noiseSource.stop(stopTime);
  }

  private triggerTom(
    time: number,
    velocity: number,
    reverbSend: number,
    tuning: {
      startFreq: number;
      endFreq: number;
      pitchDropSec: number;
      decaySec: number;
      cutoffHz: number;
      pan: number;
    },
  ): void {
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const attackSec = 0.0025;
    const decaySec = tuning.decaySec * (0.9 + safeVel * 0.2);
    const stopTime = time + decaySec + 0.02;

    // 1. Resonant drum body oscillator with downward pitch envelope
    const bodyOsc = this.ctx.createOscillator();
    bodyOsc.type = "sine";
    const startHz = tuning.startFreq * (0.95 + safeVel * 0.12);
    const endHz = tuning.endFreq;

    bodyOsc.frequency.setValueAtTime(startHz, time);
    bodyOsc.frequency.exponentialRampToValueAtTime(
      Math.max(24, endHz),
      time + Math.min(decaySec, tuning.pitchDropSec),
    );

    // 2. Warm lowpass filter to shape drumhead body
    const lpFilter = this.ctx.createBiquadFilter();
    lpFilter.type = "lowpass";
    lpFilter.frequency.setValueAtTime(tuning.cutoffHz * (0.8 + safeVel * 0.4), time);
    lpFilter.Q.setValueAtTime(1.4, time);

    // 3. Click-free attack + smooth drum decay envelope
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.56);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, time + decaySec);

    bodyOsc.connect(lpFilter);
    lpFilter.connect(ampGain);
    this.routeWithPan(ampGain, tuning.pan, time, reverbSend);

    bodyOsc.start(time);
    bodyOsc.stop(stopTime);
  }

  private triggerRimshot(
    time: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const attackSec = 0.0015;
    const decaySec = 0.04 + safeVel * 0.025; // ~42ms to 65ms tight rim snap
    const stopTime = time + decaySec + 0.02;

    // 1. Pitched transient body (fast downward pitch sweep for rim knock)
    const pitchOsc = this.ctx.createOscillator();
    pitchOsc.type = "triangle";
    const startFreq = 1150 + safeVel * 350;
    const endFreq = 290 + safeVel * 110;
    pitchOsc.frequency.setValueAtTime(startFreq, time);
    pitchOsc.frequency.exponentialRampToValueAtTime(
      endFreq,
      time + Math.min(decaySec, 0.03),
    );

    const pitchGain = this.ctx.createGain();
    pitchGain.gain.setValueAtTime(0.75, time);
    pitchGain.gain.exponentialRampToValueAtTime(0.0001, time + decaySec);

    // 2. Crisp stick transient via narrow bandpass noise (reuses shared noiseBuffer)
    const noiseSource = this.ctx.createBufferSource();
    noiseSource.buffer = this.noiseBuffer;
    noiseSource.loop = true;

    const bpFilter = this.ctx.createBiquadFilter();
    bpFilter.type = "bandpass";
    bpFilter.frequency.setValueAtTime(2200 + safeVel * 700, time);
    bpFilter.Q.setValueAtTime(3.0, time);

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, time);
    noiseGain.gain.linearRampToValueAtTime(0.55 * safeVel, time + attackSec);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, time + Math.min(decaySec, 0.035));

    // 3. Master voice gain + click-free envelope
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.52);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, time + decaySec);

    pitchOsc.connect(pitchGain);
    pitchGain.connect(ampGain);

    noiseSource.connect(bpFilter);
    bpFilter.connect(noiseGain);
    noiseGain.connect(ampGain);

    this.routeWithReverbSend(ampGain, reverbSend);

    pitchOsc.start(time);
    noiseSource.start(time, Math.random() * 0.4);
    pitchOsc.stop(stopTime);
    noiseSource.stop(stopTime);
  }

  private triggerClap(
    time: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const burstOffsetsSec = [0, 0.01, 0.02, 0.03];
    const tailStartSec = 0.034;
    const tailDecaySec = 0.11 + safeVel * 0.06;
    const totalEndSec = tailStartSec + tailDecaySec;
    const stopTime = time + totalEndSec + 0.02;

    // 1. Noise source for layered clap bursts + tail (reuses shared noiseBuffer)
    const noiseSource = this.ctx.createBufferSource();
    noiseSource.buffer = this.noiseBuffer;
    noiseSource.loop = true;

    // 2. Bandpass filter for crisp mid-high clap snap
    const bpFilter = this.ctx.createBiquadFilter();
    bpFilter.type = "bandpass";
    bpFilter.frequency.setValueAtTime(1450 + safeVel * 250, time);
    bpFilter.Q.setValueAtTime(1.1, time);

    // 3. Amplitude envelope: stacked micro-bursts followed by decaying tail
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.55);

    ampGain.gain.setValueAtTime(0.0001, time);

    burstOffsetsSec.forEach((offset, idx) => {
      const burstStart = time + offset;
      const burstPeakTime = burstStart + 0.0025;
      const burstDipTime = burstStart + 0.0085;
      const burstScale = idx === burstOffsetsSec.length - 1 ? 1.0 : 0.72 + idx * 0.08;

      ampGain.gain.linearRampToValueAtTime(peakGain * burstScale, burstPeakTime);
      if (offset + 0.0085 < tailStartSec) {
        ampGain.gain.exponentialRampToValueAtTime(
          Math.max(0.0001, peakGain * 0.18),
          burstDipTime,
        );
      }
    });

    ampGain.gain.setValueAtTime(peakGain * 0.65, time + tailStartSec);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, time + totalEndSec);

    noiseSource.connect(bpFilter);
    bpFilter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    noiseSource.start(time, Math.random() * 0.4);
    noiseSource.stop(stopTime);
  }

  private triggerOpenHat(
    time: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const attackSec = 0.0025;
    const decaySec = 0.18 + safeVel * 0.16; // ~0.20s to 0.34s open decay
    const stopTime = time + decaySec + 0.02;

    // 1. Airy white-noise source (reuses shared noiseBuffer)
    const noiseSource = this.ctx.createBufferSource();
    noiseSource.buffer = this.noiseBuffer;
    noiseSource.loop = true;

    // 2. Subtle metallic high-frequency ring
    const metalOsc = this.ctx.createOscillator();
    metalOsc.type = "square";
    metalOsc.frequency.setValueAtTime(6400 + safeVel * 1200, time);

    const metalGain = this.ctx.createGain();
    metalGain.gain.setValueAtTime(0.18 * safeVel, time);
    metalGain.gain.exponentialRampToValueAtTime(0.0001, time + decaySec * 0.75);

    // 3. Highpass filter to keep shimmer crisp and clear of low-mids
    const hpFilter = this.ctx.createBiquadFilter();
    hpFilter.type = "highpass";
    hpFilter.frequency.setValueAtTime(6800, time);
    hpFilter.Q.setValueAtTime(0.8, time);

    // 4. Click-free attack + smooth open decay envelope with subtle right-side kit placement
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.48);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, time + decaySec);

    noiseSource.connect(hpFilter);
    metalOsc.connect(metalGain);
    metalGain.connect(hpFilter);

    hpFilter.connect(ampGain);
    this.routeWithPan(ampGain, 0.18, time, reverbSend);

    noiseSource.start(time, Math.random() * 0.4);
    metalOsc.start(time);
    noiseSource.stop(stopTime);
    metalOsc.stop(stopTime);
  }

  private triggerPercussionFallback(
    time: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1800, time);
    filter.Q.setValueAtTime(1.5, time);

    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, velocity * 0.28);
    const stopTime = time + 0.09;

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + 0.004);
    ampGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    noise.connect(filter);
    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    noise.start(time);
    noise.stop(stopTime + 0.01);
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
      case "glide-808":
        this.triggerGlide808(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
        break;
      case "fm-slap-bass":
        this.triggerFmSlapBass(safeTime, safeFreq, safeDuration, safeVelocity, safeReverb);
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

    // 4. Click-free amplitude envelope with smooth release (calibrated for low-end headroom)
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.5);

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

    // 1. Primary sawtooth oscillator pitch-locked to subOsc (centered detune = 0)
    const sawOsc = this.ctx.createOscillator();
    sawOsc.type = "sawtooth";
    sawOsc.frequency.setValueAtTime(safeFreq, time);
    sawOsc.detune.setValueAtTime(0, time);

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

    // 4. Click-free amplitude envelope (calibrated for low-end headroom)
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.48);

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

    // 4. Click-free amplitude envelope (calibrated for low-end headroom)
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.48);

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
    const peakGain = Math.max(0.001, safeVel * 0.48);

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

    // Click-free amplitude envelope (calibrated for low-end headroom)
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.46);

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

    // 3. Click-free amplitude envelope (calibrated for low-end headroom)
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.44);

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

  private getOrCreateSubSaturationCurve(): Float32Array<ArrayBuffer> {
    if (!this.subSaturationCurve) {
      this.subSaturationCurve = this.createSoftSaturationCurve(1.8);
    }
    return this.subSaturationCurve;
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

    // 3. Soft tanh saturation for warm low-end presence (cached curve — zero per-note allocation)
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this.getOrCreateSubSaturationCurve();
    shaper.oversample = "2x";

    // 4. Click-free amplitude envelope (calibrated for low-end headroom)
    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.52);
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
    const peakGain = Math.max(0.001, velocity * 0.46);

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

  /**
   * Schedules a recorded Minimal Booth AudioBuffer clip onto this engine's BaseAudioContext
   * (works identically in both live AudioContext playback and OfflineAudioContext WAV export).
   * Optional `bufferOffsetSec` advances into the trimmed playback window for pause/resume preview.
   */
  triggerBoothClip(
    buffer: AudioBuffer,
    clip: BoothClip,
    timeSec: number,
    bufferOffsetSec = 0,
  ): AudioBufferSourceNode | null {
    if (!buffer || buffer.duration <= 0) {
      return null;
    }

    const safeTime = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
    const safeGain = Number.isFinite(clip.gain) ? Math.max(0, Math.min(1.5, clip.gain)) : 1;
    const safeRate = Number.isFinite(clip.playbackRate)
      ? Math.max(0.5, Math.min(1.5, clip.playbackRate))
      : 1;
    const safeReverb = Number.isFinite(clip.reverbSend)
      ? Math.max(0, Math.min(1, clip.reverbSend))
      : 0;

    const rawTrimStart = Number.isFinite(clip.trimStartSec) ? clip.trimStartSec : 0;
    const rawTrimEnd = Number.isFinite(clip.trimEndSec) ? clip.trimEndSec : buffer.duration;
    const trimStart = Math.max(0, Math.min(buffer.duration, rawTrimStart));
    const trimEnd = Math.max(trimStart, Math.min(buffer.duration, rawTrimEnd));
    const trimmedDuration = trimEnd - trimStart;

    const safeBufferOffset = Number.isFinite(bufferOffsetSec)
      ? Math.max(0, Math.min(trimmedDuration, bufferOffsetSec))
      : 0;
    const remainingDuration = trimmedDuration - safeBufferOffset;

    if (safeGain <= 0 || remainingDuration <= 0.005) {
      return null;
    }

    const playbackBuffer = clip.reversed ? reverseAudioBuffer(this.ctx, buffer) : buffer;
    const baseOffsetSec = clip.reversed
      ? Math.max(0, buffer.duration - trimEnd)
      : trimStart;
    const offsetSec = baseOffsetSec + safeBufferOffset;

    const source = this.ctx.createBufferSource();
    source.buffer = playbackBuffer;
    source.playbackRate.setValueAtTime(safeRate, safeTime);

    // 4ms fade-in / fade-out (clamped safely for short clips) prevents pops at trimmed edges
    const audibleDuration = remainingDuration / safeRate;
    const fadeSec = Math.min(0.004, audibleDuration * 0.25);
    const endTime = safeTime + audibleDuration;

    const ampGain = this.ctx.createGain();
    ampGain.gain.setValueAtTime(0.0001, safeTime);
    ampGain.gain.linearRampToValueAtTime(safeGain, safeTime + fadeSec);
    ampGain.gain.setValueAtTime(safeGain, Math.max(safeTime + fadeSec, endTime - fadeSec));
    ampGain.gain.linearRampToValueAtTime(0.0001, endTime);

    if (clip.filterType !== "none" && typeof this.ctx.createBiquadFilter === "function") {
      const filter = this.ctx.createBiquadFilter();
      const safeFreq = Number.isFinite(clip.filterFrequency)
        ? Math.max(80, Math.min(12000, clip.filterFrequency))
        : 2400;
      filter.type = clip.filterType;
      filter.frequency.setValueAtTime(safeFreq, safeTime);
      filter.Q.setValueAtTime(1.0, safeTime);

      source.connect(filter);
      filter.connect(ampGain);
    } else {
      source.connect(ampGain);
    }

    this.routeWithReverbSend(ampGain, safeReverb);
    source.start(safeTime, offsetSec, remainingDuration);
    return source;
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

    // Fractional-delay Karplus-Strong accounting for the 0.5-sample phase lag
    // of the two-point averaging filter, keeping all-pass frac in [0.5, 1.5) for cleanest phase.
    const exactPeriod = Math.max(2.5, sampleRate / freqHz - 0.5);
    const intDelay = Math.max(2, Math.floor(exactPeriod - 0.5));
    const frac = exactPeriod - intDelay;
    const allpassCoeff = (1 - frac) / (1 + frac);

    const delayLine = new Float32Array(intDelay);

    // Seed delay line with zero-mean white noise (the "pluck") to avoid DC thump
    let sum = 0;
    for (let i = 0; i < intDelay; i++) {
      const sample = Math.random() * 2 - 1;
      delayLine[i] = sample;
      sum += sample;
    }
    const mean = sum / intDelay;
    for (let i = 0; i < intDelay; i++) {
      delayLine[i] = (delayLine[i] ?? 0) - mean;
    }

    // Frequency-compensated damping so low and high notes ring with balanced sustain
    const damping = Math.min(
      0.9985,
      Math.max(0.992, Math.pow(0.996, 220 / Math.max(60, freqHz))),
    );
    let pointer = 0;
    let prevDelayed = delayLine[intDelay - 1] ?? 0;
    let prevLp = 0;
    let prevApOut = 0;

    for (let i = 0; i < bufferLength; i++) {
      const delayed = delayLine[pointer] ?? 0;
      const lp = 0.5 * (delayed + prevDelayed) * damping;
      prevDelayed = delayed;

      const ap = allpassCoeff * (lp - prevApOut) + prevLp;
      prevLp = lp;
      prevApOut = ap;

      output[i] = ap;
      delayLine[pointer] = ap;
      pointer = (pointer + 1) % intDelay;
    }

    this.guitarBufferCache.set(cacheKey, audioBuffer);
    return audioBuffer;
  }

  // ---------------------------------------------------------------------------
  // Phase B: Expanded Zero-Latency Procedural Voices
  // ---------------------------------------------------------------------------

  private triggerCrashCymbal(time: number, velocity: number, reverbSend: number): void {
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const stopTime = time + 1.4;

    const sumGain = this.ctx.createGain();
    sumGain.gain.setValueAtTime(1, time);

    // Metallic inharmonic square bank
    const metallicFreqs = [305, 412, 543, 681, 822, 1015];
    const bankGain = this.ctx.createGain();
    bankGain.gain.setValueAtTime(0.07, time);
    for (const freq of metallicFreqs) {
      const osc = this.ctx.createOscillator();
      osc.type = "square";
      osc.frequency.setValueAtTime(freq, time);
      osc.connect(bankGain);
      osc.start(time);
      osc.stop(stopTime + 0.02);
    }

    const metalBp = this.ctx.createBiquadFilter();
    metalBp.type = "bandpass";
    metalBp.frequency.setValueAtTime(6200, time);
    metalBp.Q.setValueAtTime(1.4, time);
    bankGain.connect(metalBp);
    metalBp.connect(sumGain);

    // Shimmering highpass noise wash
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.loop = true;

    const noiseHp = this.ctx.createBiquadFilter();
    noiseHp.type = "highpass";
    noiseHp.frequency.setValueAtTime(5200, time);

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.65, time);

    noise.connect(noiseHp);
    noiseHp.connect(noiseGain);
    noiseGain.connect(sumGain);

    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.42);
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + 0.004);
    ampGain.gain.exponentialRampToValueAtTime(0.0008, stopTime);

    sumGain.connect(ampGain);
    this.routeWithPan(ampGain, -0.18, time, reverbSend);

    noise.start(time, Math.random() * 0.4);
    noise.stop(stopTime + 0.02);
  }

  private triggerFingerSnap(time: number, velocity: number, reverbSend: number): void {
    const safeVel = Math.max(0.05, Math.min(1, velocity));

    const bursts = [
      { offset: 0, amp: 0.42, decay: 0.032 },
      { offset: 0.014, amp: 0.62, decay: 0.075 },
    ];

    for (const burst of bursts) {
      const t0 = time + burst.offset;
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      noise.loop = true;

      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(2150, t0);
      bp.Q.setValueAtTime(3.2, t0);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(safeVel * burst.amp, t0 + 0.0015);
      gain.gain.exponentialRampToValueAtTime(0.0005, t0 + burst.decay);

      noise.connect(bp);
      bp.connect(gain);
      this.routeWithPan(gain, 0.12, t0, reverbSend);

      noise.start(t0, Math.random() * 0.4);
      noise.stop(t0 + burst.decay + 0.01);
    }

    // Crisp woody finger transient click
    const clickOsc = this.ctx.createOscillator();
    clickOsc.type = "triangle";
    clickOsc.frequency.setValueAtTime(1650, time + 0.012);
    clickOsc.frequency.exponentialRampToValueAtTime(920, time + 0.042);

    const clickGain = this.ctx.createGain();
    clickGain.gain.setValueAtTime(0.0001, time + 0.012);
    clickGain.gain.linearRampToValueAtTime(safeVel * 0.24, time + 0.014);
    clickGain.gain.exponentialRampToValueAtTime(0.0005, time + 0.055);

    clickOsc.connect(clickGain);
    this.routeWithPan(clickGain, 0.12, time + 0.012, reverbSend);
    clickOsc.start(time + 0.012);
    clickOsc.stop(time + 0.06);
  }

  private triggerConga808(time: number, velocity: number, reverbSend: number): void {
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const stopTime = time + 0.22;

    const bodyOsc = this.ctx.createOscillator();
    bodyOsc.type = "sine";
    bodyOsc.frequency.setValueAtTime(360, time);
    bodyOsc.frequency.exponentialRampToValueAtTime(225, time + 0.045);

    const overtoneOsc = this.ctx.createOscillator();
    overtoneOsc.type = "triangle";
    overtoneOsc.frequency.setValueAtTime(540, time);
    overtoneOsc.frequency.exponentialRampToValueAtTime(338, time + 0.035);

    const overtoneGain = this.ctx.createGain();
    overtoneGain.gain.setValueAtTime(0.22, time);

    const ampGain = this.ctx.createGain();
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(safeVel * 0.56, time + 0.002);
    ampGain.gain.exponentialRampToValueAtTime(0.0008, stopTime);

    bodyOsc.connect(ampGain);
    overtoneOsc.connect(overtoneGain);
    overtoneGain.connect(ampGain);
    this.routeWithPan(ampGain, -0.14, time, reverbSend);

    bodyOsc.start(time);
    overtoneOsc.start(time);
    bodyOsc.stop(stopTime + 0.01);
    overtoneOsc.stop(stopTime + 0.01);
  }

  private triggerWoodblock(time: number, velocity: number, reverbSend: number): void {
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const stopTime = time + 0.075;

    const fundOsc = this.ctx.createOscillator();
    fundOsc.type = "sine";
    fundOsc.frequency.setValueAtTime(920, time);
    fundOsc.frequency.exponentialRampToValueAtTime(840, time + 0.025);

    const ringOsc = this.ctx.createOscillator();
    ringOsc.type = "triangle";
    ringOsc.frequency.setValueAtTime(1480, time);

    const ringGain = this.ctx.createGain();
    ringGain.gain.setValueAtTime(0.32, time);

    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1120, time);
    bp.Q.setValueAtTime(4.2, time);

    const ampGain = this.ctx.createGain();
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(safeVel * 0.52, time + 0.0015);
    ampGain.gain.exponentialRampToValueAtTime(0.0008, stopTime);

    fundOsc.connect(bp);
    ringOsc.connect(ringGain);
    ringGain.connect(bp);
    bp.connect(ampGain);
    this.routeWithPan(ampGain, 0.16, time, reverbSend);

    fundOsc.start(time);
    ringOsc.start(time);
    fundOsc.stop(stopTime + 0.01);
    ringOsc.stop(stopTime + 0.01);
  }

  private triggerFmMarimba(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(55, Math.min(freqHz, 3500));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const decaySec = Math.max(0.18, Math.min(0.65, durationSec * 0.95));
    const stopTime = time + decaySec + 0.06;

    const carrier = this.ctx.createOscillator();
    carrier.type = "sine";
    carrier.frequency.setValueAtTime(safeFreq, time);

    // Classic marimba 4th-harmonic wooden mallet strike
    const mod = this.ctx.createOscillator();
    mod.type = "sine";
    mod.frequency.setValueAtTime(safeFreq * 4, time);

    const modGain = this.ctx.createGain();
    modGain.gain.setValueAtTime(safeFreq * (1.2 + safeVel * 1.4), time);
    modGain.gain.exponentialRampToValueAtTime(0.01, time + 0.042);

    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.3);
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + 0.002);
    ampGain.gain.exponentialRampToValueAtTime(0.0005, stopTime);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(ampGain);
    this.routeWithPitchPan(ampGain, safeFreq, time, reverbSend, 0.18);

    carrier.start(time);
    mod.start(time);
    carrier.stop(stopTime + 0.01);
    mod.stop(stopTime + 0.01);
  }

  private triggerLofiKeys(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(45, Math.min(freqHz, 3200));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.08, durationSec);
    const attackSec = 0.009;
    const releaseSec = 0.16;
    const sustainEnd = time + safeDuration;
    const stopTime = sustainEnd + releaseSec;

    const oscA = this.ctx.createOscillator();
    oscA.type = "triangle";
    oscA.frequency.setValueAtTime(safeFreq, time);
    oscA.detune.setValueAtTime(-5, time);

    const oscB = this.ctx.createOscillator();
    oscB.type = "sine";
    oscB.frequency.setValueAtTime(safeFreq, time);
    oscB.detune.setValueAtTime(5, time);

    // Gentle tape pitch warble LFO
    const lfo = this.ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.setValueAtTime(4.6, time);
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.setValueAtTime(7, time); // ±7 cents
    lfo.connect(lfoGain);
    lfoGain.connect(oscA.detune);
    lfoGain.connect(oscB.detune);

    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1400 + safeVel * 1100, time);
    filter.Q.setValueAtTime(1.1, time);

    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.25);
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain * 0.58), sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0004, stopTime);

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(ampGain);
    this.routeWithPitchPan(ampGain, safeFreq, time, reverbSend, 0.16);

    oscA.start(time);
    oscB.start(time);
    lfo.start(time);
    oscA.stop(stopTime + 0.01);
    oscB.stop(stopTime + 0.01);
    lfo.stop(stopTime + 0.01);
  }

  private triggerSupersawLead(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(45, Math.min(freqHz, 3500));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.06, durationSec);
    const attackSec = 0.006;
    const releaseSec = 0.12;
    const sustainEnd = time + safeDuration;
    const stopTime = sustainEnd + releaseSec;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    const peakCutoff = Math.min(9500, Math.max(1800, safeFreq * (6 + safeVel * 4)));
    const sustainCutoff = Math.min(peakCutoff * 0.7, Math.max(900, safeFreq * 3));
    filter.frequency.setValueAtTime(Math.max(450, sustainCutoff * 0.8), time);
    filter.frequency.linearRampToValueAtTime(peakCutoff, time + attackSec);
    filter.frequency.exponentialRampToValueAtTime(sustainCutoff, time + Math.min(0.18, safeDuration));
    filter.Q.setValueAtTime(1.6, time);

    const detunes = [-14, -5, 5, 14];
    const pans = [-0.36, -0.14, 0.14, 0.36];
    const voiceGainVal = 0.25;

    const canPan = typeof this.ctx.createStereoPanner === "function";
    for (let i = 0; i < detunes.length; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(safeFreq, time);
      osc.detune.setValueAtTime(detunes[i]!, time);

      const vGain = this.ctx.createGain();
      vGain.gain.setValueAtTime(voiceGainVal, time);
      osc.connect(vGain);

      if (canPan) {
        const panner = this.ctx.createStereoPanner();
        panner.pan.setValueAtTime(pans[i]!, time);
        vGain.connect(panner);
        panner.connect(filter);
      } else {
        vGain.connect(filter);
      }

      osc.start(time);
      osc.stop(stopTime + 0.01);
    }

    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.26);
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0004, stopTime);

    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);
  }

  private triggerSynthBrass(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(45, Math.min(freqHz, 3200));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.08, durationSec);
    const attackSec = Math.min(0.048, safeDuration * 0.4);
    const releaseSec = 0.16;
    const sustainEnd = time + safeDuration;
    const stopTime = sustainEnd + releaseSec;

    const sawA = this.ctx.createOscillator();
    sawA.type = "sawtooth";
    sawA.frequency.setValueAtTime(safeFreq, time);
    sawA.detune.setValueAtTime(-6, time);

    const sawB = this.ctx.createOscillator();
    sawB.type = "sawtooth";
    sawB.frequency.setValueAtTime(safeFreq, time);
    sawB.detune.setValueAtTime(6, time);

    const subTri = this.ctx.createOscillator();
    subTri.type = "triangle";
    subTri.frequency.setValueAtTime(safeFreq * 0.5, time);
    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(0.28, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    const startCutoff = Math.max(280, safeFreq * 1.4);
    const peakCutoff = Math.min(5200, Math.max(1400, safeFreq * (4.5 + safeVel * 3.5)));
    const sustainCutoff = Math.min(peakCutoff * 0.65, Math.max(800, safeFreq * 2.6));
    filter.Q.setValueAtTime(1.8, time);
    filter.frequency.setValueAtTime(startCutoff, time);
    filter.frequency.exponentialRampToValueAtTime(peakCutoff, time + attackSec + 0.025);
    filter.frequency.exponentialRampToValueAtTime(sustainCutoff, sustainEnd);

    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.25);
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain * 0.9, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0004, stopTime);

    sawA.connect(filter);
    sawB.connect(filter);
    subTri.connect(subGain);
    subGain.connect(filter);
    filter.connect(ampGain);
    this.routeWithPitchPan(ampGain, safeFreq, time, reverbSend, 0.14);

    sawA.start(time);
    sawB.start(time);
    subTri.start(time);
    sawA.stop(stopTime + 0.01);
    sawB.stop(stopTime + 0.01);
    subTri.stop(stopTime + 0.01);
  }

  private triggerFmBellPluck(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(65, Math.min(freqHz, 4000));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const tailSec = Math.max(0.35, Math.min(1.2, durationSec + 0.35));
    const stopTime = time + tailSec;

    const carrier = this.ctx.createOscillator();
    carrier.type = "sine";
    carrier.frequency.setValueAtTime(safeFreq, time);

    // Inharmonic bell ratio (2.756x) for glassy crystalline attack
    const mod = this.ctx.createOscillator();
    mod.type = "sine";
    mod.frequency.setValueAtTime(safeFreq * 2.756, time);

    const modGain = this.ctx.createGain();
    modGain.gain.setValueAtTime(safeFreq * (1.8 + safeVel * 2.0), time);
    modGain.gain.exponentialRampToValueAtTime(0.01, time + Math.min(0.28, tailSec * 0.5));

    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.25);
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + 0.002);
    ampGain.gain.exponentialRampToValueAtTime(0.0004, stopTime);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(ampGain);
    this.routeWithPitchPan(ampGain, safeFreq, time, reverbSend, 0.22);

    carrier.start(time);
    mod.start(time);
    carrier.stop(stopTime + 0.01);
    mod.stop(stopTime + 0.01);
  }

  private triggerChoirPad(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(55, Math.min(freqHz, 3000));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.12, durationSec);
    const attackSec = Math.min(0.12, safeDuration * 0.45);
    const releaseSec = Math.max(0.18, Math.min(0.36, safeDuration * 0.5));
    const sustainEnd = time + safeDuration;
    const stopTime = sustainEnd + releaseSec;

    const sawL = this.ctx.createOscillator();
    sawL.type = "sawtooth";
    sawL.frequency.setValueAtTime(safeFreq, time);
    sawL.detune.setValueAtTime(-4, time);

    const sawR = this.ctx.createOscillator();
    sawR.type = "sawtooth";
    sawR.frequency.setValueAtTime(safeFreq, time);
    sawR.detune.setValueAtTime(4, time);

    const sourceBus = this.ctx.createGain();
    sourceBus.gain.setValueAtTime(0.42, time);
    sawL.connect(sourceBus);
    sawR.connect(sourceBus);

    // Parallel vowel formant filters ("Ah/Ooh")
    const formants = [
      { freq: 600, q: 4.5, gain: 0.7 },
      { freq: 1050, q: 5.5, gain: 0.55 },
      { freq: 2450, q: 6.0, gain: 0.35 },
    ];

    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.32);
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + attackSec);
    ampGain.gain.setValueAtTime(peakGain, sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0004, stopTime);

    for (const f of formants) {
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(f.freq, time);
      bp.Q.setValueAtTime(f.q, time);

      const fGain = this.ctx.createGain();
      fGain.gain.setValueAtTime(f.gain, time);

      sourceBus.connect(bp);
      bp.connect(fGain);
      fGain.connect(ampGain);
    }

    this.routeWithReverbSend(ampGain, reverbSend);

    sawL.start(time);
    sawR.start(time);
    sawL.stop(stopTime + 0.01);
    sawR.stop(stopTime + 0.01);
  }

  private triggerGlide808(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(28, Math.min(freqHz, 320));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.12, durationSec);
    const releaseSec = 0.12;
    const sustainEnd = time + safeDuration;
    const stopTime = sustainEnd + releaseSec;

    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    // Signature 808 punchy pitch glide from ~2.1x down to fundamental
    osc.frequency.setValueAtTime(safeFreq * 2.15, time);
    osc.frequency.exponentialRampToValueAtTime(safeFreq, time + 0.055);

    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.max(220, safeFreq * 4.5), time);
    filter.Q.setValueAtTime(0.8, time);

    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.48);
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + 0.003);
    ampGain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain * 0.72), sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0005, stopTime);

    if (typeof this.ctx.createWaveShaper === "function") {
      const shaper = this.ctx.createWaveShaper();
      shaper.curve = this.getOrCreateSubSaturationCurve();
      shaper.oversample = "2x";
      osc.connect(shaper);
      shaper.connect(filter);
    } else {
      osc.connect(filter);
    }

    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    osc.start(time);
    osc.stop(stopTime + 0.01);
  }

  private triggerFmSlapBass(
    time: number,
    freqHz: number,
    durationSec: number,
    velocity: number,
    reverbSend: number,
  ): void {
    const safeFreq = Math.max(28, Math.min(freqHz, 440));
    const safeVel = Math.max(0.05, Math.min(1, velocity));
    const safeDuration = Math.max(0.06, durationSec);
    const releaseSec = 0.065;
    const sustainEnd = time + safeDuration;
    const stopTime = sustainEnd + releaseSec;

    const carrier = this.ctx.createOscillator();
    carrier.type = "triangle";
    carrier.frequency.setValueAtTime(safeFreq, time);

    // Punchy FM slap transient
    const mod = this.ctx.createOscillator();
    mod.type = "sine";
    mod.frequency.setValueAtTime(safeFreq * 2, time);

    const modGain = this.ctx.createGain();
    modGain.gain.setValueAtTime(safeFreq * (2.6 + safeVel * 2.2), time);
    modGain.gain.exponentialRampToValueAtTime(safeFreq * 0.15, time + 0.055);

    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.setValueAtTime(2.2, time);
    filter.frequency.setValueAtTime(Math.min(3400, safeFreq * 18), time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(280, safeFreq * 3.8), time + 0.09);

    const ampGain = this.ctx.createGain();
    const peakGain = Math.max(0.001, safeVel * 0.46);
    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.linearRampToValueAtTime(peakGain, time + 0.002);
    ampGain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain * 0.55), sustainEnd);
    ampGain.gain.exponentialRampToValueAtTime(0.0005, stopTime);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(filter);
    filter.connect(ampGain);
    this.routeWithReverbSend(ampGain, reverbSend);

    carrier.start(time);
    mod.start(time);
    carrier.stop(stopTime + 0.01);
    mod.stop(stopTime + 0.01);
  }

  /**
   * Starts a polyphonic live-held melodic/bass voice routed through the active output
   * (MixerEngine insert or Master). Sustains naturally until `release()` is called,
   * with a 12-second safety cap so voices can never leak.
   */
  public startLiveMelodicVoice(params: {
    kind: string;
    instrumentId?: string;
    freqHz: number;
    velocity: number;
    reverbSend: number;
  }): { release: () => void } {
    const now = this.ctx.currentTime;
    const safeFreq = Math.max(28, Math.min(4200, Number.isFinite(params.freqHz) ? params.freqHz : 261.63));
    const safeVel = Math.max(0.05, Math.min(1, Number.isFinite(params.velocity) ? params.velocity : 0.8));
    const safeRev = Math.max(0, Math.min(1, Number.isFinite(params.reverbSend) ? params.reverbSend : 0));
    const maxHoldSec = 12;

    const id = params.instrumentId ?? params.kind;
    const isBass = params.kind === "bass";
    const isPad = id === "poly-pad" || id === "choir-pad";
    const isPluck =
      params.kind === "guitar" ||
      id === "clean-guitar" ||
      id === "muted-guitar" ||
      id === "arp-pluck" ||
      id === "fm-marimba" ||
      id === "fm-bell-pluck";

    // Plucky/karplus-strong instruments trigger naturally with a generous sustain tail
    if (isPluck) {
      if (params.kind === "guitar") {
        this.triggerGuitar(now, safeFreq, 1.4, safeVel, safeRev);
      } else {
        this.triggerMelodic(id as InstrumentId, now, safeFreq, 1.1, safeVel, safeRev);
      }
      return { release: () => {} };
    }

    const oscA = this.ctx.createOscillator();
    const oscB = this.ctx.createOscillator();
    const oscBGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    const ampGain = this.ctx.createGain();

    if (isBass) {
      oscA.type = id === "sub-bass" || id === "glide-808" ? "sine" : "sawtooth";
      oscB.type = "triangle";
      oscA.frequency.setValueAtTime(safeFreq, now);
      oscB.frequency.setValueAtTime(safeFreq, now);
      oscB.detune.setValueAtTime(id === "reese-bass" ? 8 : 0, now);
      oscBGain.gain.setValueAtTime(0.35, now);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(Math.min(1600, safeFreq * (4.5 + safeVel * 4)), now);
      filter.Q.setValueAtTime(id === "acid-bass" ? 4.5 : 1.2, now);
    } else if (isPad) {
      oscA.type = "sawtooth";
      oscB.type = "sawtooth";
      oscA.frequency.setValueAtTime(safeFreq, now);
      oscB.frequency.setValueAtTime(safeFreq, now);
      oscA.detune.setValueAtTime(-4.5, now);
      oscB.detune.setValueAtTime(4.5, now);
      oscBGain.gain.setValueAtTime(0.45, now);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(Math.min(3400, safeFreq * 3.8), now);
      filter.Q.setValueAtTime(1.0, now);
    } else if (id === "piano" || id === "electric-piano" || id === "lofi-keys" || id === "organ") {
      oscA.type = "triangle";
      oscB.type = "sine";
      oscA.frequency.setValueAtTime(safeFreq, now);
      oscB.frequency.setValueAtTime(safeFreq * 2, now);
      oscBGain.gain.setValueAtTime(id === "organ" ? 0.45 : 0.2, now);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(Math.min(4800, safeFreq * (4 + safeVel * 4)), now);
      filter.Q.setValueAtTime(0.8, now);
    } else {
      // Lead / Synth / Brass
      oscA.type = "sawtooth";
      oscB.type = "sawtooth";
      oscA.frequency.setValueAtTime(safeFreq, now);
      oscB.frequency.setValueAtTime(safeFreq, now);
      oscA.detune.setValueAtTime(-5, now);
      oscB.detune.setValueAtTime(5, now);
      oscBGain.gain.setValueAtTime(0.45, now);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(Math.min(6200, safeFreq * (4.5 + safeVel * 4)), now);
      filter.Q.setValueAtTime(1.6, now);
    }

    const attackSec = isPad ? 0.08 : 0.004;
    const peakGain = Math.max(0.001, safeVel * (isBass ? 0.42 : 0.24));
    const sustainGain = peakGain * (isBass || isPad ? 0.85 : 0.68);

    ampGain.gain.setValueAtTime(0.0001, now);
    ampGain.gain.linearRampToValueAtTime(peakGain, now + attackSec);
    ampGain.gain.exponentialRampToValueAtTime(Math.max(0.001, sustainGain), now + attackSec + 0.14);

    oscA.connect(filter);
    oscB.connect(oscBGain);
    oscBGain.connect(filter);
    filter.connect(ampGain);
    this.routeWithPitchPan(ampGain, safeFreq, now, safeRev, isBass ? 0 : 0.18);

    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + maxHoldSec);
    oscB.stop(now + maxHoldSec);

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const t = this.ctx.currentTime;
      const releaseSec = isPad ? 0.24 : 0.09;
      try {
        ampGain.gain.cancelScheduledValues(t);
        const currentVal = Math.max(0.0005, ampGain.gain.value || sustainGain);
        ampGain.gain.setValueAtTime(currentVal, t);
        ampGain.gain.exponentialRampToValueAtTime(0.0001, t + releaseSec);
        oscA.stop(t + releaseSec + 0.02);
        oscB.stop(t + releaseSec + 0.02);
      } catch {
        // Ignore already-stopped oscillators
      }
    };

    return { release };
  }
}