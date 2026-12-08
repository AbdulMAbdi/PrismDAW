import { INSTRUMENT_CATALOG, isPercussionChannel } from "@prismdaw/shared";
import type { InstrumentPreset } from "@prismdaw/shared";
import { getAudioEngine } from "@/audio/engineSingleton";
import { midiToFrequency, type SynthEngine } from "@/audio/synthEngine";

export type InstrumentPickerCategoryId =
  | "percussion"
  | "keys"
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
  { id: "synths", label: "Synths & Pads" },
  { id: "bass", label: "Bass" },
  { id: "guitars", label: "Guitars" },
] as const;

const KEYS_IDS = new Set(["piano", "electric-piano", "clavinet", "organ"]);
const GUITAR_IDS = new Set(["guitar", "clean-guitar", "muted-guitar"]);

export function getInstrumentPickerCategory(
  preset: Pick<InstrumentPreset, "id" | "kind" | "category">,
): InstrumentPickerCategoryId {
  if (preset.category === "percussion" || isPercussionChannel(preset)) {
    return "percussion";
  }
  if (preset.kind === "bass") {
    return "bass";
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
  const { audioCtx, synth } = engineOverride ?? getAudioEngine();
  if (audioCtx.state === "suspended") {
    await audioCtx.resume();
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
