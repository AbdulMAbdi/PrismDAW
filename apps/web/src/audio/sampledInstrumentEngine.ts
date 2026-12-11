import {
  CacheStorage,
  DrumMachine,
  Soundfont,
  SplendidGrandPiano,
  type Storage,
} from "smplr";
import type { SampledInstrumentId } from "@prismdaw/shared";

export type SampledInstrumentLoadStatus = "idle" | "loading" | "ready" | "error";

export type SampledInstrumentDescriptor =
  | { type: "piano" }
  | { type: "soundfont"; instrument: string }
  | { type: "drum"; machine: string; note: string };

export const SAMPLED_INSTRUMENT_CONFIGS: Readonly<
  Record<SampledInstrumentId, SampledInstrumentDescriptor>
> = {
  "sampled-grand-piano": { type: "piano" },
  "sampled-rhodes-ep": { type: "soundfont", instrument: "electric_piano_1" },
  "sampled-wurlitzer-ep": { type: "soundfont", instrument: "electric_piano_2" },
  "sampled-warm-strings": { type: "soundfont", instrument: "string_ensemble_1" },
  "sampled-solo-cello": { type: "soundfont", instrument: "cello" },
  "sampled-brass-section": { type: "soundfont", instrument: "brass_section" },
  "sampled-flute": { type: "soundfont", instrument: "flute" },
  "sampled-acoustic-steel": { type: "soundfont", instrument: "acoustic_guitar_steel" },
  "sampled-jazz-guitar": { type: "soundfont", instrument: "electric_guitar_jazz" },
  "sampled-harp": { type: "soundfont", instrument: "orchestral_harp" },
  "sampled-kick-808": { type: "drum", machine: "TR-808", note: "kick" },
  "sampled-snare-808": { type: "drum", machine: "TR-808", note: "snare" },
  "sampled-hat-808": { type: "drum", machine: "TR-808", note: "hihat" },
  "sampled-clap-808": { type: "drum", machine: "TR-808", note: "clap" },
};

export interface SmplrInstanceLike {
  ready?: Promise<unknown>;
  load?: Promise<unknown>;
  start: (event: {
    note: string | number;
    time?: number;
    duration?: number;
    velocity?: number;
  }) => unknown;
  stop?: () => void;
  dispose?: () => void;
  disconnect?: () => void;
}

export interface SampledInstrumentFactories {
  createPiano: (
    ctx: BaseAudioContext,
    options: { destination: AudioNode; storage?: Storage },
  ) => SmplrInstanceLike;
  createSoundfont: (
    ctx: BaseAudioContext,
    options: { instrument: string; destination: AudioNode; storage?: Storage },
  ) => SmplrInstanceLike;
  createDrumMachine: (
    ctx: BaseAudioContext,
    options: { instrument: string; destination: AudioNode; storage?: Storage },
  ) => SmplrInstanceLike;
  createStorage?: () => Storage | undefined;
}

const DEFAULT_FACTORIES: SampledInstrumentFactories = {
  createPiano: (ctx, options) => SplendidGrandPiano(ctx, options),
  createSoundfont: (ctx, options) => Soundfont(ctx, options),
  createDrumMachine: (ctx, options) => DrumMachine(ctx, options),
  createStorage: () => {
    try {
      if (typeof caches !== "undefined") {
        return CacheStorage("prism-smplr-v1");
      }
    } catch {
      // Cache API unavailable (e.g. private browsing or restricted iframe)
    }
    return undefined;
  },
};

let sharedBrowserStorage: Storage | undefined | null = null;

function getSharedBrowserStorage(
  createStorage?: () => Storage | undefined,
): Storage | undefined {
  if (createStorage && createStorage !== DEFAULT_FACTORIES.createStorage) {
    return createStorage();
  }
  if (sharedBrowserStorage === null) {
    sharedBrowserStorage = DEFAULT_FACTORIES.createStorage?.() ?? undefined;
  }
  return sharedBrowserStorage;
}

interface CachedSampledEntry {
  key: string;
  instrumentId: string;
  descriptor: SampledInstrumentDescriptor;
  destination: AudioNode;
  instance: SmplrInstanceLike;
  busInput: AudioNode;
  reverbSendGain: GainNode | null;
  status: SampledInstrumentLoadStatus;
  readyPromise: Promise<boolean>;
  disposed: boolean;
}

