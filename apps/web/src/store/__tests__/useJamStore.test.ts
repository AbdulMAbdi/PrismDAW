import { beforeEach, describe, expect, it } from "vitest";
import {
  buildPastedNotes,
  clampPianoMidi,
  computeGroupMoveDelta,
  computeMovedNotePosition,
  copyNotesToClipboard,
  createDefaultRoomSnapshot,
  DEFAULT_CHANNEL_ORDER,
  DEFAULT_CHANNEL_VOLUME,
  INSTRUMENT_CATALOG,
  isMelodicChannel,
  isPercussionChannel,
  normalizePianoNoteTiming,
  normalizeRoomSnapshot,
  PIANO_ROLL_MAX_MIDI,
  PIANO_ROLL_MIN_MIDI,
  roundStep,
  selectNotesInMarquee,
  shiftNotesByOctave,
} from "@prismdaw/shared";
import { useJamStore } from "@/store/useJamStore";

describe("useJamStore — Day 3 multi-pattern & song clips", () => {
  beforeEach(() => {
    useJamStore.setState((state) => ({
      patterns: state.patterns["pat-1"] ? { "pat-1": state.patterns["pat-1"] } : state.patterns,
      songClips: [],
      transport: {
        ...state.transport,
        isPlaying: false,
        mode: "pattern",
        playbackMode: "pattern",
        currentStep: 0,
        currentBar: 0,
        songBar: 0,
        activePatternId: "pat-1",
      },
    }));
  });

  it("creates a new pattern with empty steps and melodic note arrays, then selects it", () => {
    const store = useJamStore.getState();
    store.createPattern("Chorus");

    const nextState = useJamStore.getState();
    const createdPattern = Object.values(nextState.patterns).find(
      (p) => p.name === "Chorus",
    );

    expect(createdPattern).toBeDefined();
    expect(createdPattern?.id).not.toBe("pat-1");
    expect(createdPattern?.stepsByChannel.kick).toHaveLength(16);
    expect(createdPattern?.stepsByChannel.kick?.every((s) => !s.active)).toBe(true);
    expect(createdPattern?.notesByChannel.piano).toEqual([]);
    expect(nextState.transport.activePatternId).toBe(createdPattern?.id);
    expect(nextState.transport.currentStep).toBe(0);
  });

  it("switches active pattern via selectPattern when the pattern exists", () => {
    const store = useJamStore.getState();
    store.createPattern("Verse");
    const verseId = useJamStore.getState().transport.activePatternId;
    expect(verseId).not.toBeNull();
    if (!verseId) throw new Error("Expected activePatternId to be set");

    useJamStore.getState().selectPattern("pat-1");
    expect(useJamStore.getState().transport.activePatternId).toBe("pat-1");

    useJamStore.getState().selectPattern(verseId);
    expect(useJamStore.getState().transport.activePatternId).toBe(verseId);
  });

  it("upserts, updates, and deletes SongClip entries cleanly", () => {
    const store = useJamStore.getState();
    store.upsertSongClip({
      id: "clip-1",
      patternId: "pat-1",
      trackIndex: 0,
      startBar: 0,
      lengthBars: 2,
    });

    expect(useJamStore.getState().songClips).toHaveLength(1);
    expect(useJamStore.getState().songClips[0]?.lengthBars).toBe(2);

    // Update existing clip
    useJamStore.getState().upsertSongClip({
      id: "clip-1",
      patternId: "pat-1",
      trackIndex: 1,
      startBar: 2,
      lengthBars: 1,
    });

    expect(useJamStore.getState().songClips).toHaveLength(1);
    expect(useJamStore.getState().songClips[0]).toMatchObject({
      id: "clip-1",
      trackIndex: 1,
      startBar: 2,
      lengthBars: 1,
    });

    // Delete clip
    useJamStore.getState().deleteSongClip("clip-1");
    expect(useJamStore.getState().songClips).toHaveLength(0);
  });

  it("toggles playbackMode and resets currentStep and songBar", () => {
    useJamStore.setState((state) => ({
      transport: {
        ...state.transport,
        currentStep: 9,
        songBar: 3,
      },
    }));

    useJamStore.getState().setPlaybackMode("song");

    const updated = useJamStore.getState().transport;
    expect(updated.playbackMode).toBe("song");
    expect(updated.mode).toBe("song");
    expect(updated.currentStep).toBe(0);
    expect(updated.songBar).toBe(0);
  });
});
describe("useJamStore — Day 4 shaderUniforms validation & clamping", () => {
  beforeEach(() => {
    useJamStore.setState({
      shaderUniforms: {
        presetId: "prism-wave",
        intensity: 0.75,
        speed: 1.0,
        colorShift: 0.35,
        bassReactivity: 0.85,
        midReactivity: 0.6,
        trebleReactivity: 0.5,
      },
    });
  });

  it("updates valid shader presets and ignores invalid preset IDs", () => {
    useJamStore.getState().updateShaderUniforms({ presetId: "neon-tunnel" });
    expect(useJamStore.getState().shaderUniforms.presetId).toBe("neon-tunnel");

    useJamStore.getState().updateShaderUniforms({
      presetId: "not-a-real-preset" as never,
    });
    expect(useJamStore.getState().shaderUniforms.presetId).toBe("neon-tunnel");
  });

  it("clamps out-of-range numeric uniforms and ignores NaN/Infinity", () => {
    useJamStore.getState().updateShaderUniforms({
      intensity: 5,
      speed: -2,
      colorShift: 1.8,
      bassReactivity: -0.5,
      midReactivity: Number.NaN,
      trebleReactivity: Number.POSITIVE_INFINITY,
    });

    const uniforms = useJamStore.getState().shaderUniforms;
    expect(uniforms.intensity).toBe(2);
    expect(uniforms.speed).toBe(0.1);
    expect(uniforms.colorShift).toBe(1);
    expect(uniforms.bassReactivity).toBe(0);
    // Non-finite inputs fall back to previous valid values
    expect(uniforms.midReactivity).toBe(0.6);
    expect(uniforms.trebleReactivity).toBe(0.5);
  });
});

