import {
  clampMixerTrack,
  createDefaultMixerState,
  MIXER_INSERT_COUNT,
  normalizeMixerState,
  prismBeatLoopLengthToBeats,
} from "@prismdaw/shared";
import type {
  DelayDivision,
  MixerEffectSlot,
  MixerInsert,
  MixerState,
} from "@prismdaw/shared";
import {
  evaluatePrismBeatCurve,
  isVolumeGateMode,
  PRISM_BEAT_MODE_INDEX,
  PRISM_BEAT_PROCESSOR_NAME,
  PRISM_BEAT_WORKLET_URL,
} from "./prismBeatCurve";
import { createReverbImpulseResponse } from "./synthEngine";

interface PluginGraphHandle {
  input: AudioNode;
  output: AudioNode;
  dispose: () => void;
}

interface InsertBusNodes {
  id: number;
  inputGain: GainNode;
  fxInput: GainNode;
  fxOutput: GainNode;
  panner: StereoPannerNode | null;
  faderGain: GainNode;
  analyser: AnalyserNode | null;
  meterBuffer: Float32Array<ArrayBuffer> | null;
  activePlugins: PluginGraphHandle[];
  lastFxSignature: string;
}

export interface MixerEngineOptions {
  /** Enable per-insert AnalyserNodes for live UI peak meters (false on OfflineAudioContext). */
  enableMeters?: boolean;
  /** Optional custom destination node; defaults to ctx.destination. */
  destination?: AudioNode;
  /** Total duration in seconds when rendering on OfflineAudioContext (used by PrismBeat fallback). */
  offlineDurationSec?: number;
}

function delayDivisionToSeconds(division: DelayDivision, bpm: number): number {
  const safeBpm = Number.isFinite(bpm) ? Math.max(40, Math.min(240, bpm)) : 124;
  const quarterSec = 60 / safeBpm;
  let sec = quarterSec * 0.5;
  switch (division) {
    case "1/4":
      sec = quarterSec;
      break;
    case "1/8":
      sec = quarterSec * 0.5;
      break;
    case "1/8D":
      sec = quarterSec * 0.75;
      break;
    case "1/16":
      sec = quarterSec * 0.25;
      break;
  }
  return Math.max(0.01, Math.min(2.0, sec));
}

function buildSoftClipCurve(clipAmount: number): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  const k = 1 + Math.max(0, Math.min(1, clipAmount)) * 8;
  const norm = Math.tanh(k) || 1;
  for (let i = 0; i < samples; i += 1) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * k) / norm;
  }
  return curve;
}

function safeDisconnect(node: AudioNode | null | undefined): void {
  if (!node || typeof node.disconnect !== "function") return;
  try {
    node.disconnect();
  } catch {
    // Ignore already-disconnected node errors
  }
}

function setParamSafe(
  param: AudioParam | undefined,
  value: number,
  time: number,
  isOffline: boolean,
): void {
  if (!param) return;
  if (!isOffline && typeof param.setTargetAtTime === "function") {
    param.setTargetAtTime(value, time, 0.015);
  } else if (typeof param.setValueAtTime === "function") {
    param.setValueAtTime(value, time);
  } else {
    param.value = value;
  }
}

export class MixerEngine {
  private readonly ctx: BaseAudioContext;
  private readonly isOffline: boolean;
  private readonly enableMeters: boolean;
  private readonly offlineDurationSec: number;
  private readonly inserts = new Map<number, InsertBusNodes>();
  private readonly prismBeatWorkletNodes = new Set<AudioWorkletNode>();
  private readonly limiterNodes = new Map<string, DynamicsCompressorNode>();
  private reverbImpulseCache: AudioBuffer | null = null;
  private lastBpm = 124;
  private lastMixerState: MixerState = createDefaultMixerState();
  private isTransportPlaying = false;
  private transportStartAudioTime = 0;
  private workletLoaded = false;
  private workletLoadingPromise: Promise<boolean> | null = null;