export interface SampledInstrumentEngineOptions {
  reverbConvolver?: AudioNode | null;
  factories?: SampledInstrumentFactories;
}

export function getSampledInstrumentDescriptor(
  instrumentId: string | undefined,
): SampledInstrumentDescriptor | undefined {
  if (!instrumentId) return undefined;
  return (SAMPLED_INSTRUMENT_CONFIGS as Record<string, SampledInstrumentDescriptor | undefined>)[
    instrumentId
  ];
}

export class SampledInstrumentEngine {
  private readonly ctx: BaseAudioContext;
  private readonly reverbConvolver: AudioNode | null;
  private readonly factories: SampledInstrumentFactories;
  private readonly storage: Storage | undefined;
  private readonly destIds = new WeakMap<AudioNode, number>();
  private nextDestId = 1;
  private readonly entries = new Map<string, CachedSampledEntry>();
  private readonly statusByInstrument = new Map<string, SampledInstrumentLoadStatus>();
  private readonly listeners = new Set<() => void>();

  constructor(ctx: BaseAudioContext, options?: SampledInstrumentEngineOptions) {
    this.ctx = ctx;
    this.reverbConvolver = options?.reverbConvolver ?? null;
    this.factories = options?.factories ?? DEFAULT_FACTORIES;
    this.storage = getSharedBrowserStorage(this.factories.createStorage);
  }

  private getDestKey(destination: AudioNode): number {
    let id = this.destIds.get(destination);
    if (!id) {
      id = this.nextDestId++;
      this.destIds.set(destination, id);
    }
    return id;
  }

