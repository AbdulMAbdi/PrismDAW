import {
  normalizePianoNoteTiming,
  PIANO_ROLL_MAX_MIDI,
  PIANO_ROLL_MIN_MIDI,
  roundStep,
} from "@prismdaw/shared";

export type ParsedMidiEvent =
  | { type: "noteOn"; note: number; velocity: number }
  | { type: "noteOff"; note: number }
  | { type: "sustain"; active: boolean };

/**
 * Parses raw Web MIDI API byte arrays into normalized Prism live-input events.
 * - 0x90 (144–159) velocity > 0  -> noteOn
 * - 0x80 (128–143) or 0x90 vel 0 -> noteOff
 * - 0xB0 (176–191) CC 64         -> sustain (>= 64 held, < 64 released)
 */
export function parseRawMidiMessage(
  data: Uint8Array | readonly number[] | null | undefined,
): ParsedMidiEvent | null {
  if (!data || data.length < 2) return null;

  const status = data[0] ?? 0;
  const command = status & 0xf0;
  const data1 = (data[1] ?? 0) & 0x7f;
  const data2 = (data[2] ?? 0) & 0x7f;

  if (command === 0x90) {
    if (data2 > 0) {
      return { type: "noteOn", note: data1, velocity: data2 / 127 };
    }
    return { type: "noteOff", note: data1 };
  }

  if (command === 0x80) {
    return { type: "noteOff", note: data1 };
  }

  if (command === 0xb0 && data1 === 64) {
    return { type: "sustain", active: data2 >= 64 };
  }

  return null;
}

/**
 * Tracks CC 64 sustain pedal state so released keys stay held until the pedal lifts.
 */
export class SustainPedalTracker {
  private sustainActive = false;
  private readonly heldKeys = new Set<number>();
  private readonly sustainedNotes = new Set<number>();

  get isSustainActive(): boolean {
    return this.sustainActive;
  }

  onNoteOn(midiNote: number): void {
    this.heldKeys.add(midiNote);
    this.sustainedNotes.delete(midiNote);
  }

  /**
   * Returns `true` if the note should release immediately, or `false` if deferred by sustain.
   */
  onNoteOff(midiNote: number): boolean {
    this.heldKeys.delete(midiNote);
    if (this.sustainActive) {
      this.sustainedNotes.add(midiNote);
      return false;
    }
    return true;
  }

  /**
   * Updates sustain pedal state. When lifted (`false`), returns all deferred MIDI notes to release.
   */
  onSustainChange(active: boolean): number[] {
    this.sustainActive = active;
    if (active) return [];
    const toRelease = Array.from(this.sustainedNotes).filter((n) => !this.heldKeys.has(n));
    this.sustainedNotes.clear();
    return toRelease;
  }

  reset(): number[] {
    const all = Array.from(new Set([...this.heldKeys, ...this.sustainedNotes]));
    this.sustainActive = false;
    this.heldKeys.clear();
    this.sustainedNotes.clear();
    return all;
  }
}

export const LIVE_MIN_OCTAVE = 2; // C2 = MIDI 36
export const LIVE_MAX_OCTAVE = 6; // C6 = MIDI 84 (upper row reaches C7 = MIDI 96)

export function clampLiveOctave(octave: number): number {
  if (!Number.isFinite(octave)) return 3;
  return Math.max(LIVE_MIN_OCTAVE, Math.min(LIVE_MAX_OCTAVE, Math.round(octave)));
}

/**
 * Standard 2-row FL Studio chromatic QWERTY layout:
 * - Lower octave (base):   Z S X D C V G B H N J M (C..B)
 * - Upper octave (base+1): Q 2 W 3 E R 5 T 6 Y 7 U I (C..C+2)
 */
export const QWERTY_KEY_SEMITONE_MAP: Readonly<Record<string, number>> = {
  z: 0,
  s: 1,
  x: 2,
  d: 3,
  c: 4,
  v: 5,
  g: 6,
  b: 7,
  h: 8,
  n: 9,
  j: 10,
  m: 11,
  q: 12,
  "2": 13,
  w: 14,
  "3": 15,
  e: 16,
  r: 17,
  "5": 18,
  t: 19,
  "6": 20,
  y: 21,
  "7": 22,
  u: 23,
  i: 24,
};

/**
 * Maps a QWERTY key string and base octave (2..6) to a clamped MIDI note in [36, 96] (C2–C7).
 * Returns null if the key is not mapped to a chromatic pitch.
 */
export function mapQwertyKeyToMidi(key: string, baseOctave: number): number | null {
  const normalized = key.toLowerCase();
  const semitoneOffset = QWERTY_KEY_SEMITONE_MAP[normalized];
  if (semitoneOffset === undefined) return null;
  const safeOctave = clampLiveOctave(baseOctave);
  const baseMidi = (safeOctave + 1) * 12; // C2=36, C3=48, C4=60, C5=72, C6=84
  const rawMidi = baseMidi + semitoneOffset;
  if (rawMidi < PIANO_ROLL_MIN_MIDI || rawMidi > PIANO_ROLL_MAX_MIDI) {
    return null;
  }
  return rawMidi;
}

export interface KeyboardEventGuardLike {
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: EventTarget | null;
}

/**
 * Returns `true` if a keyboard event should be ignored by QWERTY piano mode
 * (repeated keydown, modifier shortcut, or focus inside text inputs/contenteditable).
 */