  constructor(ctx: BaseAudioContext, options?: MixerEngineOptions) {
    this.ctx = ctx;
    this.isOffline =
      typeof OfflineAudioContext !== "undefined" && ctx instanceof OfflineAudioContext;
    this.enableMeters = options?.enableMeters ?? !this.isOffline;
    this.offlineDurationSec = options?.offlineDurationSec ?? 16;
    this.isTransportPlaying = this.isOffline;

    const destination = options?.destination ?? ctx.destination;

    // 1. Create Master Bus (Insert 0) first so Inserts 1..12 can route into it
    const masterBus = this.createInsertBus(0, destination);
    this.inserts.set(0, masterBus);

    // 2. Create Inserts 1..12 routed into Master inputGain
    for (let id = 1; id <= MIXER_INSERT_COUNT; id += 1) {
      const bus = this.createInsertBus(id, masterBus.inputGain);
      this.inserts.set(id, bus);
    }

    this.applyState(createDefaultMixerState(), this.lastBpm);
  }

  private createInsertBus(id: number, targetDestination: AudioNode): InsertBusNodes {
    const inputGain = this.ctx.createGain();
    const fxInput = this.ctx.createGain();
    const fxOutput = this.ctx.createGain();
    const faderGain = this.ctx.createGain();

    inputGain.gain.value = 1;
    fxInput.gain.value = 1;
    fxOutput.gain.value = 1;
    faderGain.gain.value = 1;

    inputGain.connect(fxInput);
    fxInput.connect(fxOutput);

    let panner: StereoPannerNode | null = null;
    if (typeof this.ctx.createStereoPanner === "function") {
      panner = this.ctx.createStereoPanner();
      panner.pan.value = 0;
      fxOutput.connect(panner);
      panner.connect(faderGain);
    } else {
      fxOutput.connect(faderGain);
    }

    let analyser: AnalyserNode | null = null;
    let meterBuffer: Float32Array<ArrayBuffer> | null = null;
    if (this.enableMeters && typeof this.ctx.createAnalyser === "function") {
      analyser = this.ctx.createAnalyser();
      analyser.fftSize = id === 0 ? 1024 : 256;
      analyser.smoothingTimeConstant = id === 0 ? 0.55 : 0.7;
      meterBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * Float32Array.BYTES_PER_ELEMENT));
      faderGain.connect(analyser);
      analyser.connect(targetDestination);
    } else {
      faderGain.connect(targetDestination);
    }

    return {
      id,
      inputGain,
      fxInput,
      fxOutput,
      panner,
      faderGain,
      analyser,
      meterBuffer,
      activePlugins: [],
      lastFxSignature: "[]",
    };
  }

  public getInsertInput(insertId: number): AudioNode {
    const safeId = clampMixerTrack(insertId);
    return (this.inserts.get(safeId) ?? this.inserts.get(0)!).inputGain;
  }

  public getMasterAnalyser(): AnalyserNode | null {
    return this.inserts.get(0)?.analyser ?? null;
  }

  /**
   * Reads a normalized peak meter level (0..1) for a mixer insert (live AudioContext only).
   */
  public readInsertPeak(insertId: number): number {
    const bus = this.inserts.get(clampMixerTrack(insertId));
    if (!bus?.analyser || !bus.meterBuffer) return 0;
    if (typeof bus.analyser.getFloatTimeDomainData !== "function") return 0;

    bus.analyser.getFloatTimeDomainData(bus.meterBuffer);
    let peak = 0;
    for (let i = 0; i < bus.meterBuffer.length; i += 1) {
      const sample = Math.abs(bus.meterBuffer[i] ?? 0);
      if (sample > peak) peak = sample;
    }
    return Math.max(0, Math.min(1, peak));
  }

  /**
   * Reads the live Gain Reduction (in dB, <= 0) for a Limiter FX slot on an insert.
   * Returns 0 if no active compressor node exists for that slot.
   */
  public readLimiterReductionDb(insertId: number, slotId: string): number {
    const comp = this.limiterNodes.get(`${clampMixerTrack(insertId)}:${slotId}`);
    if (!comp || typeof comp.reduction !== "number" || !Number.isFinite(comp.reduction)) {
      return 0;
    }
    return Math.min(0, comp.reduction);
  }

  public get isPrismBeatWorkletReady(): boolean {
    return this.workletLoaded;
  }

  /**
   * Registers the PrismBeat AudioWorkletProcessor module on this BaseAudioContext.
   * Safe to call multiple times; resolves to `false` if AudioWorklet is unavailable
   * (allowing seamless Volume Gate fallback).
   */
  public async ensurePrismBeatWorklet(): Promise<boolean> {
    if (this.workletLoaded) return true;
    if (this.workletLoadingPromise) return this.workletLoadingPromise;

    if (
      typeof AudioWorkletNode === "undefined" ||
      !this.ctx.audioWorklet ||
      typeof this.ctx.audioWorklet.addModule !== "function"
    ) {
      return false;
    }

    this.workletLoadingPromise = this.ctx.audioWorklet
      .addModule(PRISM_BEAT_WORKLET_URL)
      .then(() => {
        this.workletLoaded = true;
        // Re-apply current mixer state so any active PrismBeat slot upgrades from fallback
        this.applyState(this.lastMixerState, this.lastBpm);
        return true;
      })
      .catch(() => {
        return false;
      });

    return this.workletLoadingPromise;
  }

  /**
   * Syncs transport playback state and optional beat-1 phase reset to all active PrismBeat nodes.
   */
  public setTransportState(isPlaying: boolean, resetPhase = false): void {
    this.isTransportPlaying = isPlaying;
    const now = typeof this.ctx.currentTime === "number" ? this.ctx.currentTime : 0;
    if (resetPhase) {
      this.transportStartAudioTime = now;
    }

    for (const node of this.prismBeatWorkletNodes) {
      const playingParam = node.parameters.get("isPlaying");
      if (playingParam && typeof playingParam.setValueAtTime === "function") {
        playingParam.setValueAtTime(isPlaying ? 1 : 0, now);
      }
      if (resetPhase) {
        try {
          node.port.postMessage({ type: "reset" });
        } catch {
          // Ignore closed worklet ports
        }
      }
    }
  }

  public applyState(rawMixer: MixerState | null | undefined, bpm = this.lastBpm): void {
    const mixer = normalizeMixerState(rawMixer);
    this.lastMixerState = mixer;
    const safeBpm = Number.isFinite(bpm) ? Math.max(40, Math.min(240, bpm)) : 124;
    this.lastBpm = safeBpm;
    const now = typeof this.ctx.currentTime === "number" ? this.ctx.currentTime : 0;

    // Determine if any non-master insert (1..12) is soloed
    let anyInsertSoloed = false;
    for (let id = 1; id <= MIXER_INSERT_COUNT; id += 1) {
      if (mixer.inserts[id]?.solo) {
        anyInsertSoloed = true;
        break;
      }
    }

    let anyPrismBeatEnabled = false;

    for (let id = 0; id <= MIXER_INSERT_COUNT; id += 1) {
      const insertState = mixer.inserts[id];
      const bus = this.inserts.get(id);
      if (!insertState || !bus) continue;

      const isAudible =
        id === 0
          ? !insertState.muted
          : !insertState.muted && (!anyInsertSoloed || insertState.solo);

      const targetGain = isAudible ? insertState.volume : 0;
      setParamSafe(bus.faderGain.gain, targetGain, now, this.isOffline);
      if (bus.panner) {
        setParamSafe(bus.panner.pan, insertState.pan, now, this.isOffline);
      }

      const enabledEffects = insertState.effects.filter((fx) => fx.enabled);
      const hasBpmSyncedFx = enabledEffects.some(
        (fx) => fx.type === "delay" || fx.type === "prismbeat",
      );
      const hasPrismBeat = enabledEffects.some((fx) => fx.type === "prismbeat");
      if (hasPrismBeat) {
        anyPrismBeatEnabled = true;
      }

      const fxSignature = JSON.stringify({
        effects: enabledEffects,
        bpm: hasBpmSyncedFx ? Math.round(safeBpm * 10) : 0,
        worklet: hasPrismBeat ? this.workletLoaded : false,
      });

      if (fxSignature !== bus.lastFxSignature) {
        this.rebuildInsertFxChain(bus, enabledEffects, safeBpm, now);
        bus.lastFxSignature = fxSignature;
      }
    }

    if (anyPrismBeatEnabled && !this.isOffline && !this.workletLoaded && !this.workletLoadingPromise) {
      void this.ensurePrismBeatWorklet();
    }
  }

  private rebuildInsertFxChain(
    bus: InsertBusNodes,
    enabledEffects: readonly MixerEffectSlot[],
    bpm: number,
    now: number,
  ): void {
    safeDisconnect(bus.fxInput);
    for (const plugin of bus.activePlugins) {
      plugin.dispose();
    }
    bus.activePlugins = [];

    if (enabledEffects.length === 0) {
      bus.fxInput.connect(bus.fxOutput);
      return;
    }

    let currentNode: AudioNode = bus.fxInput;
    for (const slot of enabledEffects) {
      const built = this.createPluginGraph(bus.id, slot, bpm, now);
      if (!built) continue;
      currentNode.connect(built.input);
      currentNode = built.output;
      bus.activePlugins.push(built);
    }
    currentNode.connect(bus.fxOutput);
  }

  private getReverbImpulse(): AudioBuffer {
    if (!this.reverbImpulseCache) {
      this.reverbImpulseCache = createReverbImpulseResponse(this.ctx, 2.0, 2.6, 0.018);
    }
    return this.reverbImpulseCache;
  }

  private createPluginGraph(
    insertId: number,
    slot: MixerEffectSlot,
    bpm: number,
    now: number,
  ): PluginGraphHandle | null {
    switch (slot.type) {
      case "eq": {
        if (typeof this.ctx.createBiquadFilter !== "function") return null;
        const low = this.ctx.createBiquadFilter();
        low.type = "lowshelf";
        low.frequency.setValueAtTime(100, now);
        low.gain.setValueAtTime(slot.params.lowGainDb, now);

        const mid = this.ctx.createBiquadFilter();
        mid.type = "peaking";
        mid.frequency.setValueAtTime(slot.params.midFreqHz, now);
        mid.Q.setValueAtTime(1.1, now);
        mid.gain.setValueAtTime(slot.params.midGainDb, now);

        const high = this.ctx.createBiquadFilter();
        high.type = "highshelf";
        high.frequency.setValueAtTime(8000, now);
        high.gain.setValueAtTime(slot.params.highGainDb, now);

        low.connect(mid);
        mid.connect(high);

        return {
          input: low,
          output: high,
          dispose: () => {
            safeDisconnect(low);
            safeDisconnect(mid);
            safeDisconnect(high);
          },
        };
      }

      case "limiter": {
        if (typeof this.ctx.createDynamicsCompressor !== "function") return null;
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.setValueAtTime(slot.params.thresholdDb, now);
        comp.ratio.setValueAtTime(slot.params.ratio, now);
        comp.attack.setValueAtTime(0.004, now);
        comp.release.setValueAtTime(slot.params.releaseSec, now);
        comp.knee.setValueAtTime(6, now);

        const makeup = this.ctx.createGain();
        const linearMakeup = Math.pow(10, slot.params.makeupGainDb / 20);
        makeup.gain.setValueAtTime(linearMakeup, now);

        comp.connect(makeup);
        const limiterKey = `${insertId}:${slot.id}`;
        this.limiterNodes.set(limiterKey, comp);

        return {
          input: comp,
          output: makeup,
          dispose: () => {
            if (this.limiterNodes.get(limiterKey) === comp) {
              this.limiterNodes.delete(limiterKey);
            }
            safeDisconnect(comp);
            safeDisconnect(makeup);
          },
        };
      }

      case "delay": {
        if (typeof this.ctx.createDelay !== "function") return null;
        const input = this.ctx.createGain();
        const output = this.ctx.createGain();
        const dryGain = this.ctx.createGain();
        const wetGain = this.ctx.createGain();
        const delay = this.ctx.createDelay(2.2);
        const feedbackGain = this.ctx.createGain();

        const delaySec = delayDivisionToSeconds(slot.params.division, bpm);
        delay.delayTime.setValueAtTime(delaySec, now);
        feedbackGain.gain.setValueAtTime(slot.params.feedback, now);
        dryGain.gain.setValueAtTime(1 - slot.params.mix * 0.5, now);
        wetGain.gain.setValueAtTime(slot.params.mix, now);

        input.connect(dryGain);
        dryGain.connect(output);

        let toneFilter: BiquadFilterNode | null = null;
        if (typeof this.ctx.createBiquadFilter === "function") {
          toneFilter = this.ctx.createBiquadFilter();
          toneFilter.type = "lowpass";
          toneFilter.frequency.setValueAtTime(slot.params.toneHz, now);
          input.connect(delay);
          delay.connect(toneFilter);
          toneFilter.connect(feedbackGain);
          feedbackGain.connect(delay);
          toneFilter.connect(wetGain);
        } else {
          input.connect(delay);
          delay.connect(feedbackGain);
          feedbackGain.connect(delay);
          delay.connect(wetGain);
        }
        wetGain.connect(output);

        return {
          input,
          output,
          dispose: () => {
            safeDisconnect(input);
            safeDisconnect(dryGain);
            safeDisconnect(delay);
            safeDisconnect(toneFilter);
            safeDisconnect(feedbackGain);
            safeDisconnect(wetGain);
            safeDisconnect(output);
          },
        };
      }

      case "reverb": {
        if (typeof this.ctx.createConvolver !== "function") return null;
        const input = this.ctx.createGain();
        const output = this.ctx.createGain();
        const dryGain = this.ctx.createGain();
        const wetGain = this.ctx.createGain();
        const convolver = this.ctx.createConvolver();
        convolver.buffer = this.getReverbImpulse();

        dryGain.gain.setValueAtTime(1 - slot.params.mix * 0.45, now);
        wetGain.gain.setValueAtTime(slot.params.mix, now);

        input.connect(dryGain);
        dryGain.connect(output);

        let lowCut: BiquadFilterNode | null = null;
        if (typeof this.ctx.createBiquadFilter === "function") {
          lowCut = this.ctx.createBiquadFilter();
          lowCut.type = "highpass";
          lowCut.frequency.setValueAtTime(slot.params.lowCutHz, now);
          lowCut.Q.setValueAtTime(0.7, now);
          input.connect(lowCut);
          lowCut.connect(convolver);
        } else {
          input.connect(convolver);
        }

        convolver.connect(wetGain);
        wetGain.connect(output);

        return {
          input,
          output,
          dispose: () => {
            safeDisconnect(input);
            safeDisconnect(dryGain);
            safeDisconnect(lowCut);
            safeDisconnect(convolver);
            safeDisconnect(wetGain);
            safeDisconnect(output);
          },
        };
      }

      case "softclipper": {
        if (typeof this.ctx.createWaveShaper !== "function") return null;
        const driveGain = this.ctx.createGain();
        const shaper = this.ctx.createWaveShaper();
        const trimGain = this.ctx.createGain();

        driveGain.gain.setValueAtTime(slot.params.drive, now);
        shaper.curve = buildSoftClipCurve(slot.params.clipAmount);
        shaper.oversample = "2x";
        trimGain.gain.setValueAtTime(slot.params.outputGain, now);

        driveGain.connect(shaper);
        shaper.connect(trimGain);

        return {
          input: driveGain,
          output: trimGain,
          dispose: () => {
            safeDisconnect(driveGain);
            safeDisconnect(shaper);
            safeDisconnect(trimGain);
          },
        };
      }

      case "prismbeat": {
        const input = this.ctx.createGain();
        const output = this.ctx.createGain();
        const dryGain = this.ctx.createGain();
        const wetGain = this.ctx.createGain();

        const mix = Math.max(0, Math.min(1, slot.params.mix));
        dryGain.gain.setValueAtTime(1 - mix, now);
        wetGain.gain.setValueAtTime(mix, now);

        input.connect(dryGain);
        dryGain.connect(output);

        const loopBeats = prismBeatLoopLengthToBeats(slot.params.loopLength);

        if (this.workletLoaded && typeof AudioWorkletNode !== "undefined") {
          try {
            const workletNode = new AudioWorkletNode(this.ctx, PRISM_BEAT_PROCESSOR_NAME, {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              outputChannelCount: [2],
            });

            const bpmParam = workletNode.parameters.get("bpm");
            const isPlayingParam = workletNode.parameters.get("isPlaying");
            const modeParam = workletNode.parameters.get("mode");
            const loopBeatsParam = workletNode.parameters.get("loopBeats");
            const smoothParam = workletNode.parameters.get("smooth");

            bpmParam?.setValueAtTime(bpm, now);
            isPlayingParam?.setValueAtTime(this.isOffline || this.isTransportPlaying ? 1 : 0, now);
            modeParam?.setValueAtTime(PRISM_BEAT_MODE_INDEX[slot.params.mode] ?? 0, now);
            loopBeatsParam?.setValueAtTime(loopBeats, now);
            smoothParam?.setValueAtTime(slot.params.smooth, now);

            input.connect(workletNode);
            workletNode.connect(wetGain);
            wetGain.connect(output);

            this.prismBeatWorkletNodes.add(workletNode);

            return {
              input,
              output,
              dispose: () => {
                this.prismBeatWorkletNodes.delete(workletNode);
                safeDisconnect(input);
                safeDisconnect(dryGain);
                safeDisconnect(workletNode);
                safeDisconnect(wetGain);
                safeDisconnect(output);
              },
            };
          } catch {
            // Fall through cleanly to Volume Gate fallback if AudioWorkletNode creation fails
          }
        }

        // Graceful fallback when AudioWorklet is unavailable: Volume Gate envelope on GainNode
        const gateGain = this.ctx.createGain();
        gateGain.gain.setValueAtTime(1, now);
        input.connect(gateGain);
        gateGain.connect(wetGain);
        wetGain.connect(output);

        let intervalId: ReturnType<typeof setInterval> | null = null;
        if (isVolumeGateMode(slot.params.mode)) {
          const loopSec = (60 / bpm) * loopBeats;
          if (this.isOffline) {
            const stepSec = (60 / bpm) / 8; // 1/32nd-note automation resolution
            for (let t = 0; t <= this.offlineDurationSec; t += stepSec) {
              const phase = (t % loopSec) / loopSec;
              const val = evaluatePrismBeatCurve(slot.params.mode, phase, slot.params.loopLength);
              gateGain.gain.setValueAtTime(val, t);
            }
          } else if (typeof setInterval === "function") {
            const smoothTau = 0.004 + slot.params.smooth * 0.025;
            intervalId = setInterval(() => {
              const tNow = typeof this.ctx.currentTime === "number" ? this.ctx.currentTime : 0;
              if (!this.isTransportPlaying) {
                setParamSafe(gateGain.gain, 1, tNow, false);
                return;
              }
              const elapsed = Math.max(0, tNow - this.transportStartAudioTime);
              const phase = (elapsed % loopSec) / loopSec;
              const val = evaluatePrismBeatCurve(slot.params.mode, phase, slot.params.loopLength);
              if (typeof gateGain.gain.setTargetAtTime === "function") {
                gateGain.gain.setTargetAtTime(val, tNow, smoothTau);
              } else {
                gateGain.gain.value = val;
              }
            }, 25);
          }
        }

        return {
          input,
          output,
          dispose: () => {
            if (intervalId !== null) {
              clearInterval(intervalId);
            }
            safeDisconnect(input);
            safeDisconnect(dryGain);
            safeDisconnect(gateGain);
            safeDisconnect(wetGain);
            safeDisconnect(output);
          },
        };
      }
    }
  }

  public dispose(): void {
    for (const bus of this.inserts.values()) {
      for (const plugin of bus.activePlugins) {
        plugin.dispose();
      }
      bus.activePlugins = [];
      safeDisconnect(bus.inputGain);
      safeDisconnect(bus.fxInput);
      safeDisconnect(bus.fxOutput);
      safeDisconnect(bus.panner);
      safeDisconnect(bus.faderGain);
      safeDisconnect(bus.analyser);
    }
    this.inserts.clear();
  }
}

export function getInsertEffectiveGain(
  mixer: MixerState,
  insertId: number,
): number {
  const safeId = clampMixerTrack(insertId);
  const insert = mixer.inserts[safeId];
  if (!insert) return 0;
  if (safeId === 0) return insert.muted ? 0 : insert.volume;

  let anySolo = false;
  for (let i = 1; i <= MIXER_INSERT_COUNT; i += 1) {
    if (mixer.inserts[i]?.solo) {
      anySolo = true;
      break;
    }
  }
  if (insert.muted) return 0;
  if (anySolo && !insert.solo) return 0;
  return insert.volume;
}

export type MixerInsertRef = MixerInsert;