  private buildCacheKey(instrumentId: string, destination: AudioNode): string {
    return `${instrumentId}@${this.getDestKey(destination)}`;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Never allow a UI subscriber error to break audio scheduling
      }
    }
  }

  getStatus(instrumentId: string): SampledInstrumentLoadStatus {
    return this.statusByInstrument.get(instrumentId) ?? "idle";
  }

  getAllStatuses(): Record<string, SampledInstrumentLoadStatus> {
    const result: Record<string, SampledInstrumentLoadStatus> = {};
    for (const [id, status] of this.statusByInstrument.entries()) {
      result[id] = status;
    }
    return result;
  }

  private recomputeInstrumentStatus(instrumentId: string): void {
    let hasLoading = false;
    let hasReady = false;
    let hasError = false;

    for (const entry of this.entries.values()) {
      if (entry.instrumentId !== instrumentId || entry.disposed) continue;
      if (entry.status === "ready") hasReady = true;
      else if (entry.status === "loading") hasLoading = true;
      else if (entry.status === "error") hasError = true;
    }

    const next: SampledInstrumentLoadStatus = hasLoading
      ? "loading"
      : hasReady
        ? "ready"
        : hasError
          ? "error"
          : "idle";

    if (this.statusByInstrument.get(instrumentId) !== next) {
      this.statusByInstrument.set(instrumentId, next);
      this.notify();
    }
  }

  private getOrCreateEntry(
    instrumentId: string,
    destination: AudioNode,
  ): CachedSampledEntry | null {
    const descriptor = getSampledInstrumentDescriptor(instrumentId);
    if (!descriptor) return null;

    const key = this.buildCacheKey(instrumentId, destination);
    const existing = this.entries.get(key);
    if (existing && !existing.disposed && existing.status !== "error") {
      return existing;
    }

    // If a previous attempt failed, clean it up before retrying
    if (existing) {
      this.disposeEntry(existing);
      this.entries.delete(key);
    }

    let busInput: AudioNode = destination;
    let reverbSendGain: GainNode | null = null;

    if (typeof this.ctx.createGain === "function") {
      const busGain = this.ctx.createGain();
      busGain.gain.value = 1;
      busGain.connect(destination);
      busInput = busGain;

      if (this.reverbConvolver) {
        reverbSendGain = this.ctx.createGain();
        reverbSendGain.gain.value = 0;
        busGain.connect(reverbSendGain);
        reverbSendGain.connect(this.reverbConvolver);
      }
    }

    let instance: SmplrInstanceLike;
    try {
      if (descriptor.type === "piano") {
        instance = this.factories.createPiano(this.ctx, {
          destination: busInput,
          ...(this.storage ? { storage: this.storage } : {}),
        });
      } else if (descriptor.type === "soundfont") {
        instance = this.factories.createSoundfont(this.ctx, {
          instrument: descriptor.instrument,
          destination: busInput,
          ...(this.storage ? { storage: this.storage } : {}),
        });
      } else {
        instance = this.factories.createDrumMachine(this.ctx, {
          instrument: descriptor.machine,
          destination: busInput,
          ...(this.storage ? { storage: this.storage } : {}),
        });
      }
    } catch {
      this.statusByInstrument.set(instrumentId, "error");
      this.notify();
      return null;
    }

    const entry: CachedSampledEntry = {
      key,
      instrumentId,
      descriptor,
      destination,
      instance,
      busInput,
      reverbSendGain,
      status: "loading",
      readyPromise: Promise.resolve(false),
      disposed: false,
    };

    const rawLoadPromise = instance.ready ?? instance.load ?? Promise.resolve();
    entry.readyPromise = Promise.resolve(rawLoadPromise)
      .then(() => {
        if (entry.disposed) return false;
        entry.status = "ready";
        this.recomputeInstrumentStatus(instrumentId);
        return true;
      })
      .catch(() => {
        if (entry.disposed) return false;
        entry.status = "error";
        this.recomputeInstrumentStatus(instrumentId);
        return false;
      });

    this.entries.set(key, entry);
    this.recomputeInstrumentStatus(instrumentId);
    return entry;
  }

  /**
   * Begins loading (or returns the in-flight/cached promise for) a sampled instrument
   * routed to `destination`. Resolves to `true` when ready, or `false` on error.
   */
  async preload(instrumentId: string, destination: AudioNode): Promise<boolean> {
    const entry = this.getOrCreateEntry(instrumentId, destination);
    if (!entry) return false;
    return entry.readyPromise;
  }

  private applyReverbSend(entry: CachedSampledEntry, reverbSend: number, time: number): void {
    if (!entry.reverbSendGain) return;
    const clamped = Number.isFinite(reverbSend) ? Math.max(0, Math.min(1, reverbSend)) : 0;
    const gainVal = clamped * 0.45;
    if (typeof entry.reverbSendGain.gain.setValueAtTime === "function") {
      entry.reverbSendGain.gain.setValueAtTime(gainVal, Math.max(0, time));
    } else {
      entry.reverbSendGain.gain.value = gainVal;
    }
  }

  /**
   * Schedules a melodic sampled note. If the instrument is not loaded yet, kicks off
   * background loading without blocking or throwing.
   */
  triggerNote(
    instrumentId: string,
    destination: AudioNode,
    time: number,
    midi: number,
    durationSec = 0.4,
    velocity = 0.85,
    reverbSend = 0,
  ): boolean {
    const safeVel = Number.isFinite(velocity) ? Math.max(0, Math.min(1, velocity)) : 0.85;
    if (safeVel <= 0) return false;

    const entry = this.getOrCreateEntry(instrumentId, destination);
    if (!entry || entry.status !== "ready" || entry.disposed) {
      return false;
    }

    const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
    const safeDuration = Number.isFinite(durationSec) ? Math.max(0.04, durationSec) : 0.4;
    const safeMidi = Number.isFinite(midi) ? Math.max(21, Math.min(108, Math.round(midi))) : 60;
    const midiVelocity = Math.max(1, Math.min(127, Math.round(safeVel * 112)));

    this.applyReverbSend(entry, reverbSend, safeTime);

    try {
      entry.instance.start({
        note: safeMidi,
        time: safeTime,
        duration: safeDuration,
        velocity: midiVelocity,
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Starts a polyphonic live-held sampled note (sustaining until `release()` is called).
   * Returns a release handle or `null` if the sample is still loading.
   */
  startLiveNote(
    instrumentId: string,
    destination: AudioNode,
    time: number,
    midi: number,
    velocity = 0.85,
    reverbSend = 0,
  ): { release: () => void } | null {
    const safeVel = Number.isFinite(velocity) ? Math.max(0, Math.min(1, velocity)) : 0.85;
    if (safeVel <= 0) return null;

    const entry = this.getOrCreateEntry(instrumentId, destination);
    if (!entry || entry.status !== "ready" || entry.disposed) {
      return null;
    }

    const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
    const safeMidi = Number.isFinite(midi) ? Math.max(21, Math.min(108, Math.round(midi))) : 60;
    const midiVelocity = Math.max(1, Math.min(127, Math.round(safeVel * 112)));

    this.applyReverbSend(entry, reverbSend, safeTime);

    try {
      const handle = entry.instance.start({
        note: safeMidi,
        time: safeTime,
        velocity: midiVelocity,
      }) as { stop?: (t?: number) => void } | ((t?: number) => void) | undefined;

      let released = false;
      return {
        release: () => {
          if (released) return;
          released = true;
          try {
            if (typeof handle === "function") {
              handle(this.ctx.currentTime);
            } else if (handle && typeof handle.stop === "function") {
              handle.stop(this.ctx.currentTime);
            }
          } catch {
            // Ignore already-stopped handles
          }
        },
      };
    } catch {
      return null;
    }
  }

  /**
   * Schedules a sampled percussion one-shot hit (e.g., TR-808 kick/snare/hat/clap).
   */
  triggerDrumHit(
    instrumentId: string,
    destination: AudioNode,
    time: number,
    velocity = 0.85,
    reverbSend = 0,
  ): boolean {
    const safeVel = Number.isFinite(velocity) ? Math.max(0, Math.min(1, velocity)) : 0.85;
    if (safeVel <= 0) return false;

    const entry = this.getOrCreateEntry(instrumentId, destination);
    if (!entry || entry.status !== "ready" || entry.disposed) {
      return false;
    }
    if (entry.descriptor.type !== "drum") return false;

    const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
    const midiVelocity = Math.max(1, Math.min(127, Math.round(safeVel * 118)));

    this.applyReverbSend(entry, reverbSend, safeTime);

    try {
      entry.instance.start({
        note: entry.descriptor.note,
        time: safeTime,
        velocity: midiVelocity,
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Stops any sounding voices across all cached sampled instruments.
   */
  stopAll(): void {
    for (const entry of this.entries.values()) {
      if (entry.disposed) continue;
      try {
        entry.instance.stop?.();
      } catch {
        // Ignore stop errors on unready instances
      }
    }
  }

  private disposeEntry(entry: CachedSampledEntry): void {
    if (entry.disposed) return;
    entry.disposed = true;
    try {
      entry.instance.stop?.();
    } catch {
      // Ignore
    }
    try {
      if (typeof entry.instance.dispose === "function") {
        entry.instance.dispose();
      } else {
        entry.instance.disconnect?.();
      }
    } catch {
      // Ignore
    }
    try {
      if (entry.busInput !== entry.destination && typeof entry.busInput.disconnect === "function") {
        entry.busInput.disconnect();
      }
      entry.reverbSendGain?.disconnect();
    } catch {
      // Ignore
    }
  }

  disposeInstrument(instrumentId: string, destination: AudioNode): void {
    const key = this.buildCacheKey(instrumentId, destination);
    const entry = this.entries.get(key);
    if (!entry) return;
    this.disposeEntry(entry);
    this.entries.delete(key);
    this.recomputeInstrumentStatus(instrumentId);
  }

  /**
   * Disposes cached instruments that are no longer referenced by any active channel/route.
   */
  pruneUnused(
    activeRoutes: ReadonlyArray<{ instrumentId: string; destination: AudioNode }>,
  ): void {
    const keepKeys = new Set(
      activeRoutes.map((route) => this.buildCacheKey(route.instrumentId, route.destination)),
    );
    const touchedIds = new Set<string>();

    for (const [key, entry] of this.entries.entries()) {
      if (!keepKeys.has(key)) {
        this.disposeEntry(entry);
        this.entries.delete(key);
        touchedIds.add(entry.instrumentId);
      }
    }

    for (const id of touchedIds) {
      this.recomputeInstrumentStatus(id);
    }
  }

  disposeAll(): void {
    const touchedIds = new Set<string>();
    for (const entry of this.entries.values()) {
      this.disposeEntry(entry);
      touchedIds.add(entry.instrumentId);
    }
    this.entries.clear();
    for (const id of touchedIds) {
      this.statusByInstrument.set(id, "idle");
    }
    if (touchedIds.size > 0) {
      this.notify();
    }
  }

  get activeInstanceCount(): number {
    return this.entries.size;
  }
}
