"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  hasEnabledPrismBeatEffect,
  isMelodicChannel,
  isPercussionChannel,
  isSampledInstrumentId,
  PIANO_ROLL_MIN_STEP_SIZE,
  resolveChannelPatternVolume,
  resolvePatternChannels,
  sanitizeExportFilename,
  sharedPreviewToRoomSnapshot,
} from "@prismdaw/shared";
import type { Channel, Pattern, SharedPreviewSnapshot } from "@prismdaw/shared";
import { AudioAnalyser } from "@/audio/analyser";
import { MixerEngine } from "@/audio/mixerEngine";
import { renderProjectToWav, type OfflineRenderStatus } from "@/audio/offlineRenderer";
import { SampledInstrumentEngine } from "@/audio/sampledInstrumentEngine";
import { LookaheadScheduler, secondsPerSixteenth } from "@/audio/scheduler";
import { midiToFrequency, SynthEngine } from "@/audio/synthEngine";
import { PrismLogo } from "@/components/PrismLogo";
import { formatStepTime } from "@/components/daw/TransportBar";

interface SharedPreviewPlayerProps {
  snapshot: SharedPreviewSnapshot;
}

function schedulePreviewPatternAtStep(
  synth: SynthEngine,
  mixer: MixerEngine,
  sampled: SampledInstrumentEngine,
  pattern: Pattern,
  stepInPattern: number,
  eventTime: number,
  stepDurationSec: number,
): void {
  const channels = resolvePatternChannels(pattern);
  const allChannels = Object.values(channels);
  const anySoloed = allChannels.some((ch) => ch.solo);

  const isAudible = (ch: Channel): boolean => {
    if (ch.muted) return false;
    if (anySoloed) return ch.solo;
    return true;
  };

  for (const channel of allChannels) {
    if (!isAudible(channel)) continue;
    const channelVolume = resolveChannelPatternVolume(pattern, channel);
    const reverbSend = pattern.reverbByChannel?.[channel.id] ?? 0;
    const instrumentId = channel.instrumentId ?? channel.id;
    const insertTarget =
      (channel.mixerTrack ?? 0) > 0 ? mixer.getInsertInput(channel.mixerTrack!) : null;
    const sampledDest = mixer.getInsertInput(channel.mixerTrack ?? 0);

    if (isPercussionChannel(channel)) {
      const step = pattern.stepsByChannel[channel.id]?.[stepInPattern];
      if (!step?.active) continue;
      const velocity = step.velocity * channelVolume;

      if (isSampledInstrumentId(instrumentId)) {
        sampled.triggerDrumHit(instrumentId, sampledDest, eventTime, velocity, reverbSend);
        continue;
      }

      synth.withTargetOutput(insertTarget, () => {
        if (channel.kind === "kick") synth.triggerKick(eventTime, velocity, reverbSend);
        else if (channel.kind === "snare") synth.triggerSnare(eventTime, velocity, reverbSend);
        else if (channel.kind === "hihat") synth.triggerHiHat(eventTime, velocity, reverbSend);
        else {
          synth.triggerPercussion(instrumentId, eventTime, velocity, reverbSend);
        }
      });
      continue;
    }

    if (isMelodicChannel(channel)) {
      const notes = pattern.notesByChannel[channel.id] ?? [];
      for (const note of notes) {
        if (note.startStep < stepInPattern || note.startStep >= stepInPattern + 1) continue;
        const freqHz = midiToFrequency(note.midi);
        const sustainMultiplier =
          channel.kind === "guitar" ? 1.35 : channel.kind === "piano" ? 1.15 : 1.0;
        const playTime = eventTime + (note.startStep - stepInPattern) * stepDurationSec;
        const durationSec =
          Math.max(PIANO_ROLL_MIN_STEP_SIZE, note.durationSteps) *
          stepDurationSec *
          sustainMultiplier;
        const velocity = note.velocity * channelVolume;

        if (isSampledInstrumentId(instrumentId)) {
          sampled.triggerNote(
            instrumentId,
            sampledDest,
            playTime,
            note.midi,
            durationSec,
            velocity,
            reverbSend,
          );
          continue;
        }

        synth.withTargetOutput(insertTarget, () => {
          if (channel.kind === "piano") {
            synth.triggerPiano(playTime, freqHz, durationSec, velocity, reverbSend);
          } else if (channel.kind === "guitar") {
            synth.triggerGuitar(playTime, freqHz, durationSec, velocity, reverbSend);
          } else if (channel.kind === "bass") {
            synth.triggerBass(
              channel.instrumentId ?? "sub-bass",
              playTime,
              freqHz,
              durationSec,
              velocity,
              reverbSend,
            );
          } else if (channel.kind === "melodic") {
            synth.triggerMelodic(
              instrumentId,
              playTime,
              freqHz,
              durationSec,
              velocity,
              reverbSend,
            );
          } else if (channel.kind === "synth") {
            synth.triggerSynthNote(playTime, freqHz, durationSec, velocity, reverbSend);
          }
        });
      }
    }
  }
}

const STAGE_THEME_PALETTES = {
  obsidian: {
    center: "#0B111A",
    edge: "#05070B",
    glowPrimary: "34, 211, 238",
    glowSecondary: "100, 116, 139",
    halo: "rgba(34, 211, 238, 0.72)",
    vignetteEdge: "rgba(5, 7, 11, 0.52)",
  },
  midnight: {
    center: "#120B24",
    edge: "#070512",
    glowPrimary: "167, 139, 250",
    glowSecondary: "192, 132, 252",
    halo: "rgba(192, 132, 252, 0.72)",
    vignetteEdge: "rgba(7, 5, 18, 0.54)",
  },
  analog: {
    center: "#1A120A",
    edge: "#090705",
    glowPrimary: "245, 158, 11",
    glowSecondary: "180, 83, 9",
    halo: "rgba(245, 158, 11, 0.72)",
    vignetteEdge: "rgba(9, 7, 5, 0.54)",
  },
  daylight: {
    center: "#182026",
    edge: "#0E1318",
    glowPrimary: "129, 140, 248",
    glowSecondary: "148, 163, 184",
    halo: "rgba(129, 140, 248, 0.7)",
    vignetteEdge: "rgba(14, 19, 24, 0.48)",
  },
} as const;

