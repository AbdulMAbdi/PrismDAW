import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultRoomSnapshot } from "@prismdaw/shared";
import {
  clampLiveOctave,
  computeAutoGrowNextSteps,
  computeHeldNoteDurationSteps,
  computeTrimmedPatternSteps,
  mapQwertyKeyToMidi,
  parseRawMidiMessage,
  quantizeNoteDuration,
  quantizePercussionStep,
  quantizeStartStep,
  shouldIgnoreQwertyEvent,
  SustainPedalTracker,
} from "../liveInputUtils";
import { MidiInputManager } from "../midiInputManager";
import { useJamStore } from "@/store/useJamStore";

describe("Web MIDI Raw Byte Parser & Sustain Pedal", () => {
  it("parses 0x90 noteOn, 0x80 noteOff, velocity-0 noteOff, and CC 64 sustain", () => {
    expect(parseRawMidiMessage(new Uint8Array([0x90, 60, 127]))).toEqual({
      type: "noteOn",
      note: 60,
      velocity: 1,
    });
    expect(parseRawMidiMessage(new Uint8Array([0x93, 64, 64]))).toEqual({
      type: "noteOn",
      note: 64,
      velocity: 64 / 127,
    });
    // Running-status style noteOff: 0x90 with velocity 0
    expect(parseRawMidiMessage(new Uint8Array([0x90, 60, 0]))).toEqual({
      type: "noteOff",
      note: 60,
    });
    // Explicit 0x80 noteOff across MIDI channels
    expect(parseRawMidiMessage(new Uint8Array([0x82, 67, 0]))).toEqual({
      type: "noteOff",
      note: 67,
    });
    // CC 64 Sustain Pedal on/off
    expect(parseRawMidiMessage(new Uint8Array([0xb0, 64, 127]))).toEqual({
      type: "sustain",
      active: true,
    });
    expect(parseRawMidiMessage(new Uint8Array([0xb0, 64, 64]))).toEqual({
      type: "sustain",
      active: true,
    });
    expect(parseRawMidiMessage(new Uint8Array([0xb0, 64, 63]))).toEqual({
      type: "sustain",
      active: false,
    });
    // Unhandled CC returns null
    expect(parseRawMidiMessage(new Uint8Array([0xb0, 1, 100]))).toBeNull();
  });

  it("defers noteOff while CC 64 sustain pedal is held and releases all sustained notes on lift", () => {
    const onNoteOn = vi.fn();
    const onNoteOff = vi.fn();
    const manager = new MidiInputManager({ onNoteOn, onNoteOff });

    // Press pedal, play C4 + E4, release keys while pedal is still down
    manager.handleMidiMessage([0xb0, 64, 127]);
    manager.handleMidiMessage([0x90, 60, 100]);
    manager.handleMidiMessage([0x90, 64, 100]);
    manager.handleMidiMessage([0x80, 60, 0]);
    manager.handleMidiMessage([0x90, 64, 0]);

    expect(onNoteOn).toHaveBeenCalledTimes(2);
    expect(onNoteOff).not.toHaveBeenCalled();

    // Lift pedal -> both deferred notes release cleanly
    manager.handleMidiMessage([0xb0, 64, 0]);
    expect(onNoteOff).toHaveBeenCalledTimes(2);
    expect(onNoteOff).toHaveBeenCalledWith(60);
    expect(onNoteOff).toHaveBeenCalledWith(64);
  });

  it("keeps still-held keys sounding when sustain pedal is lifted", () => {
    const tracker = new SustainPedalTracker();
    tracker.onSustainChange(true);
    tracker.onNoteOn(60);
    tracker.onNoteOn(67);
    expect(tracker.onNoteOff(60)).toBe(false); // deferred

    // Release pedal while 67 is still physically held
    const released = tracker.onSustainChange(false);
    expect(released).toEqual([60]);
    expect(tracker.onNoteOff(67)).toBe(true);
  });
});

