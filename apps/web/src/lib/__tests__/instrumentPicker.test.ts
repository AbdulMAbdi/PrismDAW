import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultRoomSnapshot,
  INSTRUMENT_CATALOG,
  resolvePatternChannels,
} from "@prismdaw/shared";
import { midiToFrequency } from "@/audio/synthEngine";
import {
  getInstrumentPickerCategory,
  groupInstrumentCatalog,
  INSTRUMENT_PICKER_CATEGORIES,
  previewInstrumentPreset,
  type PreviewAudioEngineLike,
} from "@/lib/instrumentPicker";
import { useJamStore } from "@/store/useJamStore";

function createMockPreviewEngine(state: "running" | "suspended" = "running") {
  const resume = vi.fn(async () => {});
  const synth = {
    triggerKick: vi.fn(),
    triggerSnare: vi.fn(),
    triggerHiHat: vi.fn(),
    triggerPercussion: vi.fn(),
    triggerSynthNote: vi.fn(),
    triggerPiano: vi.fn(),
    triggerGuitar: vi.fn(),
    triggerBass: vi.fn(),
    triggerMelodic: vi.fn(),
  };

  const engine: PreviewAudioEngineLike = {
    audioCtx: {
      state,
      currentTime: 1.5,
      resume,
    },
    synth,
  };

  return { engine, resume, synth };
}

describe("instrumentPicker", () => {
  beforeEach(() => {
    const fresh = createDefaultRoomSnapshot("room-picker-test");
    useJamStore.setState({
      channels: fresh.channels,
      patterns: fresh.patterns,
      songClips: [],
      transport: fresh.transport,
      localUserId: "usr-local",
      presence: [],
    });
  });

  it("maps every catalog instrument to one of the 6 picker categories without omissions", () => {
    const validIds = new Set(INSTRUMENT_PICKER_CATEGORIES.map((c) => c.id));
    expect(INSTRUMENT_PICKER_CATEGORIES).toHaveLength(6);

    for (const preset of INSTRUMENT_CATALOG) {
      const cat = getInstrumentPickerCategory(preset);
      expect(validIds.has(cat)).toBe(true);
    }

    const grouped = groupInstrumentCatalog();
    const totalGrouped = INSTRUMENT_PICKER_CATEGORIES.reduce(
      (sum, cat) => sum + grouped[cat.id].length,
      0,
    );
    expect(totalGrouped).toBe(INSTRUMENT_CATALOG.length);

    for (const cat of INSTRUMENT_PICKER_CATEGORIES) {
      expect(grouped[cat.id].length).toBeGreaterThan(0);
    }

    expect(grouped.percussion.some((p) => p.id === "kick")).toBe(true);
    expect(grouped.keys.some((p) => p.id === "piano")).toBe(true);
    expect(grouped.keys.some((p) => p.id === "electric-piano")).toBe(true);
    expect(grouped.synths.some((p) => p.id === "synth")).toBe(true);
    expect(grouped.synths.some((p) => p.id === "poly-pad")).toBe(true);
    expect(grouped.bass.some((p) => p.id === "sub-bass")).toBe(true);
    expect(grouped.bass.some((p) => p.id === "acid-bass")).toBe(true);
    expect(grouped.guitars.some((p) => p.id === "guitar")).toBe(true);
    expect(grouped.guitars.some((p) => p.id === "clean-guitar")).toBe(true);
  });

  it("triggers matching SynthEngine preview methods at C2/C4 without mutating pattern channels", async () => {
    const beforePat1Count = Object.keys(
      resolvePatternChannels(useJamStore.getState().patterns["pat-1"]),
    ).length;

    const { engine, resume, synth } = createMockPreviewEngine("suspended");

    const kick = INSTRUMENT_CATALOG.find((p) => p.id === "kick")!;
    const clap = INSTRUMENT_CATALOG.find((p) => p.id === "clap")!;
    const subBass = INSTRUMENT_CATALOG.find((p) => p.id === "sub-bass")!;
    const piano = INSTRUMENT_CATALOG.find((p) => p.id === "piano")!;
    const guitar = INSTRUMENT_CATALOG.find((p) => p.id === "guitar")!;
    const polyPad = INSTRUMENT_CATALOG.find((p) => p.id === "poly-pad")!;

    await previewInstrumentPreset(kick, engine);
    await previewInstrumentPreset(clap, engine);
    await previewInstrumentPreset(subBass, engine);
    await previewInstrumentPreset(piano, engine);
    await previewInstrumentPreset(guitar, engine);
    await previewInstrumentPreset(polyPad, engine);

    expect(resume).toHaveBeenCalled();
    expect(synth.triggerKick).toHaveBeenCalledWith(1.5, 0.85, 0);
    expect(synth.triggerPercussion).toHaveBeenCalledWith("clap", 1.5, 0.85, 0);
    expect(synth.triggerBass).toHaveBeenCalledWith(
      "sub-bass",
      1.5,
      midiToFrequency(36),
      0.4,
      0.85,
      0,
    );
    expect(synth.triggerPiano).toHaveBeenCalledWith(1.5, midiToFrequency(60), 0.4, 0.85, 0);
    expect(synth.triggerGuitar).toHaveBeenCalledWith(1.5, midiToFrequency(60), 0.4, 0.85, 0);
    expect(synth.triggerMelodic).toHaveBeenCalledWith(
      "poly-pad",
      1.5,
      midiToFrequency(60),
      0.4,
      0.85,
      0,
    );

    const afterPat1Count = Object.keys(
      resolvePatternChannels(useJamStore.getState().patterns["pat-1"]),
    ).length;
    expect(afterPat1Count).toBe(beforePat1Count);
  });

  it("appends added instruments exclusively to the active pattern and leaves other patterns untouched", () => {
    const initialCount = Object.keys(
      resolvePatternChannels(useJamStore.getState().patterns["pat-1"]),
    ).length;

    useJamStore.getState().createPattern("Pattern 2");
    const pat2Id = useJamStore.getState().transport.activePatternId!;

    useJamStore.getState().addChannel("poly-pad", pat2Id);
    useJamStore.getState().addChannel("acid-bass", pat2Id);

    const state = useJamStore.getState();
    const pat1Channels = resolvePatternChannels(state.patterns["pat-1"]);
    const pat2Channels = resolvePatternChannels(state.patterns[pat2Id]);

    expect(Object.keys(pat1Channels)).toHaveLength(initialCount);
    expect(Object.keys(pat2Channels)).toHaveLength(initialCount + 2);
    expect(Object.values(pat2Channels).some((ch) => ch.instrumentId === "poly-pad")).toBe(true);
    expect(Object.values(pat2Channels).some((ch) => ch.instrumentId === "acid-bass")).toBe(true);
    expect(Object.values(pat1Channels).some((ch) => ch.instrumentId === "poly-pad")).toBe(false);
    expect(Object.values(pat1Channels).some((ch) => ch.instrumentId === "acid-bass")).toBe(false);
  });
});