export function shouldIgnoreQwertyEvent(event: KeyboardEventGuardLike): boolean {
  if (event.repeat) return true;
  if (event.ctrlKey || event.metaKey || event.altKey) return true;

  const target = event.target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
  } | null;

  if (target) {
    const tag = typeof target.tagName === "string" ? target.tagName.toUpperCase() : "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      return true;
    }
    if (
      target.isContentEditable === true ||
      target.getAttribute?.("contenteditable") === "true"
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Snaps a continuous step position to the active Piano Roll snap grid.
 * Wraps early downbeat notes that snap to `>= totalSteps` cleanly to step `0`.
 */
export function quantizeStartStep(
  continuousStep: number,
  snapStep: number,
  totalSteps: number,
): number {
  const safeTotal = Math.max(1, Number.isFinite(totalSteps) ? Math.round(totalSteps) : 16);
  const safeSnap = Number.isFinite(snapStep) && snapStep > 0 ? snapStep : 1;
  const safeContinuous = Number.isFinite(continuousStep) ? continuousStep : 0;

  const snapped = roundStep(Math.round(safeContinuous / safeSnap) * safeSnap);
  if (snapped >= safeTotal) {
    return 0;
  }
  if (snapped < 0) {
    return 0;
  }
  return snapped;
}

/**
 * Quantizes an elapsed held duration (in steps) to the active snap grid, enforcing
 * at least 1 snap division and bounding cleanly within `[startStep, totalSteps]`.
 */
export function quantizeNoteDuration(
  startStep: number,
  elapsedSteps: number,
  snapStep: number,
  totalSteps: number,
): number {
  const safeTotal = Math.max(1, Number.isFinite(totalSteps) ? Math.round(totalSteps) : 16);
  const safeSnap = Number.isFinite(snapStep) && snapStep > 0 ? snapStep : 1;
  const safeElapsed = Number.isFinite(elapsedSteps) ? Math.max(0, elapsedSteps) : safeSnap;

  const rawQuantized = roundStep(Math.max(safeSnap, Math.round(safeElapsed / safeSnap) * safeSnap));
  const normalized = normalizePianoNoteTiming(startStep, rawQuantized, safeTotal);
  return normalized.durationSteps;
}

/**
 * Quantizes a percussion hit onto an integer step index `[0, totalSteps - 1]`,
 * wrapping early downbeats cleanly to step `0`.
 */
export function quantizePercussionStep(continuousStep: number, totalSteps: number): number {
  const safeTotal = Math.max(1, Number.isFinite(totalSteps) ? Math.round(totalSteps) : 16);
  const safeContinuous = Number.isFinite(continuousStep) ? continuousStep : 0;
  const rounded = Math.round(safeContinuous);
  return ((rounded % safeTotal) + safeTotal) % safeTotal;
}

export type NoteRecMode = "grow" | "loop";
export const MAX_AUTO_GROW_BARS = 8;
export const MAX_AUTO_GROW_STEPS = MAX_AUTO_GROW_BARS * 16;

/**
 * Returns the next pattern length in steps (+16 / +1 bar) when Grow mode should
 * expand the pattern seamlessly before the playhead loops back to step 0,
 * or `null` if no expansion should occur.
 */
export function computeAutoGrowNextSteps(params: {
  currentStep: number;
  totalSteps: number;
  isNoteRecArmed: boolean;
  mode: NoteRecMode;
}): number | null {
  if (!params.isNoteRecArmed || params.mode !== "grow") return null;
  const safeTotal = Math.max(16, Math.round(params.totalSteps / 16) * 16);
  if (safeTotal >= MAX_AUTO_GROW_STEPS) return null;
  if (params.currentStep >= safeTotal - 1) {
    return Math.min(MAX_AUTO_GROW_STEPS, safeTotal + 16);
  }
  return null;
}

/**
 * Computes whether trailing empty auto-grown bars should be trimmed on Stop.
 * Returns the target `lengthSteps` (multiple of 16) if trimming is needed, or `null`.
 */
export function computeTrimmedPatternSteps(params: {
  initialBars: number;
  currentBars: number;
  maxRecordedBar: number;
}): number | null {
  const safeInitial = Math.max(1, Math.min(MAX_AUTO_GROW_BARS, Math.round(params.initialBars)));
  const safeCurrent = Math.max(1, Math.min(MAX_AUTO_GROW_BARS, Math.round(params.currentBars)));
  const safeMaxRecorded = Math.max(0, Math.min(MAX_AUTO_GROW_BARS, Math.round(params.maxRecordedBar)));

  const targetBars = Math.max(safeInitial, safeMaxRecorded);
  if (targetBars < safeCurrent) {
    return targetBars * 16;
  }
  return null;
}

/**
 * Converts a true key-hold elapsed duration `(releaseTimeSec - pressTimeSec)` at the
 * current session BPM into a quantized Piano Roll `durationSteps` bounded cleanly
 * within the pattern length.
 */
export function computeHeldNoteDurationSteps(params: {
  pressTimeSec: number;
  releaseTimeSec: number;
  bpm: number;
  startStep: number;
  snapStep: number;
  totalSteps: number;
}): number {
  const safeBpm = Number.isFinite(params.bpm) ? Math.max(40, Math.min(240, params.bpm)) : 124;
  const secondsPerStep = 60 / (safeBpm * 4);
  const elapsedSec = Math.max(0, params.releaseTimeSec - params.pressTimeSec);
  const rawSteps = elapsedSec / secondsPerStep;
  return quantizeNoteDuration(params.startStep, rawSteps, params.snapStep, params.totalSteps);
}
