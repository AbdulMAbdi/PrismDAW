import { beforeEach, describe, expect, it } from "vitest";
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
});