describe("QWERTY-to-Piano Mapping & Input Safety Guards", () => {
  it("maps 2-row FL Studio chromatic layout accurately and clamps to C2–C7 (36–96)", () => {
    expect(clampLiveOctave(1)).toBe(2);
    expect(clampLiveOctave(9)).toBe(6);

    // Base octave C3 (MIDI 48)
    expect(mapQwertyKeyToMidi("z", 3)).toBe(48); // C3
    expect(mapQwertyKeyToMidi("s", 3)).toBe(49); // C#3
    expect(mapQwertyKeyToMidi("m", 3)).toBe(59); // B3
    expect(mapQwertyKeyToMidi("q", 3)).toBe(60); // C4
    expect(mapQwertyKeyToMidi("2", 3)).toBe(61); // C#4
    expect(mapQwertyKeyToMidi("i", 3)).toBe(72); // C5

    // Upper boundary C6 base: q = C7 (96), anything above C7 returns null
    expect(mapQwertyKeyToMidi("z", 6)).toBe(84); // C6
    expect(mapQwertyKeyToMidi("q", 6)).toBe(96); // C7
    expect(mapQwertyKeyToMidi("w", 6)).toBeNull(); // D7 (out of C2–C7 range)

    // Lower boundary C2 base: z = C2 (36)
    expect(mapQwertyKeyToMidi("z", 2)).toBe(36);
  });

  it("ignores repeated keydown, modifier shortcuts, and focused text inputs", () => {
    expect(shouldIgnoreQwertyEvent({ repeat: true })).toBe(true);
    expect(shouldIgnoreQwertyEvent({ ctrlKey: true })).toBe(true);
    expect(shouldIgnoreQwertyEvent({ metaKey: true })).toBe(true);
    expect(shouldIgnoreQwertyEvent({ altKey: true })).toBe(true);
    expect(
      shouldIgnoreQwertyEvent({ target: { tagName: "INPUT" } as unknown as EventTarget }),
    ).toBe(true);
    expect(
      shouldIgnoreQwertyEvent({ target: { tagName: "TEXTAREA" } as unknown as EventTarget }),
    ).toBe(true);
    expect(
      shouldIgnoreQwertyEvent({ target: { tagName: "SELECT" } as unknown as EventTarget }),
    ).toBe(true);
    expect(
      shouldIgnoreQwertyEvent({
        target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget,
      }),
    ).toBe(true);

    // Normal un-modified keydown on body/button passes
    expect(
      shouldIgnoreQwertyEvent({
        repeat: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        target: { tagName: "BODY" } as unknown as EventTarget,
      }),
    ).toBe(false);
  });
});

