import {
  INSTRUMENT_CATALOG,
  isPercussionChannel,
  isSampledInstrumentId,
} from "@prismdaw/shared";
import type { InstrumentPreset } from "@prismdaw/shared";
import { getAudioEngine } from "@/audio/engineSingleton";
import type { SampledInstrumentEngine } from "@/audio/sampledInstrumentEngine";
import { midiToFrequency, type SynthEngine } from "@/audio/synthEngine";

export type InstrumentPickerCategoryId =
  | "percussion"
  | "keys"
  | "orchestral"
  | "synths"
  | "bass"
  | "guitars";

export interface InstrumentPickerCategory {
  id: InstrumentPickerCategoryId;
  label: string;
}

export const INSTRUMENT_PICKER_CATEGORIES: readonly InstrumentPickerCategory[] = [
  { id: "percussion", label: "Percussion" },
  { id: "keys", label: "Keys & Pianos" },
  { id: "orchestral", label: "Strings & Brass" },
  { id: "synths", label: "Synths & Pads" },
  { id: "bass", label: "Bass" },
  { id: "guitars", label: "Guitars" },
] as const;

const KEYS_IDS = new Set([
  "piano",
  "electric-piano",
  "clavinet",
  "organ",
  "fm-marimba",
  "lofi-keys",
  "sampled-grand-piano",
  "sampled-rhodes-ep",
  "sampled-wurlitzer-ep",
]);
const ORCHESTRAL_IDS = new Set([
  "sampled-warm-strings",
  "sampled-solo-cello",
  "sampled-brass-section",
  "sampled-flute",
]);
const GUITAR_IDS = new Set([
  "guitar",
  "clean-guitar",
  "muted-guitar",
  "sampled-acoustic-steel",
  "sampled-jazz-guitar",
  "sampled-harp",
]);

export function getInstrumentPickerCategory(
  preset: Pick<InstrumentPreset, "id" | "kind" | "category">,
): InstrumentPickerCategoryId {
  if (preset.category === "percussion" || isPercussionChannel(preset)) {
    return "percussion";
  }
  if (preset.kind === "bass") {
    return "bass";
  }
  if (ORCHESTRAL_IDS.has(preset.id)) {
    return "orchestral";
  }
  if (preset.kind === "piano" || KEYS_IDS.has(preset.id)) {
    return "keys";
  }
  if (preset.kind === "guitar" || GUITAR_IDS.has(preset.id)) {
    return "guitars";
  }
  return "synths";
}

export function groupInstrumentCatalog(
  catalog: readonly InstrumentPreset[] = INSTRUMENT_CATALOG,
): Record<InstrumentPickerCategoryId, InstrumentPreset[]> {
  const grouped: Record<InstrumentPickerCategoryId, InstrumentPreset[]> = {
    percussion: [],
    keys: [],
    orchestral: [],
    synths: [],
    bass: [],
    guitars: [],
  };

  for (const preset of catalog) {
    const categoryId = getInstrumentPickerCategory(preset);
    grouped[categoryId].push(preset);
  }

  return grouped;
}

export interface PreviewAudioEngineLike {
  audioCtx: {
    state: string;
    currentTime: number;
    resume: () => Promise<void>;
  };
  synth: Pick<
    SynthEngine,
    | "triggerKick"
    | "triggerSnare"
    | "triggerHiHat"
    | "triggerPercussion"
    | "triggerSynthNote"
    | "triggerPiano"
    | "triggerGuitar"
    | "triggerBass"
    | "triggerMelodic"
  >;
  mixer?: {
    getInsertInput: (insertId: number) => AudioNode;
  };
  sampled?: Pick<SampledInstrumentEngine, "preload" | "triggerNote" | "triggerDrumHit">;
}

const PREVIEW_VELOCITY = 0.85;
const PREVIEW_DURATION_SEC = 0.4;
const PREVIEW_REVERB_SEND = 0;
const C2_HZ = midiToFrequency(36);
const C4_HZ = midiToFrequency(60);

export async function previewInstrumentPreset(
  preset: Pick<InstrumentPreset, "id" | "kind">,
  engineOverride?: PreviewAudioEngineLike,
): Promise<void> {
  const engine = engineOverride ?? getAudioEngine();
  const { audioCtx, synth } = engine;
  if (audioCtx.state === "suspended") {
    await audioCtx.resume();
  }

  if (isSampledInstrumentId(preset.id) && engine.sampled && engine.mixer) {
    const dest = engine.mixer.getInsertInput(0);
    const loaded = await engine.sampled.preload(preset.id, dest);
    if (!loaded) return;
    const playTime = audioCtx.currentTime;
    if (isPercussionChannel(preset)) {
      engine.sampled.triggerDrumHit(preset.id, dest, playTime, PREVIEW_VELOCITY, PREVIEW_REVERB_SEND);
    } else {
      const midi = preset.kind === "bass" ? 36 : 60;
      engine.sampled.triggerNote(
        preset.id,
        dest,
        playTime,
        midi,
        PREVIEW_DURATION_SEC,
        PREVIEW_VELOCITY,
        PREVIEW_REVERB_SEND,
      );
    }
    return;
  }

  const now = audioCtx.currentTime;

  switch (preset.kind) {
    case "kick":
      synth.triggerKick(now, PREVIEW_VELOCITY, PREVIEW_REVERB_SEND);
      break;
    case "snare":
      synth.triggerSnare(now, PREVIEW_VELOCITY, PREVIEW_REVERB_SEND);
      break;
    case "hihat":
      synth.triggerHiHat(now, PREVIEW_VELOCITY, PREVIEW_REVERB_SEND);
      break;
    case "percussion":
      synth.triggerPercussion(preset.id, now, PREVIEW_VELOCITY, PREVIEW_REVERB_SEND);
      break;
    case "bass":
      synth.triggerBass(
        preset.id,
        now,
        C2_HZ,
        PREVIEW_DURATION_SEC,
        PREVIEW_VELOCITY,
        PREVIEW_REVERB_SEND,
      );
      break;
    case "piano":
      synth.triggerPiano(
        now,
        C4_HZ,
        PREVIEW_DURATION_SEC,
        PREVIEW_VELOCITY,
        PREVIEW_REVERB_SEND,
      );
      break;
    case "guitar":
      synth.triggerGuitar(
        now,
        C4_HZ,
        PREVIEW_DURATION_SEC,
        PREVIEW_VELOCITY,
        PREVIEW_REVERB_SEND,
      );
      break;
    case "synth":
      synth.triggerSynthNote(
        now,
        C4_HZ,
        PREVIEW_DURATION_SEC,
        PREVIEW_VELOCITY,
        PREVIEW_REVERB_SEND,
      );
      break;
    case "melodic":
    default:
      synth.triggerMelodic(
        preset.id,
        now,
        C4_HZ,
        PREVIEW_DURATION_SEC,
        PREVIEW_VELOCITY,
        PREVIEW_REVERB_SEND,
      );
      break;
  }
}
