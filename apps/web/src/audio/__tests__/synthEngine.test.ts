import { describe, expect, it } from "vitest";
import { SynthEngine } from "../synthEngine";

describe("SynthEngine (Day 2 melodic stubs)", () => {
  it("exports SynthEngine class", () => {
    expect(SynthEngine).toBeDefined();
  });

  it.todo("converts MIDI note numbers to Hz accurately (MIDI 69 -> 440Hz, MIDI 60 -> ~261.63Hz)");
  it.todo("schedules 2-operator FM electric piano oscillators and envelopes in triggerPiano");
  it.todo("generates and caches Karplus-Strong AudioBuffers by frequency in triggerGuitar");
});