describe("useJamStore — Transport loop, BPM clamping & stop reset", () => {
  beforeEach(() => {
    useJamStore.setState((state) => ({
      transport: {
        ...state.transport,
        isPlaying: false,
        bpm: 124,
        loopEnabled: true,
        currentStep: 0,
        songBar: 0,
      },
    }));
  });

  it("toggles transport.loopEnabled via toggleLoop()", () => {
    expect(useJamStore.getState().transport.loopEnabled).toBe(true);

    useJamStore.getState().toggleLoop();
    expect(useJamStore.getState().transport.loopEnabled).toBe(false);

    useJamStore.getState().toggleLoop();
    expect(useJamStore.getState().transport.loopEnabled).toBe(true);
  });

  it("clamps setBpm values to the 40-240 range", () => {
    useJamStore.getState().setBpm(10);
    expect(useJamStore.getState().transport.bpm).toBe(40);

    useJamStore.getState().setBpm(320);
    expect(useJamStore.getState().transport.bpm).toBe(240);

    useJamStore.getState().setBpm(128.6);
    expect(useJamStore.getState().transport.bpm).toBe(129);
  });

  it("halts playback and resets currentStep and songBar on stopTransport()", () => {
    useJamStore.setState((state) => ({
      transport: {
        ...state.transport,
        isPlaying: true,
        currentStep: 11,
        songBar: 4,
      },
    }));

    useJamStore.getState().stopTransport();
    const updated = useJamStore.getState().transport;
    expect(updated.isPlaying).toBe(false);
    expect(updated.currentStep).toBe(0);
    expect(updated.songBar).toBe(0);
  });

  describe("useJamStore — Day 5 transport, multi-bar & reverb", () => {
    beforeEach(() => {
      useJamStore.getState().stopTransport();
      useJamStore.getState().setPatternLength("pat-1", 16);
    });

    it("pauseTransport preserves currentStep and songBar while stopTransport resets both", () => {
      const store = useJamStore.getState();
      store.setCurrentStep(11);
      store.setSongBar(3);
      store.togglePlay();

      useJamStore.getState().pauseTransport();
      expect(useJamStore.getState().transport.isPlaying).toBe(false);
      expect(useJamStore.getState().transport.currentStep).toBe(11);
      expect(useJamStore.getState().transport.songBar).toBe(3);

      useJamStore.getState().stopTransport();
      expect(useJamStore.getState().transport.currentStep).toBe(0);
      expect(useJamStore.getState().transport.songBar).toBe(0);
    });

    it("setPatternLength snaps to 16-step increments up to 128 and resizes steps/notes", () => {
      useJamStore.getState().setPatternLength("pat-1", 32);
      let pat = useJamStore.getState().patterns["pat-1"];
      expect(pat?.lengthSteps).toBe(32);
      expect(pat?.stepsByChannel.kick?.length).toBe(32);

      // Clamp above max (128)
      useJamStore.getState().setPatternLength("pat-1", 256);
      pat = useJamStore.getState().patterns["pat-1"];
      expect(pat?.lengthSteps).toBe(128);

      // Add a note beyond step 16, then shrink back to 16
      useJamStore.getState().upsertPianoNote("pat-1", "piano", {
        id: "note-bar-2",
        midi: 64,
        startStep: 20,
        durationSteps: 4,
        velocity: 0.8,
      });
      useJamStore.getState().setPatternLength("pat-1", 16);
      pat = useJamStore.getState().patterns["pat-1"];
      expect(pat?.lengthSteps).toBe(16);
      expect(pat?.notesByChannel.piano?.some((n) => n.id === "note-bar-2")).toBe(false);
    });

    it("setChannelReverbSend scopes reverb per pattern, clamps to [0, 1], and ignores NaN", () => {
      useJamStore.getState().setChannelReverbSend("piano", 0.75);
      expect(useJamStore.getState().patterns["pat-1"]?.reverbByChannel.piano).toBe(0.75);

      useJamStore.getState().setChannelReverbSend("piano", 2.5);
      expect(useJamStore.getState().patterns["pat-1"]?.reverbByChannel.piano).toBe(1);

      useJamStore.getState().setChannelReverbSend("piano", -0.5);
      expect(useJamStore.getState().patterns["pat-1"]?.reverbByChannel.piano).toBe(0);

      useJamStore.getState().setChannelReverbSend("piano", Number.NaN);
      expect(useJamStore.getState().patterns["pat-1"]?.reverbByChannel.piano).toBe(0);

      // Creating a new pattern starts with 0 reverb sends without mutating pat-1
      useJamStore.getState().setChannelReverbSend("piano", 0.6);
      useJamStore.getState().createPattern("Clean Pattern");
      const createdId = useJamStore.getState().transport.activePatternId;
      expect(createdId).not.toBe("pat-1");
      if (createdId) {
        expect(useJamStore.getState().patterns[createdId]?.reverbByChannel.piano).toBe(0);
      }
      expect(useJamStore.getState().patterns["pat-1"]?.reverbByChannel.piano).toBe(0.6);
    });
  });

  describe("useJamStore — Per-pattern volumeByChannel & new pattern defaults", () => {
    beforeEach(() => {
      const fresh = createDefaultRoomSnapshot("vol-test");
      useJamStore.setState({
        channels: fresh.channels,
        patterns: fresh.patterns,
        songClips: fresh.songClips,
        transport: fresh.transport,
        presence: [],
        localUserId: "usr-local",
        lastAppliedSeq: 0,
      });
    });

    it("initializes createPattern with all 7 default channels in canonical order (including sub-bass), reverb=0, and volume=0.75", () => {
      useJamStore.getState().setChannelReverbSend("kick", 0.5);
      useJamStore.getState().setChannelVolume("kick", 0.3, "pat-1");

      useJamStore.getState().createPattern("Fresh Pattern");
      const newPatId = useJamStore.getState().transport.activePatternId;
      expect(newPatId).toBeTruthy();
      expect(newPatId).not.toBe("pat-1");

      const newPat = newPatId ? useJamStore.getState().patterns[newPatId] : undefined;
      expect(newPat).toBeDefined();
      expect(DEFAULT_CHANNEL_ORDER).toHaveLength(7);
      expect(DEFAULT_CHANNEL_ORDER).toContain("sub-bass");
      expect(Object.keys(newPat?.stepsByChannel ?? {})).toEqual([...DEFAULT_CHANNEL_ORDER]);
      expect(newPat?.notesByChannel["sub-bass"]).toEqual([]);

      for (const chId of DEFAULT_CHANNEL_ORDER) {
        expect(newPat?.reverbByChannel[chId]).toBe(0);
        expect(newPat?.volumeByChannel?.[chId]).toBe(DEFAULT_CHANNEL_VOLUME);
      }

      // pat-1 keeps its own volume and reverb untouched
      expect(useJamStore.getState().patterns["pat-1"]?.reverbByChannel.kick).toBe(0.5);
      expect(useJamStore.getState().patterns["pat-1"]?.volumeByChannel?.kick).toBe(0.3);
    });

    it("hydrates legacy 6-instrument snapshots without injecting sub-bass", () => {
      const legacy = createDefaultRoomSnapshot("legacy-6ch");
      delete legacy.channels["sub-bass"];
      delete legacy.patterns["pat-1"]?.channels;
      delete legacy.patterns["pat-1"]?.stepsByChannel["sub-bass"];
      delete legacy.patterns["pat-1"]?.notesByChannel["sub-bass"];
      delete legacy.patterns["pat-1"]?.reverbByChannel["sub-bass"];
      delete legacy.patterns["pat-1"]?.volumeByChannel?.["sub-bass"];

      const normalized = normalizeRoomSnapshot(legacy);
      expect(Object.keys(normalized.channels)).toHaveLength(6);
      expect(normalized.channels["sub-bass"]).toBeUndefined();
    });

    it("scopes setChannelVolume and CHANNEL_VOLUME_UPDATE per pattern and clamps [0, 1]", () => {
      useJamStore.getState().createPattern("Pattern B");
      const patBId = useJamStore.getState().transport.activePatternId!;

      useJamStore.getState().setChannelVolume("piano", 1.8, patBId);
      expect(useJamStore.getState().patterns[patBId]?.volumeByChannel?.piano).toBe(1);

      useJamStore.getState().setChannelVolume("piano", -0.4, patBId);
      expect(useJamStore.getState().patterns[patBId]?.volumeByChannel?.piano).toBe(0);
      expect(useJamStore.getState().patterns["pat-1"]?.volumeByChannel?.piano).toBe(0.75);

      // Incoming remote delta updates only the targeted pattern
      useJamStore.getState().applyServerMessage({
        type: "CHANNEL_VOLUME_UPDATE",
        seq: 10,
        senderId: "usr-remote",
        patternId: "pat-1",
        channelId: "piano",
        volume: 0.42,
      });
      expect(useJamStore.getState().patterns["pat-1"]?.volumeByChannel?.piano).toBe(0.42);
      expect(useJamStore.getState().patterns[patBId]?.volumeByChannel?.piano).toBe(0);
    });

    it("seeds newly added custom channels with reverb=0 and volume=0.75 across existing and future patterns", () => {
      useJamStore.getState().addChannel("kick");
      const customId = Object.keys(useJamStore.getState().channels).find(
        (id) => !DEFAULT_CHANNEL_ORDER.includes(id as (typeof DEFAULT_CHANNEL_ORDER)[number]),
      );
      expect(customId).toBeTruthy();

      expect(useJamStore.getState().patterns["pat-1"]?.reverbByChannel[customId!]).toBe(0);
      expect(useJamStore.getState().patterns["pat-1"]?.volumeByChannel?.[customId!]).toBe(0.75);

      useJamStore.getState().createPattern("Pattern After Add");
      const nextPatId = useJamStore.getState().transport.activePatternId!;
      expect(useJamStore.getState().patterns[nextPatId]?.reverbByChannel[customId!]).toBe(0);
      expect(useJamStore.getState().patterns[nextPatId]?.volumeByChannel?.[customId!]).toBe(0.75);
    });

    it("normalizes legacy snapshots missing volumeByChannel by falling back to channel.volume or 0.75", () => {
      const legacy = createDefaultRoomSnapshot("legacy-room");
      delete legacy.patterns["pat-1"]?.channels;
      delete legacy.patterns["pat-1"]?.volumeByChannel;
      legacy.channels.kick!.volume = 0.65;
      legacy.channels.snare!.volume = Number.NaN;

      const normalized = normalizeRoomSnapshot(legacy);
      expect(normalized.patterns["pat-1"]?.volumeByChannel?.kick).toBe(0.65);
      expect(normalized.patterns["pat-1"]?.volumeByChannel?.snare).toBe(0.75);
    });

    it("registers all 8 expanded percussion presets and initializes steps, reverb=0, and volume=0.75 on addChannel", () => {
      const expectedPercIds = [
        "open-hat",
        "clap",
        "rimshot",
        "tom-low",
        "tom-mid",
        "tom-high",
        "cowbell",
        "shaker",
      ];
      const catalogIds = INSTRUMENT_CATALOG.map((p) => p.id);
      for (const id of expectedPercIds) {
        expect(catalogIds).toContain(id);
      }

      useJamStore.getState().addChannel("clap");
      const clapChannel = Object.values(useJamStore.getState().channels).find(
        (ch) => ch.instrumentId === "clap",
      );
      expect(clapChannel).toBeDefined();
      expect(clapChannel?.kind).toBe("percussion");
      expect(isMelodicChannel(clapChannel)).toBe(false);
      expect(isPercussionChannel(clapChannel)).toBe(true);

      const pat1 = useJamStore.getState().patterns["pat-1"];
      expect(pat1?.stepsByChannel[clapChannel!.id]).toHaveLength(16);
      expect(pat1?.reverbByChannel[clapChannel!.id]).toBe(0);
      expect(pat1?.volumeByChannel?.[clapChannel!.id]).toBe(DEFAULT_CHANNEL_VOLUME);

      useJamStore.getState().createPattern("Perc Pattern");
      const nextPatId = useJamStore.getState().transport.activePatternId!;
      const nextPat = useJamStore.getState().patterns[nextPatId];
      expect(nextPat?.stepsByChannel[clapChannel!.id]).toHaveLength(16);
      expect(nextPat?.reverbByChannel[clapChannel!.id]).toBe(0);
      expect(nextPat?.volumeByChannel?.[clapChannel!.id]).toBe(DEFAULT_CHANNEL_VOLUME);
    });

    it("registers all 8 expanded melodic presets under kind='melodic' and initializes notes, reverb=0, and volume=0.75", () => {
      const expectedMelodicIds = [
        "electric-piano",
        "clavinet",
        "organ",
        "clean-guitar",
        "muted-guitar",
        "poly-pad",
        "synth-lead",
        "arp-pluck",
      ];
      for (const id of expectedMelodicIds) {
        const preset = INSTRUMENT_CATALOG.find((p) => p.id === id);
        expect(preset).toBeDefined();
        expect(preset?.kind).toBe("melodic");
        expect(preset?.category).toBe("melodic");
      }

      useJamStore.getState().addChannel("electric-piano");
      const epChannel = Object.values(useJamStore.getState().channels).find(
        (ch) => ch.instrumentId === "electric-piano",
      );
      expect(epChannel).toBeDefined();
      expect(epChannel?.kind).toBe("melodic");
      expect(isMelodicChannel(epChannel)).toBe(true);
      expect(isPercussionChannel(epChannel)).toBe(false);

      const pat1 = useJamStore.getState().patterns["pat-1"];
      expect(pat1?.notesByChannel[epChannel!.id]).toEqual([]);
      expect(pat1?.reverbByChannel[epChannel!.id]).toBe(0);
      expect(pat1?.volumeByChannel?.[epChannel!.id]).toBe(DEFAULT_CHANNEL_VOLUME);

      useJamStore.getState().createPattern("Melodic Pattern");
      const nextPatId = useJamStore.getState().transport.activePatternId!;
      const nextPat = useJamStore.getState().patterns[nextPatId];
      expect(nextPat?.notesByChannel[epChannel!.id]).toEqual([]);
      expect(nextPat?.reverbByChannel[epChannel!.id]).toBe(0);
      expect(nextPat?.volumeByChannel?.[epChannel!.id]).toBe(DEFAULT_CHANNEL_VOLUME);
    });

    it("accepts and clamps Piano Roll MIDI notes across the full C2–C7 (36..96) range", () => {
      expect(PIANO_ROLL_MIN_MIDI).toBe(36);
      expect(PIANO_ROLL_MAX_MIDI).toBe(96);
      expect(PIANO_ROLL_MAX_MIDI - PIANO_ROLL_MIN_MIDI + 1).toBe(61);
      expect(clampPianoMidi(12)).toBe(36);
      expect(clampPianoMidi(120)).toBe(96);

      useJamStore.getState().upsertPianoNote("pat-1", "piano", {
        id: "note-c2",
        midi: 36,
        startStep: 0,
        durationSteps: 2,
        velocity: 0.85,
      });
      useJamStore.getState().upsertPianoNote("pat-1", "piano", {
        id: "note-c7",
        midi: 96,
        startStep: 4,
        durationSteps: 2,
        velocity: 0.85,
      });
      useJamStore.getState().upsertPianoNote("pat-1", "piano", {
        id: "note-clamped-high",
        midi: 127,
        startStep: 8,
        durationSteps: 1,
        velocity: 0.8,
      });

      const pianoNotes = useJamStore.getState().patterns["pat-1"]?.notesByChannel.piano ?? [];
      expect(pianoNotes.find((n) => n.id === "note-c2")?.midi).toBe(36);
      expect(pianoNotes.find((n) => n.id === "note-c7")?.midi).toBe(96);
      expect(pianoNotes.find((n) => n.id === "note-clamped-high")?.midi).toBe(96);
    });

    it("supports fractional Piano Roll step placement and durations (1/2, 1/4, 1/8) without float drift", () => {
      expect(roundStep(0.1 + 0.2)).toBe(0.3);
      expect(roundStep(1.125 + 0.25)).toBe(1.375);
      expect(normalizePianoNoteTiming(15.875, 0.5, 16)).toEqual({
        startStep: 15.875,
        durationSteps: 0.125,
      });

      const snaps = [
        { id: "n-half", startStep: 0.5, durationSteps: 0.5 },
        { id: "n-quarter", startStep: 1.25, durationSteps: 0.25 },
        { id: "n-eighth", startStep: 1.375, durationSteps: 0.125 },
      ];

      for (const s of snaps) {
        useJamStore.getState().upsertPianoNote("pat-1", "piano", {
          id: s.id,
          midi: 60,
          startStep: s.startStep,
          durationSteps: s.durationSteps,
          velocity: 0.85,
        });
      }

      const pianoNotes = useJamStore.getState().patterns["pat-1"]?.notesByChannel.piano ?? [];
      expect(pianoNotes.find((n) => n.id === "n-half")).toMatchObject({
        startStep: 0.5,
        durationSteps: 0.5,
      });
      expect(pianoNotes.find((n) => n.id === "n-quarter")).toMatchObject({
        startStep: 1.25,
        durationSteps: 0.25,
      });
      expect(pianoNotes.find((n) => n.id === "n-eighth")).toMatchObject({
        startStep: 1.375,
        durationSteps: 0.125,
      });
      expect(useJamStore.getState().lastNoteDurationSteps).toBe(0.125);
    });

    it("computes moved note pitch/position across fractional snaps and updates in-place by note.id", () => {
      // Dragging right by 1.25 steps (stepWidth=40 -> 50px) and up by 2 rows (-50px) at 1/4 snap
      expect(
        computeMovedNotePosition({
          initialMidi: 60,
          initialStartStep: 1,
          durationSteps: 0.5,
          totalSteps: 16,
          snapStep: 0.25,
          deltaPxX: 50,
          deltaPxY: -50,
          stepWidthPx: 40,
          rowHeightPx: 25,
        }),
      ).toEqual({ midi: 62, startStep: 2.25 });

      // Clamps to [PIANO_ROLL_MIN_MIDI, PIANO_ROLL_MAX_MIDI] and [0, totalSteps - durationSteps]
      expect(
        computeMovedNotePosition({
          initialMidi: 95,
          initialStartStep: 14,
          durationSteps: 1.5,
          totalSteps: 16,
          snapStep: 0.125,
          deltaPxX: 400,
          deltaPxY: -200,
          stepWidthPx: 40,
          rowHeightPx: 25,
        }),
      ).toEqual({ midi: 96, startStep: 14.5 });

      // Moving an existing note via upsertPianoNote preserves id without duplicating
      useJamStore.getState().upsertPianoNote("pat-1", "piano", {
        id: "move-target",
        midi: 60,
        startStep: 2,
        durationSteps: 1,
        velocity: 0.85,
      });
      useJamStore.getState().upsertPianoNote("pat-1", "piano", {
        id: "move-target",
        midi: 64,
        startStep: 3.125,
        durationSteps: 1,
        velocity: 0.85,
      });

      const movedNotes = (useJamStore.getState().patterns["pat-1"]?.notesByChannel.piano ?? []).filter(
        (n) => n.id === "move-target",
      );
      expect(movedNotes).toHaveLength(1);
      expect(movedNotes[0]).toMatchObject({ midi: 64, startStep: 3.125, durationSteps: 1 });
    });

    it("clamps group moves, intersects marquee selections, and copies/pastes relative offsets at hover location", () => {
      const chord = [
        { id: "c1", midi: 60, startStep: 1, durationSteps: 0.5, velocity: 0.85 },
        { id: "c2", midi: 64, startStep: 1.5, durationSteps: 0.5, velocity: 0.8 },
        { id: "c3", midi: 95, startStep: 14, durationSteps: 1.5, velocity: 0.9 },
      ];

      // Group move clamps so highest note (95) stops at 96 (+1) and rightmost end (15.5) stops at 16 (+0.5)
      expect(
        computeGroupMoveDelta({
          notes: chord,
          totalSteps: 16,
          snapStep: 0.25,
          deltaPxX: 200,
          deltaPxY: -200,
          stepWidthPx: 40,
          rowHeightPx: 25,
        }),
      ).toEqual({ deltaMidi: 1, deltaStep: 0.5 });

      // Marquee selection finds intersecting notes
      expect(
        selectNotesInMarquee(chord, {
          minMidi: 60,
          maxMidi: 70,
          minStep: 1.25,
          maxStep: 1.75,
        }),
      ).toEqual(["c1", "c2"]);

      // Copy relative offsets and paste at mouse hover location (step 4.3 -> 4.25 at 1/4 snap, midi 72)
      const clip = copyNotesToClipboard([chord[0]!, chord[1]!]);
      expect(clip).toEqual([
        { midiOffset: 0, stepOffset: 0, durationSteps: 0.5, velocity: 0.85 },
        { midiOffset: 4, stepOffset: 0.5, durationSteps: 0.5, velocity: 0.8 },
      ]);

      const pasted = buildPastedNotes({
        clipboard: clip,
        anchorMidi: 72,
        anchorStep: 4.3,
        totalSteps: 16,
        snapStep: 0.25,
      });
      expect(pasted).toEqual([
        { midi: 72, startStep: 4.25, durationSteps: 0.5, velocity: 0.85 },
        { midi: 76, startStep: 4.75, durationSteps: 0.5, velocity: 0.8 },
      ]);

      // Pasting near MIDI ceiling & pattern end clamps cleanly
      const edgePasted = buildPastedNotes({
        clipboard: clip,
        anchorMidi: 95,
        anchorStep: 15.25,
        totalSteps: 16,
        snapStep: 0.25,
      });
      expect(edgePasted).toEqual([
        { midi: 95, startStep: 15.25, durationSteps: 0.5, velocity: 0.85 },
        { midi: 96, startStep: 15.75, durationSteps: 0.25, velocity: 0.8 },
      ]);
    });

    it("transposes selected notes atomically by ±1 octave and performs no-op if any note exceeds C2..C7", () => {
      const chord = [
        { id: "o1", midi: 48, startStep: 0, durationSteps: 1, velocity: 0.85 },
        { id: "o2", midi: 60, startStep: 1, durationSteps: 1, velocity: 0.85 },
      ];

      expect(shiftNotesByOctave(chord, 1)).toEqual([
        { id: "o1", midi: 60, startStep: 0, durationSteps: 1, velocity: 0.85 },
        { id: "o2", midi: 72, startStep: 1, durationSteps: 1, velocity: 0.85 },
      ]);

      expect(shiftNotesByOctave(chord, -1)).toEqual([
        { id: "o1", midi: 36, startStep: 0, durationSteps: 1, velocity: 0.85 },
        { id: "o2", midi: 48, startStep: 1, durationSteps: 1, velocity: 0.85 },
      ]);

      // Atomic no-op near C7 (96): 85 + 12 = 97 > 96 -> returns null without shifting 60
      expect(
        shiftNotesByOctave(
          [
            { id: "high1", midi: 60, startStep: 0, durationSteps: 1, velocity: 0.8 },
            { id: "high2", midi: 85, startStep: 1, durationSteps: 1, velocity: 0.8 },
          ],
          1,
        ),
      ).toBeNull();

      // Atomic no-op near C2 (36): 47 - 12 = 35 < 36 -> returns null without shifting 60
      expect(
        shiftNotesByOctave(
          [
            { id: "low1", midi: 47, startStep: 0, durationSteps: 1, velocity: 0.8 },
            { id: "low2", midi: 60, startStep: 1, durationSteps: 1, velocity: 0.8 },
          ],
          -1,
        ),
      ).toBeNull();
    });
  });
});