export function SharedPreviewPlayer({ snapshot }: SharedPreviewPlayerProps) {
  const patternList = useMemo(() => Object.values(snapshot.patterns), [snapshot.patterns]);
  const hasSongClips = snapshot.songGrid.length > 0;
  const totalSongSteps = Math.max(16, snapshot.totalBars * 16);

  const [isPlaying, setIsPlaying] = useState(false);
  const [hasStartedOnce, setHasStartedOnce] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [masterVolume, setMasterVolume] = useState(0.85);
  const [currentStep, setCurrentStep] = useState(0);
  const [soloPatternId, setSoloPatternId] = useState<string | null>(
    hasSongClips ? null : (patternList[0]?.id ?? null),
  );
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [isExportingWav, setIsExportingWav] = useState(false);
  const [exportRenderStatus, setExportRenderStatus] = useState<OfflineRenderStatus | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const sampledRoutesInSnapshot = useMemo(() => {
    const routes: Array<{ instrumentId: string; mixerTrack: number }> = [];
    const seen = new Set<string>();
    for (const pat of Object.values(snapshot.patterns)) {
      const chs = resolvePatternChannels(pat);
      for (const ch of Object.values(chs)) {
        const instrumentId = ch.instrumentId ?? ch.id;
        if (!isSampledInstrumentId(instrumentId)) continue;
        const mixerTrack = ch.mixerTrack ?? 0;
        const key = `${instrumentId}:${mixerTrack}`;
        if (seen.has(key)) continue;
        seen.add(key);
        routes.push({ instrumentId, mixerTrack });
      }
    }
    return routes;
  }, [snapshot.patterns]);

  const [isLoadingSamples, setIsLoadingSamples] = useState(sampledRoutesInSnapshot.length > 0);

  // Refs synced for the LookaheadScheduler callback
  const audioCtxRef = useRef<AudioContext | null>(null);
  const synthRef = useRef<SynthEngine | null>(null);
  const mixerRef = useRef<MixerEngine | null>(null);
  const sampledRef = useRef<SampledInstrumentEngine | null>(null);
  const preloadPromiseRef = useRef<Promise<void> | null>(null);
  const analyserRef = useRef<AudioAnalyser | null>(null);
  const schedulerRef = useRef<LookaheadScheduler | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const loopEnabledRef = useRef(loopEnabled);
  const soloPatternIdRef = useRef<string | null>(soloPatternId);
  const stepCounterRef = useRef(0);
  const visualQueueRef = useRef<Array<{ time: number; step: number }>>([]);
  const isPlayingRef = useRef(false);

  useEffect(() => {
    loopEnabledRef.current = loopEnabled;
  }, [loopEnabled]);

  useEffect(() => {
    soloPatternIdRef.current = soloPatternId;
  }, [soloPatternId]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    if (!isExportMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isExportingWav) {
        event.preventDefault();
        setIsExportMenuOpen(false);
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || !exportMenuRef.current) return;
      if (!exportMenuRef.current.contains(target) && !isExportingWav) {
        setIsExportMenuOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [isExportMenuOpen, isExportingWav]);

  const exportBaseFilename = sanitizeExportFilename(
    snapshot.studioName,
    `prism-preview-${snapshot.id}`,
  );

  const handleDownloadWav = async () => {
    if (isExportingWav) return;
    setIsExportingWav(true);
    setExportError(null);
    try {
      const roomSnapshot = sharedPreviewToRoomSnapshot(snapshot);
      const wavBlob = await renderProjectToWav(
        roomSnapshot,
        {
          scope: hasSongClips ? "song" : "pattern",
          sampleRate: 48000,
          bitDepth: 24,
        },
        undefined,
        (status) => setExportRenderStatus(status),
      );
      const filename = `${exportBaseFilename}.wav`;
      const url = URL.createObjectURL(wavBlob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setIsExportMenuOpen(false);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Failed to render .wav file.");
    } finally {
      setIsExportingWav(false);
      setExportRenderStatus(null);
    }
  };

  const handleDownloadJson = () => {
    const roomSnapshot = sharedPreviewToRoomSnapshot(snapshot);
    const filename = `${exportBaseFilename}.json`;
    const blob = new Blob([JSON.stringify(roomSnapshot, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setIsExportMenuOpen(false);
  };

  // Apply the shared snapshot's saved theme while viewing this preview
  useEffect(() => {
    const previousTheme = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = snapshot.theme;
    return () => {
      if (previousTheme) {
        document.documentElement.dataset.theme = previousTheme;
      }
    };
  }, [snapshot.theme]);

  // Sync master volume to SynthEngine smoothly
  useEffect(() => {
    const synth = synthRef.current;
    const ctx = audioCtxRef.current;
    if (!synth || !ctx) return;
    synth.masterGain.gain.setTargetAtTime(masterVolume * 0.9, ctx.currentTime, 0.015);
  }, [masterVolume]);

  const stopPlayback = useCallback((resetPosition = false) => {
    schedulerRef.current?.stop();
    mixerRef.current?.setTransportState(false, true);
    sampledRef.current?.stopAll();
    visualQueueRef.current.length = 0;
    setIsPlaying(false);
    if (resetPosition) {
      stepCounterRef.current = 0;
      setCurrentStep(0);
    }
  }, []);

  const ensureAudioEngine = useCallback(() => {
    if (
      audioCtxRef.current &&
      synthRef.current &&
      mixerRef.current &&
      sampledRef.current &&
      analyserRef.current &&
      schedulerRef.current
    ) {
      return {
        ctx: audioCtxRef.current,
        synth: synthRef.current,
        mixer: mixerRef.current,
        sampled: sampledRef.current,
        scheduler: schedulerRef.current,
      };
    }

    const ctx = new AudioContext();
    const mixer = new MixerEngine(ctx, { enableMeters: true });
    mixer.applyState(snapshot.mixer, snapshot.bpm);
    const synth = new SynthEngine(ctx, mixer.getInsertInput(0));
    synth.masterGain.gain.setValueAtTime(masterVolume * 0.9, ctx.currentTime);
    const sampled = new SampledInstrumentEngine(ctx, {
      reverbConvolver: synth.reverbConvolver,
    });
    const analyser = new AudioAnalyser();
    analyser.attachAnalyser(mixer.getMasterAnalyser() ?? synth.analyser);

    const stepDurationSec = secondsPerSixteenth(snapshot.bpm);

    const scheduler = new LookaheadScheduler(
      ctx,
      (event) => {
        const activeSoloId = soloPatternIdRef.current;

        if (activeSoloId) {
          const pattern = snapshot.patterns[activeSoloId];
          if (!pattern) return;
          const patternLen = Math.max(16, pattern.lengthSteps || 16);

          if (!loopEnabledRef.current && stepCounterRef.current >= patternLen) {
            scheduler.stop();
            stepCounterRef.current = 0;
            visualQueueRef.current.length = 0;
            setIsPlaying(false);
            setCurrentStep(0);
            return;
          }

          const localStep = stepCounterRef.current % patternLen;
          schedulePreviewPatternAtStep(
            synth,
            mixer,
            sampled,
            pattern,
            localStep,
            event.time,
            stepDurationSec,
          );
          visualQueueRef.current.push({ time: event.time, step: localStep });
          stepCounterRef.current += 1;
          return;
        }

        // Full Song Mode playback across snapshot.songGrid
        if (!loopEnabledRef.current && stepCounterRef.current >= totalSongSteps) {
          scheduler.stop();
          stepCounterRef.current = 0;
          visualQueueRef.current.length = 0;
          setIsPlaying(false);
          setCurrentStep(0);
          return;
        }

        const effectiveStep = stepCounterRef.current % totalSongSteps;
        const effectiveBar = Math.floor(effectiveStep / 16);

        for (const clip of snapshot.songGrid) {
          if (clip.kind === "booth" || !clip.patternId) continue;
          if (effectiveBar < clip.startBar || effectiveBar >= clip.startBar + clip.lengthBars) {
            continue;
          }
          const pattern = snapshot.patterns[clip.patternId];
          if (!pattern) continue;
          const patternLen = Math.max(16, pattern.lengthSteps || 16);
          const localStep = (((effectiveStep - clip.startBar * 16) % patternLen) + patternLen) % patternLen;
          schedulePreviewPatternAtStep(
            synth,
            mixer,
            sampled,
            pattern,
            localStep,
            event.time,
            stepDurationSec,
          );
        }

        visualQueueRef.current.push({ time: event.time, step: effectiveStep });
        stepCounterRef.current += 1;
      },
      () => snapshot.bpm,
      () => 16,
    );

    audioCtxRef.current = ctx;
    synthRef.current = synth;
    mixerRef.current = mixer;
    sampledRef.current = sampled;
    analyserRef.current = analyser;
    schedulerRef.current = scheduler;

    return { ctx, synth, mixer, sampled, scheduler };
  }, [masterVolume, snapshot.bpm, snapshot.mixer, snapshot.patterns, snapshot.songGrid, totalSongSteps]);

  // Preload any sampled instruments referenced in this shared preview on mount
  useEffect(() => {
    if (sampledRoutesInSnapshot.length === 0) {
      return;
    }

    let cancelled = false;

    try {
      const { mixer, sampled } = ensureAudioEngine();
      const preloadAll = Promise.all(
        sampledRoutesInSnapshot.map((route) =>
          sampled.preload(route.instrumentId, mixer.getInsertInput(route.mixerTrack)),
        ),
      ).then(() => {
        if (!cancelled) {
          setIsLoadingSamples(false);
        }
      });
      preloadPromiseRef.current = preloadAll;
    } catch {
      void Promise.resolve().then(() => {
        if (!cancelled) {
          setIsLoadingSamples(false);
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, [ensureAudioEngine, sampledRoutesInSnapshot]);

  useEffect(() => {
    return () => {
      sampledRef.current?.disposeAll();
    };
  }, []);

  const startPlayback = useCallback(async () => {
    const { ctx, mixer, sampled, scheduler } = ensureAudioEngine();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    if (hasEnabledPrismBeatEffect(snapshot.mixer)) {
      await mixer.ensurePrismBeatWorklet();
    }
    if (sampledRoutesInSnapshot.length > 0) {
      if (!preloadPromiseRef.current) {
        setIsLoadingSamples(true);
        preloadPromiseRef.current = Promise.all(
          sampledRoutesInSnapshot.map((route) =>
            sampled.preload(route.instrumentId, mixer.getInsertInput(route.mixerTrack)),
          ),
        ).then(() => {
          setIsLoadingSamples(false);
        });
      }
      await preloadPromiseRef.current;
    }
    mixer.setTransportState(true, true);
    setHasStartedOnce(true);
    setIsPlaying(true);
    scheduler.start();
  }, [ensureAudioEngine, sampledRoutesInSnapshot, snapshot.mixer]);

  const handleTogglePlay = () => {
    if (isPlaying) {
      stopPlayback(false);
    } else {
      void startPlayback();
    }
  };

  const handleRestart = () => {
    stopPlayback(true);
  };

  const handleSelectPatternCard = (patternId: string) => {
    const isAlreadySolo = soloPatternId === patternId;
    if (isAlreadySolo && hasSongClips) {
      setSoloPatternId(null);
      soloPatternIdRef.current = null;
      stepCounterRef.current = 0;
      setCurrentStep(0);
      return;
    }

    setSoloPatternId(patternId);
    soloPatternIdRef.current = patternId;
    stepCounterRef.current = 0;
    setCurrentStep(0);
    if (!isPlayingRef.current) {
      void startPlayback();
    }
  };

  const handleBackToFullSong = () => {
    if (!hasSongClips) return;
    setSoloPatternId(null);
    soloPatternIdRef.current = null;
    stepCounterRef.current = 0;
    setCurrentStep(0);
  };

  const handleSeekBar = (barIndex: number) => {
    const clampedBar = Math.max(0, Math.min(snapshot.totalBars - 1, barIndex));
    if (soloPatternId !== null && hasSongClips) {
      setSoloPatternId(null);
      soloPatternIdRef.current = null;
    }
    const nextStep = clampedBar * 16;
    stepCounterRef.current = nextStep;
    visualQueueRef.current.length = 0;
    setCurrentStep(nextStep);
  };

  // Cleanup audio context on unmount
  useEffect(() => {
    return () => {
      schedulerRef.current?.stop();
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        void audioCtxRef.current.close();
      }
    };
  }, []);

  // 60fps Dimensional Glass Prism Visualizer + Visual Playhead Sync
  useEffect(() => {
    let rafId = 0;
    let phase = 0;
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    interface LightMote {
      rayIdx: 0 | 1 | 2;
      t: number;
      speed: number;
      jitterY: number;
      size: number;
    }

    const motes: LightMote[] = Array.from({ length: 18 }, (_, i) => ({
      rayIdx: (i % 3) as 0 | 1 | 2,
      t: Math.random(),
      speed: 0.0022 + Math.random() * 0.0038,
      jitterY: (Math.random() - 0.5) * 26,
      size: 1.1 + Math.random() * 1.6,
    }));

    const renderFrame = () => {
      const ctxAudio = audioCtxRef.current;
      if (ctxAudio && visualQueueRef.current.length > 0) {
        let next = visualQueueRef.current[0];
        while (next && next.time <= ctxAudio.currentTime) {
          visualQueueRef.current.shift();
          setCurrentStep(next.step);
          next = visualQueueRef.current[0];
        }
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (width > 0 && height > 0) {
          if (
            canvas.width !== Math.round(width * dpr) ||
            canvas.height !== Math.round(height * dpr)
          ) {
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
          }

          const g = canvas.getContext("2d");
          if (g) {
            g.save();
            g.scale(dpr, dpr);

            const playing = isPlayingRef.current;
            const rawBands = analyserRef.current?.getBands() ?? { bass: 0, mid: 0, treble: 0 };
            const bass = playing ? rawBands.bass : 0;
            const mid = playing ? rawBands.mid : 0;
            const treble = playing ? rawBands.treble : 0;
            const energy = playing
              ? Math.min(1, bass * 0.55 + mid * 0.3 + treble * 0.25)
              : 0.06;

            const motionScale = prefersReducedMotion ? 0.25 : 1;
            phase += (playing ? 0.038 + energy * 0.075 : 0.01) * motionScale;
            const idleBreath = prefersReducedMotion ? 0 : Math.sin(phase * 1.6) * 0.03;

            const cx = width * 0.48;
            const cy = height * 0.52;
            const triSize =
              Math.min(width, height) * (0.285 + bass * 0.045 * motionScale + idleBreath * 0.15);

            // 1. Theme-Tinted Stage Vignette Backdrop (harmonized per theme with high beam contrast)
            const palette =
              STAGE_THEME_PALETTES[snapshot.theme] ?? STAGE_THEME_PALETTES.obsidian;
            const stageGrad = g.createRadialGradient(
              cx,
              cy,
              Math.min(width, height) * 0.08,
              cx,
              cy,
              Math.max(width, height) * 0.72,
            );
            stageGrad.addColorStop(0, palette.center);
            stageGrad.addColorStop(1, palette.edge);
            g.fillStyle = stageGrad;
            g.fillRect(0, 0, width, height);

            // Tight, restrained ambient glow directly behind the prism (~0.12-0.18 idle alpha)
            const ambientRadius = triSize * (1.8 + energy * 0.5);
            const ambientGrad = g.createRadialGradient(cx, cy, 4, cx, cy, ambientRadius);
            ambientGrad.addColorStop(0, `rgba(${palette.glowPrimary}, ${0.13 + energy * 0.14})`);
            ambientGrad.addColorStop(
              0.55,
              `rgba(${palette.glowSecondary}, ${0.05 + energy * 0.07})`,
            );
            ambientGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
            g.fillStyle = ambientGrad;
            g.fillRect(0, 0, width, height);

            // Exact prism vertices
            const apexX = cx;
            const apexY = cy - triSize * 0.96;
            const rightX = cx + triSize * 0.96;
            const rightY = cy + triSize * 0.72;
            const leftX = cx - triSize * 0.96;
            const leftY = cy + triSize * 0.72;

            // Exact entry point on left face (apex -> bottom-left)
            const entryT = 0.56;
            const entryX = apexX + (leftX - apexX) * entryT;
            const entryY = apexY + (leftY - apexY) * entryT;

            // Exact exit points on right face (apex -> bottom-right)
            const exitPoint = (t: number) => ({
              x: apexX + (rightX - apexX) * t,
              y: apexY + (rightY - apexY) * t,
            });
            const exitTop = exitPoint(0.43);
            const exitMid = exitPoint(0.56);
            const exitBot = exitPoint(0.69);

            // 2. Incoming Dry White Beam + Soft Volumetric Sheath
            const beamStartY = entryY + Math.min(34, height * 0.15);
            g.save();
            g.globalCompositeOperation = "lighter";
            g.strokeStyle = `rgba(226, 232, 240, ${0.12 + energy * 0.14})`;
            g.lineWidth = 7 + bass * 4;
            g.lineCap = "round";
            g.beginPath();
            g.moveTo(-4, beamStartY);
            g.lineTo(entryX, entryY);
            g.stroke();

            g.strokeStyle = `rgba(248, 250, 252, ${0.72 + energy * 0.26})`;
            g.lineWidth = 1.8 + bass * 1.4;
            g.shadowColor = "rgba(255, 255, 255, 0.85)";
            g.shadowBlur = 8 + energy * 10;
            g.beginPath();
            g.moveTo(-4, beamStartY);
            g.lineTo(entryX, entryY);
            g.stroke();
            g.restore();

            // 3. Volumetric Beam Cones + Band-Mapped Refracted Waveforms (Right Side)
            const rayConfigs = [
              {
                // Top (Cyan): Treble / Hi-Hats & Sparkle — tighter, faster shimmer
                color: "#22D3EE",
                rgb: "34, 211, 238",
                band: treble,
                exit: exitTop,
                spreadY: -height * 0.25,
                coneSpread: 24,
                amp: (playing ? 3.5 + treble * 20 : 2.5) * motionScale,
                freq: 0.044,
                speed: 3.1,
              },
              {
                // Middle (Violet): Midrange / Chords & Snare
                color: "#A78BFA",
                rgb: "167, 139, 250",
                band: mid,
                exit: exitMid,
                spreadY: 0,
                coneSpread: 30,
                amp: (playing ? 4.5 + mid * 28 : 3.2) * motionScale,
                freq: 0.026,
                speed: 2.2,
              },
              {
                // Bottom (Amber): Bass / Kick — wider, smoother wave + stronger volumetric bloom
                color: "#F59E0B",
                rgb: "245, 158, 11",
                band: bass,
                exit: exitBot,
                spreadY: height * 0.25,
                coneSpread: 38,
                amp: (playing ? 5.5 + bass * 34 : 3.6) * motionScale,
                freq: 0.016,
                speed: 1.45,
              },
            ] as const;

            // 3a. Soft Volumetric Gradient Ribbons / Cones behind waveform lines
            g.save();
            g.globalCompositeOperation = "lighter";
            for (const ray of rayConfigs) {
              const endY = cy + ray.spreadY;
              const spreadAtRight = ray.coneSpread + ray.band * 24;
              const coneGrad = g.createLinearGradient(ray.exit.x, ray.exit.y, width, endY);
              coneGrad.addColorStop(0, `rgba(${ray.rgb}, ${0.15 + ray.band * 0.22})`);
              coneGrad.addColorStop(0.55, `rgba(${ray.rgb}, ${0.06 + ray.band * 0.1})`);
              coneGrad.addColorStop(1, `rgba(${ray.rgb}, 0)`);

              g.fillStyle = coneGrad;
              g.beginPath();
              g.moveTo(ray.exit.x, ray.exit.y - 3.5);
              g.lineTo(width + 4, endY - spreadAtRight);
              g.lineTo(width + 4, endY + spreadAtRight);
              g.lineTo(ray.exit.x, ray.exit.y + 3.5);
              g.closePath();
              g.fill();
            }
            g.restore();

            // 3b. Crisp Band-Mapped Refracted Waveform Lines
            g.save();
            g.globalCompositeOperation = "lighter";
            for (const ray of rayConfigs) {
              const rayGrad = g.createLinearGradient(ray.exit.x, ray.exit.y, width, cy + ray.spreadY);
              rayGrad.addColorStop(0, `rgba(${ray.rgb}, ${0.95})`);
              rayGrad.addColorStop(0.75, `rgba(${ray.rgb}, ${0.65 + ray.band * 0.3})`);
              rayGrad.addColorStop(1, `rgba(${ray.rgb}, 0.15)`);

              g.strokeStyle = rayGrad;
              g.lineWidth = 1.9 + ray.band * 2.1;
              g.shadowColor = ray.color;
              g.shadowBlur = 8 + ray.band * 18;
              g.beginPath();

              const steps = 48;
              for (let i = 0; i <= steps; i += 1) {
                const t = i / steps;
                const x = ray.exit.x + (width - ray.exit.x) * t;
                const baseY = ray.exit.y + (cy + ray.spreadY - ray.exit.y) * t;
                const envelope = Math.sin(t * Math.PI * 0.85);
                const wave = Math.sin(x * ray.freq - phase * ray.speed) * ray.amp * envelope;
                const y = baseY + wave;
                if (i === 0) g.moveTo(x, y);
                else g.lineTo(x, y);
              }
              g.stroke();
            }
            g.restore();

            // 4. Drifting Light Motes along the 3 spectrum rays (respects prefers-reduced-motion)
            if (!prefersReducedMotion) {
              g.save();
              g.globalCompositeOperation = "lighter";
              for (const mote of motes) {
                const ray = rayConfigs[mote.rayIdx];
                if (playing) {
                  mote.t += mote.speed * (1 + ray.band * 1.9);
                  if (mote.t > 1) {
                    mote.t = 0;
                    mote.jitterY = (Math.random() - 0.5) * 28;
                  }
                } else {
                  mote.t += mote.speed * 0.15;
                  if (mote.t > 1) mote.t = 0;
                }

                const x = ray.exit.x + (width - ray.exit.x) * mote.t;
                const baseY = ray.exit.y + (cy + ray.spreadY - ray.exit.y) * mote.t;
                const y = baseY + mote.jitterY * mote.t;
                const fade = Math.sin(mote.t * Math.PI);
                const moteAlpha = fade * (playing ? 0.35 + ray.band * 0.55 : 0.14);

                if (moteAlpha > 0.02) {
                  g.fillStyle = `rgba(${ray.rgb}, ${moteAlpha})`;
                  g.beginPath();
                  g.arc(x, y, mote.size * (1 + ray.band * 0.45), 0, Math.PI * 2);
                  g.fill();
                }
              }
              g.restore();
            }

            // 5. Dimensional Glass Prism Body + Internal Dispersion Fan
            g.save();
            g.beginPath();
            g.moveTo(apexX, apexY);
            g.lineTo(rightX, rightY);
            g.lineTo(leftX, leftY);
            g.closePath();

            // Base frosted glass body gradient
            const glassGrad = g.createLinearGradient(apexX, apexY, cx, rightY);
            glassGrad.addColorStop(0, `rgba(255, 255, 255, ${0.09 + energy * 0.06})`);
            glassGrad.addColorStop(0.5, `rgba(129, 140, 248, ${0.08 + energy * 0.08})`);
            glassGrad.addColorStop(1, "rgba(10, 14, 26, 0.38)");
            g.fillStyle = glassGrad;
            g.fill();

            // Clip inside prism to draw Internal Dispersion Fan
            g.save();
            g.clip();
            g.globalCompositeOperation = "lighter";
            const fanSpans = [
              { from: exitTop, to: exitMid, rgb: "34, 211, 238", band: treble },
              { from: exitMid, to: exitBot, rgb: "167, 139, 250", band: mid },
              {
                from: exitPoint(0.62),
                to: exitPoint(0.76),
                rgb: "245, 158, 11",
                band: bass,
              },
            ];
            for (const fan of fanSpans) {
              const fanGrad = g.createLinearGradient(entryX, entryY, fan.to.x, fan.to.y);
              fanGrad.addColorStop(0, `rgba(255, 255, 255, ${0.16 + energy * 0.14})`);
              fanGrad.addColorStop(0.55, `rgba(${fan.rgb}, ${0.14 + fan.band * 0.16})`);
              fanGrad.addColorStop(1, `rgba(${fan.rgb}, ${0.22 + fan.band * 0.24})`);
              g.fillStyle = fanGrad;
              g.beginPath();
              g.moveTo(entryX, entryY);
              g.lineTo(fan.from.x, fan.from.y);
              g.lineTo(fan.to.x, fan.to.y);
              g.closePath();
              g.fill();
            }
            g.restore();

            // Bass-Reactive Halo + Gradient Prism Stroke
            const strokeGrad = g.createLinearGradient(leftX, apexY, rightX, rightY);
            strokeGrad.addColorStop(0, "#22D3EE");
            strokeGrad.addColorStop(0.52, "#818CF8");
            strokeGrad.addColorStop(1, "#F59E0B");

            g.shadowColor = palette.halo;
            g.shadowBlur = 10 + bass * 26;
            g.lineWidth = 2.1 + bass * 1.4;
            g.lineJoin = "round";
            g.strokeStyle = strokeGrad;
            g.stroke();
            g.restore();

            // Specular Top-Left Glass Bevel Highlight
            const specGrad = g.createLinearGradient(apexX, apexY, leftX, leftY);
            specGrad.addColorStop(0, "rgba(255, 255, 255, 0.62)");
            specGrad.addColorStop(0.45, "rgba(255, 255, 255, 0.24)");
            specGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
            g.strokeStyle = specGrad;
            g.lineWidth = 1.25;
            g.lineCap = "round";
            g.beginPath();
            g.moveTo(apexX, apexY + 1);
            g.lineTo(leftX + 1.5, leftY - 1);
            g.stroke();

            // 6. Entry Impact Bloom Flare (where incoming beam hits left glass face)
            g.save();
            g.globalCompositeOperation = "lighter";
            const flareRadius = 11 + energy * 16;
            const flareGrad = g.createRadialGradient(
              entryX,
              entryY,
              0.5,
              entryX,
              entryY,
              flareRadius,
            );
            flareGrad.addColorStop(0, `rgba(255, 255, 255, ${0.72 + energy * 0.25})`);
            flareGrad.addColorStop(0.35, `rgba(186, 230, 253, ${0.32 + energy * 0.24})`);
            flareGrad.addColorStop(1, "rgba(34, 211, 238, 0)");
            g.fillStyle = flareGrad;
            g.beginPath();
            g.arc(entryX, entryY, flareRadius, 0, Math.PI * 2);
            g.fill();
            g.restore();

            // Outer theme-harmonized stage vignette framing
            const vignette = g.createRadialGradient(
              width * 0.5,
              height * 0.5,
              Math.min(width, height) * 0.34,
              width * 0.5,
              height * 0.5,
              Math.max(width, height) * 0.74,
            );
            vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
            vignette.addColorStop(1, palette.vignetteEdge);
            g.fillStyle = vignette;
            g.fillRect(0, 0, width, height);

            g.restore();
          }
        }
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [snapshot.theme]);

  // Determine currently active pattern IDs for visual highlighting
  const activeSoloPattern = soloPatternId ? snapshot.patterns[soloPatternId] : undefined;
  const totalDisplaySteps = activeSoloPattern
    ? Math.max(16, activeSoloPattern.lengthSteps)
    : totalSongSteps;
  const totalDisplayBars = Math.max(1, Math.ceil(totalDisplaySteps / 16));
  const currentBar = Math.min(totalDisplayBars - 1, Math.floor(currentStep / 16));

  const activePatternIds = useMemo(() => {
    const active = new Set<string>();
    if (soloPatternId) {
      active.add(soloPatternId);
      return active;
    }
    for (const clip of snapshot.songGrid) {
      if (clip.kind === "booth" || !clip.patternId) continue;
      if (currentBar >= clip.startBar && currentBar < clip.startBar + clip.lengthBars) {
        active.add(clip.patternId);
      }
    }
    return active;
  }, [currentBar, snapshot.songGrid, soloPatternId]);

  const trackCount = useMemo(() => {
    if (snapshot.songGrid.length === 0) return 1;
    return Math.max(1, ...snapshot.songGrid.map((c) => c.trackIndex + 1));
  }, [snapshot.songGrid]);

  const playheadPercent =
    totalSongSteps > 0 ? ((currentStep % totalSongSteps) / totalSongSteps) * 100 : 0;

  return (
    <div
      data-theme={snapshot.theme}
      className="flex min-h-screen flex-col bg-[var(--bg-canvas)] font-sans text-[var(--text-primary)]"
    >
      {/* Top Navbar with Centered PrismLogo */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-translucent)] backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-center px-4 py-3">
          <Link href="/" aria-label="Prism Studio home" className="transition hover:opacity-90">
            <PrismLogo size="md" showWordmark={false} />
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        {/* 1. Header Block */}
        <section className="text-center">
          <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl">
            {snapshot.studioName}
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            by <span className="font-semibold text-[var(--text-primary)]">{snapshot.creatorName}</span>{" "}
            <span className="mx-1.5 text-[var(--text-muted)]">&middot;</span>
            <span className="font-mono text-xs font-semibold text-[var(--accent-primary)]">
              {snapshot.bpm} BPM
            </span>
          </p>
        </section>

        {/* 2. Audio-Reactive Prism Visualizer + Frosted-Glass Play / Pause Overlay */}
        <section
          style={{
            backgroundColor: (
              STAGE_THEME_PALETTES[snapshot.theme] ?? STAGE_THEME_PALETTES.obsidian
            ).edge,
          }}
          className={`group relative overflow-hidden rounded-2xl border border-[var(--border-strong)] ${
            snapshot.theme === "daylight"
              ? "shadow-[0_12px_32px_-8px_rgba(15,23,42,0.22)] ring-1 ring-black/5"
              : "shadow-2xl"
          }`}
        >
          <canvas
            ref={canvasRef}
            aria-label="Audio-reactive Prism visualizer"
            className="block h-52 w-full sm:h-64"
          />

          <div
            className={`absolute inset-0 flex items-center justify-center transition-opacity duration-300 ${
              isPlaying
                ? "opacity-0 group-hover:opacity-100"
                : "opacity-100"
            }`}
          >
            <button
              type="button"
              disabled={isLoadingSamples}
              onClick={handleTogglePlay}
              aria-label={
                isLoadingSamples
                  ? "Loading samples"
                  : isPlaying
                    ? "Pause Prism preview"
                    : "Play Prism preview"
              }
              className="inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-black/45 px-6 py-2.5 text-sm font-semibold tracking-wide text-white shadow-[0_8px_32px_rgba(0,0,0,0.45)] backdrop-blur-md transition hover:scale-105 hover:border-white/25 hover:bg-black/60 active:scale-95 disabled:cursor-wait disabled:opacity-85"
            >
              {isLoadingSamples ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  <span>Loading samples...</span>
                </>
              ) : isPlaying ? (
                <>
                  <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden="true">
                    <rect x="6" y="5" width="4" height="14" rx="1" />
                    <rect x="14" y="5" width="4" height="14" rx="1" />
                  </svg>
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <svg
                    viewBox="0 0 24 24"
                    className="h-4 w-4 translate-x-0.5 fill-current"
                    aria-hidden="true"
                  >
                    <path d="M6 4.75a1 1 0 0 1 1.52-.85l11.5 7.25a1 1 0 0 1 0 1.7l-11.5 7.25A1 1 0 0 1 6 19.25V4.75Z" />
                  </svg>
                  <span>{hasStartedOnce ? "Resume Preview" : "Play Prism"}</span>
                </>
              )}
            </button>
          </div>
        </section>

        {/* 3. Playback Player Bar */}
        <section className="daw-panel flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isLoadingSamples}
              onClick={handleTogglePlay}
              aria-label={
                isLoadingSamples
                  ? "Loading samples"
                  : isPlaying
                    ? "Pause preview"
                    : "Play preview"
              }
              style={
                isPlaying
                  ? {
                    backgroundColor: "var(--accent-play)",
                    color: "var(--accent-play-contrast)",
                  }
                  : {
                    backgroundColor: "var(--accent-primary)",
                    color: "var(--accent-primary-contrast)",
                  }
              }
              className="flex h-9 w-10 items-center justify-center rounded-lg font-semibold transition hover:opacity-90 disabled:cursor-wait disabled:opacity-70"
            >
              {isLoadingSamples ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current/30 border-t-current" />
              ) : isPlaying ? (
                <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden="true">
                  <rect x="6" y="5" width="4" height="14" rx="1" />
                  <rect x="14" y="5" width="4" height="14" rx="1" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  className="h-4 w-4 translate-x-0.5 fill-current"
                  aria-hidden="true"
                >
                  <path d="M6 4.75a1 1 0 0 1 1.52-.85l11.5 7.25a1 1 0 0 1 0 1.7l-11.5 7.25A1 1 0 0 1 6 19.25V4.75Z" />
                </svg>
              )}
            </button>

            <button
              type="button"
              onClick={handleRestart}
              aria-label="Stop and restart preview"
              title="Stop & Restart"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="1.5" />
              </svg>
            </button>

            <button
              type="button"
              onClick={() => setLoopEnabled((prev) => !prev)}
              aria-pressed={loopEnabled}
              aria-label={loopEnabled ? "Disable loop" : "Enable loop"}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                loopEnabled
                  ? "border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              Loop
            </button>
          </div>

          {/* Bar & Timecode Readout */}
          <div className="flex items-center gap-3 font-mono text-xs text-[var(--text-secondary)]">
            <span>
              Bar <strong className="text-[var(--text-primary)]">{currentBar + 1}</strong> /{" "}
              {totalDisplayBars}
            </span>
            <span className="text-[var(--text-muted)]">|</span>
            <span>
              {formatStepTime(currentStep, snapshot.bpm)} /{" "}
              {formatStepTime(totalDisplaySteps, snapshot.bpm)}
            </span>
          </div>

          {/* Master Volume Slider + Conditional Export Popover */}
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <span className="font-mono text-[10px] font-semibold uppercase">Vol</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                aria-label="Master volume"
                value={masterVolume}
                onChange={(e) => setMasterVolume(Number(e.target.value))}
                className="daw-range h-1.5 w-24"
              />
              <span className="w-8 text-right font-mono text-[10px]">
                {Math.round(masterVolume * 100)}%
              </span>
            </label>

            {snapshot.allowExport ? (
              <div ref={exportMenuRef} className="relative">
                <button
                  type="button"
                  disabled={isExportingWav}
                  aria-haspopup="menu"
                  aria-expanded={isExportMenuOpen}
                  onClick={() => {
                    setExportError(null);
                    setIsExportMenuOpen((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-primary)] transition hover:border-[var(--accent-primary)] hover:bg-[var(--bg-control-hover)] disabled:opacity-50"
                >
                  <svg
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-3.5 w-3.5"
                    aria-hidden="true"
                  >
                    <path d="M8 2.5v7.5" />
                    <path d="m4.75 7.25 3.25 3.25 3.25-3.25" />
                    <path d="M2.5 13h11" />
                  </svg>
                  <span>
                    {isExportingWav
                      ? exportRenderStatus === "loading-samples"
                        ? "Loading samples..."
                        : "Rendering..."
                      : "Export"}
                  </span>
                </button>

                {isExportMenuOpen ? (
                  <div
                    role="menu"
                    aria-label="Export shared preview"
                    className="absolute top-full right-0 z-40 mt-1.5 w-52 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-2xl"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isExportingWav}
                      onClick={() => void handleDownloadWav()}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-control-hover)] disabled:opacity-50"
                    >
                      <span>
                        {isExportingWav
                          ? exportRenderStatus === "loading-samples"
                            ? "Loading samples..."
                            : "Rendering..."
                          : "Download .wav"}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        24-bit · 48kHz
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isExportingWav}
                      onClick={handleDownloadJson}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-control-hover)] disabled:opacity-50"
                    >
                      <span>Download .json</span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        Session
                      </span>
                    </button>
                    {exportError ? (
                      <p
                        role="alert"
                        className="mt-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-[10px] text-rose-300"
                      >
                        {exportError}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>

        {/* 4. Patterns Strip */}
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Patterns ({patternList.length})
            </h2>
            {soloPatternId && hasSongClips ? (
              <button
                type="button"
                onClick={handleBackToFullSong}
                className="rounded-full border border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 px-3 py-1 text-[11px] font-semibold text-[var(--accent-primary)] transition hover:bg-[var(--accent-primary)]/25"
              >
                &larr; Back to Full Song
              </button>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)]">
                Click a pattern to solo &amp; audition
              </span>
            )}
          </div>

          <div className="daw-scroll flex items-stretch gap-2.5 overflow-x-auto pb-1">
            {patternList.map((pattern) => {
              const isHighlighted = activePatternIds.has(pattern.id);
              const isSolo = soloPatternId === pattern.id;
              const bars = Math.max(1, Math.round(pattern.lengthSteps / 16));
              const patternChannels = Object.values(resolvePatternChannels(pattern));

              return (
                <button
                  key={pattern.id}
                  type="button"
                  onClick={() => handleSelectPatternCard(pattern.id)}
                  style={
                    isHighlighted
                      ? {
                        borderColor: pattern.color,
                        boxShadow: `0 0 14px ${pattern.color}33`,
                      }
                      : undefined
                  }
                  className={`flex min-w-[156px] shrink-0 flex-col gap-2 rounded-xl border bg-[var(--bg-surface)] px-3.5 py-2.5 text-left transition hover:border-[var(--border-strong)] ${
                    isHighlighted ? "" : "border-[var(--border-subtle)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {pattern.name}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                      {bars}b
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {patternChannels.slice(0, 8).map((ch) => (
                        <span
                          key={ch.id}
                          title={ch.name}
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: ch.color }}
                        />
                      ))}
                    </div>
                    {isSolo ? (
                      <span className="rounded bg-[var(--accent-primary)]/20 px-1.5 py-0.5 text-[9px] font-bold text-[var(--accent-primary)] uppercase">
                        Solo
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* 5. Read-Only Song Grid Arrangement */}
        <section className="daw-panel space-y-3 rounded-xl p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Arrangement ({snapshot.totalBars} {snapshot.totalBars === 1 ? "bar" : "bars"})
            </h2>
            <span className="text-[11px] text-[var(--text-muted)]">Click any bar to seek</span>
          </div>

          {!hasSongClips ? (
            <p className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-control)] px-4 py-6 text-center text-xs text-[var(--text-muted)]">
              No Song Grid arrangement clips in this preview — playing{" "}
              <strong className="text-[var(--text-primary)]">
                {patternList[0]?.name ?? "Pattern 1"}
              </strong>
              .
            </p>
          ) : (
            <div className="daw-scroll overflow-x-auto pb-1">
              <div
                className="relative min-w-full"
                style={{ width: `${Math.max(560, snapshot.totalBars * 72)}px` }}
              >
                {/* Clickable Bar Ruler */}
                <div
                  className="mb-1.5 grid gap-1"
                  style={{
                    gridTemplateColumns: `repeat(${snapshot.totalBars}, minmax(0, 1fr))`,
                  }}
                >
                  {Array.from({ length: snapshot.totalBars }, (_, barIdx) => {
                    const isCurrentBar = !soloPatternId && currentBar === barIdx;
                    return (
                      <button
                        key={barIdx}
                        type="button"
                        onClick={() => handleSeekBar(barIdx)}
                        className={`rounded px-1.5 py-1 text-left font-mono text-[10px] font-semibold transition ${
                          isCurrentBar
                            ? "bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]"
                            : "bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        Bar {barIdx + 1}
                      </button>
                    );
                  })}
                </div>

                {/* Arrangement Lanes + Live Playhead */}
                <div className="relative space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--grid-cell)] p-1.5">
                  {Array.from({ length: trackCount }, (_, trackIdx) => {
                    const laneClips = snapshot.songGrid.filter((c) => c.trackIndex === trackIdx);
                    return (
                      <div key={trackIdx} className="relative h-9 w-full rounded bg-[var(--bg-surface)]/40">
                        {laneClips.map((clip) => {
                          const pat = clip.patternId ? snapshot.patterns[clip.patternId] : undefined;
                          if (!pat) return null;
                          const leftPct = (clip.startBar / snapshot.totalBars) * 100;
                          const widthPct = (clip.lengthBars / snapshot.totalBars) * 100;
                          return (
                            <button
                              key={clip.id}
                              type="button"
                              onClick={() => handleSeekBar(clip.startBar)}
                              style={{
                                left: `${leftPct}%`,
                                width: `${widthPct}%`,
                                backgroundColor: `${pat.color}2e`,
                                borderColor: pat.color,
                              }}
                              className="absolute top-0.5 bottom-0.5 flex items-center overflow-hidden rounded-md border px-2 text-left text-[11px] font-semibold text-[var(--text-primary)] transition hover:brightness-110"
                            >
                              <span className="truncate">{pat.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}

                  {/* Live Playhead */}
                  {!soloPatternId ? (
                    <span
                      aria-hidden="true"
                      style={{
                        left: `${playheadPercent}%`,
                        backgroundColor: "var(--accent-primary)",
                        boxShadow: "0 0 10px var(--accent-glow)",
                      }}
                      className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 transition-[left] duration-75"
                    />
                  ) : null}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 6. Bottom CTA Bar */}
        <section className="flex flex-col items-center justify-center gap-3 border-t border-[var(--border-subtle)] pt-6 text-center">
          {snapshot.studioInviteUrl ? (
            <>
              <Link
                href={snapshot.studioInviteUrl}
                style={{
                  backgroundColor: "var(--accent-primary)",
                  color: "var(--accent-primary-contrast)",
                  boxShadow: "0 0 24px var(--accent-glow)",
                }}
                className="inline-flex items-center gap-2 rounded-full px-7 py-3 text-sm font-semibold transition hover:opacity-90"
              >
                <span>Join Live Studio</span>
                <span aria-hidden="true">&rarr;</span>
              </Link>
              <p className="text-xs text-[var(--text-muted)]">
                Jump directly into this producer&apos;s live Prism session
              </p>
            </>
          ) : (
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-6 py-2.5 text-sm font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
            >
              <span>Made with Prism — Start Your Own Studio</span>
              <span aria-hidden="true">&rarr;</span>
            </Link>
          )}
        </section>
      </main>
    </div>
  );
}