describe("Live Quantization & Overdub Commit Logic", () => {
  beforeEach(() => {
    const fresh = createDefaultRoomSnapshot("test-live-rec");
    useJamStore.setState({
      channels: fresh.channels,
      patterns: fresh.patterns,
      songClips: fresh.songClips,
      transport: fresh.transport,
    });
  });

  it("quantizes startStep across 1, 1/2, 1/4, and 1/8 snap grids with loop wrap-around to step 0", () => {
    // 1-step grid
    expect(quantizeStartStep(3.4, 1, 16)).toBe(3);
    expect(quantizeStartStep(3.6, 1, 16)).toBe(4);
    // Early downbeat right before 16-step loop end wraps cleanly to 0
    expect(quantizeStartStep(15.7, 1, 16)).toBe(0);

    // 1/2-step grid
    expect(quantizeStartStep(2.3, 0.5, 16)).toBe(2.5);
    expect(quantizeStartStep(15.85, 0.5, 16)).toBe(0);

    // 1/4-step grid
    expect(quantizeStartStep(1.2, 0.25, 16)).toBe(1.25);
    expect(quantizeStartStep(15.9, 0.25, 16)).toBe(0);

    // 1/8-step grid
    expect(quantizeStartStep(0.11, 0.125, 16)).toBe(0.125);
    expect(quantizeStartStep(15.96, 0.125, 16)).toBe(0);
  });

  it("clamps quantized duration to at least 1 snap division and bounds within pattern length", () => {
    expect(quantizeNoteDuration(4, 0.05, 1, 16)).toBe(1);
    expect(quantizeNoteDuration(4, 0.05, 0.25, 16)).toBe(0.25);
    expect(quantizeNoteDuration(15, 4, 1, 16)).toBe(1); // capped at end of 16-step pattern
    expect(quantizePercussionStep(15.7, 16)).toBe(0);
    expect(quantizePercussionStep(4.2, 16)).toBe(4);
  });

  it("overdubs polyphonic chords and deduplicates exact (startStep, midi) commits", () => {
    const store = useJamStore.getState();
    store.commitRecordedPianoNote("pat-1", "piano", {
      midi: 60,
      startStep: 0,
      durationSteps: 2,
      velocity: 0.8,
    });
    store.commitRecordedPianoNote("pat-1", "piano", {
      midi: 64,
      startStep: 0,
      durationSteps: 2,
      velocity: 0.8,
    });
    // Overdubbing C4 at step 0 again updates in-place instead of stacking a duplicate
    store.commitRecordedPianoNote("pat-1", "piano", {
      midi: 60,
      startStep: 0,
      durationSteps: 4,
      velocity: 0.9,
    });

    const notes = useJamStore.getState().patterns["pat-1"]!.notesByChannel["piano"]!;
    expect(notes).toHaveLength(2);
    expect(notes.find((n) => n.midi === 60)?.durationSteps).toBe(4);
    expect(notes.find((n) => n.midi === 64)?.durationSteps).toBe(2);

    // Percussion commit activates step without toggling it back off on rapid double-hit
    store.commitRecordedPercussionStep("pat-1", "kick", 0, 0.9);
    store.commitRecordedPercussionStep("pat-1", "kick", 0, 0.95);
    const kickStep0 = useJamStore.getState().patterns["pat-1"]!.stepsByChannel["kick"]![0]!;
    expect(kickStep0.active).toBe(true);
    expect(kickStep0.velocity).toBe(0.95);
  });

  it("converts true key-hold duration accurately across tempos (120 BPM & 90 BPM) and cross-bar holds", () => {
    // 120 BPM -> 0.5s per beat, 0.125s per 16th-note step
    expect(
      computeHeldNoteDurationSteps({
        pressTimeSec: 1.0,
        releaseTimeSec: 1.5, // 1 beat
        bpm: 120,
        startStep: 0,
        snapStep: 1,
        totalSteps: 32,
      }),
    ).toBe(4);
    expect(
      computeHeldNoteDurationSteps({
        pressTimeSec: 1.0,
        releaseTimeSec: 1.25, // 1/2 beat
        bpm: 120,
        startStep: 4,
        snapStep: 1,
        totalSteps: 32,
      }),
    ).toBe(2);
    expect(
      computeHeldNoteDurationSteps({
        pressTimeSec: 1.0,
        releaseTimeSec: 2.0, // 2 beats
        bpm: 120,
        startStep: 12, // held across bar 1 -> bar 2 boundary (steps 12..20)
        snapStep: 1,
        totalSteps: 32,
      }),
    ).toBe(8);

    // 90 BPM -> 0.6667s per beat, 0.1667s per 16th-note step
    expect(
      computeHeldNoteDurationSteps({
        pressTimeSec: 2.0,
        releaseTimeSec: 2.0 + 60 / 90, // 1 beat
        bpm: 90,
        startStep: 0,
        snapStep: 0.5,
        totalSteps: 32,
      }),
    ).toBe(4);
    expect(
      computeHeldNoteDurationSteps({
        pressTimeSec: 2.0,
        releaseTimeSec: 2.0 + (60 / 90) * 2, // 2 beats
        bpm: 90,
        startStep: 0,
        snapStep: 0.5,
        totalSteps: 32,
      }),
    ).toBe(8);

    // Quick staccato tap clamps to minimum snap division
    expect(
      computeHeldNoteDurationSteps({
        pressTimeSec: 1.0,
        releaseTimeSec: 1.02,
        bpm: 120,
        startStep: 0,
        snapStep: 0.5,
        totalSteps: 16,
      }),
    ).toBe(0.5);
  });

  it("extends recorded note duration when CC 64 sustain pedal delays noteOff", () => {
    let clockSec = 1.0;
    const committedDurations: number[] = [];
    const pending = new Map<number, number>();

    const manager = new MidiInputManager({
      onNoteOn: (note) => {
        pending.set(note, clockSec);
      },
      onNoteOff: (note) => {
        const pressSec = pending.get(note);
        if (pressSec === undefined) return;
        pending.delete(note);
        committedDurations.push(
          computeHeldNoteDurationSteps({
            pressTimeSec: pressSec,
            releaseTimeSec: clockSec,
            bpm: 120,
            startStep: 0,
            snapStep: 1,
            totalSteps: 32,
          }),
        );
      },
    });

    // Press sustain pedal, play C4 at t=1.0s, lift key at t=1.25s (1/2 beat), lift pedal at t=2.0s (2 beats)
    manager.handleMidiMessage([0xb0, 64, 127]);
    manager.handleMidiMessage([0x90, 60, 100]);
    clockSec = 1.25;
    manager.handleMidiMessage([0x80, 60, 0]);
    expect(committedDurations).toHaveLength(0);

    clockSec = 2.0;
    manager.handleMidiMessage([0xb0, 64, 0]);
    expect(committedDurations).toEqual([8]); // 2 full beats at 120 BPM
  });

  it("auto-grows pattern bars up to the 8-bar cap and trims empty trailing bars on Stop", () => {
    // Grow mode triggers +1 bar at step totalSteps - 1
    expect(
      computeAutoGrowNextSteps({
        currentStep: 14,
        totalSteps: 16,
        isNoteRecArmed: true,
        mode: "grow",
      }),
    ).toBeNull();
    expect(
      computeAutoGrowNextSteps({
        currentStep: 15,
        totalSteps: 16,
        isNoteRecArmed: true,
        mode: "grow",
      }),
    ).toBe(32);
    expect(
      computeAutoGrowNextSteps({
        currentStep: 31,
        totalSteps: 32,
        isNoteRecArmed: true,
        mode: "grow",
      }),
    ).toBe(48);
    // Capped at 8 bars (128 steps)
    expect(
      computeAutoGrowNextSteps({
        currentStep: 127,
        totalSteps: 128,
        isNoteRecArmed: true,
        mode: "grow",
      }),
    ).toBeNull();
    // Loop mode never expands
    expect(
      computeAutoGrowNextSteps({
        currentStep: 15,
        totalSteps: 16,
        isNoteRecArmed: true,
        mode: "loop",
      }),
    ).toBeNull();

    // Smart trailing-bar trim on Stop
    expect(
      computeTrimmedPatternSteps({ initialBars: 1, currentBars: 4, maxRecordedBar: 3 }),
    ).toBe(48); // Trims empty bar 4 back to 3 bars
    expect(
      computeTrimmedPatternSteps({ initialBars: 2, currentBars: 3, maxRecordedBar: 1 }),
    ).toBe(32); // Never shrinks below initialBars
    expect(
      computeTrimmedPatternSteps({ initialBars: 1, currentBars: 3, maxRecordedBar: 3 }),
    ).toBeNull(); // No trim needed

    // Non-destructive store expansion preserves existing channels' steps & notes
    const store = useJamStore.getState();
    store.toggleStep("pat-1", "kick", 0);
    store.commitRecordedPianoNote("pat-1", "piano", {
      midi: 60,
      startStep: 0,
      durationSteps: 4,
      velocity: 0.85,
    });
    store.setPatternLength("pat-1", 48);

    const pat = useJamStore.getState().patterns["pat-1"]!;
    expect(pat.lengthSteps).toBe(48);
    expect(pat.stepsByChannel["kick"]![0]!.active).toBe(true);
    expect(pat.stepsByChannel["kick"]!).toHaveLength(48);
    expect(pat.notesByChannel["piano"]!).toHaveLength(1);
    expect(pat.notesByChannel["piano"]![0]!.durationSteps).toBe(4);
  });
});
