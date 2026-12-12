"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { PrismLogo } from "@/components/PrismLogo";
import {
  pauseTransportPlayback,
  setTransportBpm,
  stopTransportPlayback,
  toggleTransportPlayback,
} from "@/audio/engineSingleton";
import { getAllBoothBuffers } from "@/audio/boothCapture";
import {
  LIVE_MAX_OCTAVE,
  LIVE_MIN_OCTAVE,
  mapQwertyKeyToMidi,
  shouldIgnoreQwertyEvent,
} from "@/audio/liveInputUtils";
import { getLiveNoteInputController } from "@/audio/liveNoteInputController";
import { isWebMidiSupported, type MidiConnectionStatus } from "@/audio/midiInputManager";
import { renderProjectToWav, type OfflineRenderStatus } from "@/audio/offlineRenderer";
import { secondsPerSixteenth } from "@/audio/scheduler";
import { FeedbackModal } from "@/components/daw/FeedbackModal";
import { SharePreviewModal } from "@/components/daw/SharePreviewModal";
import { StudioHelpModal } from "@/components/daw/StudioHelpModal";
import { ThemePicker } from "@/components/daw/ThemePicker";
import { resolveExportFilename } from "@/lib/exportFilename";
import { useJamStore } from "@/store/useJamStore";
import {
  isCustomStudioName,
  normalizeRoomSnapshot,
  sanitizeExportFilename,
  STUDIO_NAME_MAX_LENGTH,
} from "@prismdaw/shared";
import type {
  RoomSnapshot,
  SavedProjectRecord,
  SavedProjectSummary,
  WavBitDepth,
  WavExportOptions,
} from "@prismdaw/shared";

export function formatStepTime(steps: number, bpm: number): string {
  const safeSteps = Number.isFinite(steps) ? Math.max(0, steps) : 0;
  const totalSeconds = Math.floor(safeSteps * secondsPerSixteenth(bpm));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

const DEFAULT_DOCUMENT_TITLE = "Prism — Live Browser Music Studio";

export function TransportBar({ roomId }: { roomId: string }) {
  const songTitle = useJamStore((s) => s.songTitle);
  const renameSong = useJamStore((s) => s.renameSong);
  const isPlaying = useJamStore((s) => s.transport.isPlaying);
  const bpm = useJamStore((s) => s.transport.bpm);
  const playbackMode = useJamStore((s) => s.transport.playbackMode ?? s.transport.mode);
  const loopEnabled = useJamStore((s) => s.transport.loopEnabled);
  const currentStep = useJamStore((s) => s.transport.currentStep);
  const songBar = useJamStore((s) => s.transport.songBar);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const patterns = useJamStore((s) => s.patterns);
  const songClips = useJamStore((s) => s.songClips);

  const setBpm = useJamStore((s) => s.setBpm);
  const setPlaybackMode = useJamStore((s) => s.setPlaybackMode);
  const toggleLoop = useJamStore((s) => s.toggleLoop);
  const isMixerOpen = useJamStore((s) => s.isMixerOpen);
  const toggleMixerOpen = useJamStore((s) => s.toggleMixerOpen);
  const qwertyKeysEnabled = useJamStore((s) => s.qwertyKeysEnabled);
  const toggleQwertyKeys = useJamStore((s) => s.toggleQwertyKeys);
  const qwertyOctave = useJamStore((s) => s.qwertyOctave);
  const setQwertyOctave = useJamStore((s) => s.setQwertyOctave);
  const isNoteRecArmed = useJamStore((s) => s.isNoteRecArmed);
  const toggleNoteRecArmed = useJamStore((s) => s.toggleNoteRecArmed);
  const noteRecMode = useJamStore((s) => s.noteRecMode);
  const setNoteRecMode = useJamStore((s) => s.setNoteRecMode);
  const metronomeEnabled = useJamStore((s) => s.metronomeEnabled);
  const toggleMetronome = useJamStore((s) => s.toggleMetronome);
  const countInEnabled = useJamStore((s) => s.countInEnabled);
  const toggleCountIn = useJamStore((s) => s.toggleCountIn);
  const countInBeat = useJamStore((s) => s.countInBeat);

  const [midiSupported] = useState(() => isWebMidiSupported());
  const [midiStatus, setMidiStatus] = useState<MidiConnectionStatus>(() =>
    isWebMidiSupported() ? "disconnected" : "unsupported",
  );
  const [midiInputNames, setMidiInputNames] = useState<readonly string[]>([]);
  const activeQwertyKeysRef = useRef<Map<string, number>>(new Map());

  const [isEditingBpm, setIsEditingBpm] = useState(false);
  const [bpmDraft, setBpmDraft] = useState(String(bpm));
  const [isEditingStudioName, setIsEditingStudioName] = useState(false);
  const [studioNameDraft, setStudioNameDraft] = useState("");
  const studioNameInputRef = useRef<HTMLInputElement | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  // Save / Load modal state
  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [projects, setProjects] = useState<SavedProjectSummary[]>([]);
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [isSavingProject, setIsSavingProject] = useState(false);
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // WAV Export modal state
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportScope, setExportScope] = useState<WavExportOptions["scope"]>("pattern");
  const [exportSampleRate, setExportSampleRate] = useState<WavExportOptions["sampleRate"]>(48000);
  const [exportBitDepth, setExportBitDepth] = useState<WavBitDepth>(24);
  const [isExportingWav, setIsExportingWav] = useState(false);
  const [exportRenderStatus, setExportRenderStatus] = useState<OfflineRenderStatus | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const [wavFilenameDraft, setWavFilenameDraft] = useState("");
  const [jsonFilenameDraft, setJsonFilenameDraft] = useState("");
  const wavFilenameInputRef = useRef<HTMLInputElement | null>(null);
  const [isHelpModalOpen, setIsHelpModalOpen] = useState(false);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);

  useEffect(() => {
    setTransportBpm(bpm);
  }, [bpm]);

  // Subscribe to Web MIDI manager connection state & device hot-plugs
  useEffect(() => {
    const midiManager = getLiveNoteInputController().getMidiManager();
    return midiManager.subscribe(() => {
      setMidiStatus(midiManager.getStatus());
      setMidiInputNames(midiManager.getConnectedInputNames());
    });
  }, []);

  // QWERTY Keyboard-to-Piano ('Keys' mode) listener
  useEffect(() => {
    const controller = getLiveNoteInputController();
    const heldMap = activeQwertyKeysRef.current;

    if (!qwertyKeysEnabled) {
      if (heldMap.size > 0) {
        heldMap.clear();
        controller.allNotesOff();
      }
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (shouldIgnoreQwertyEvent(event)) return;

      if (event.key === "[") {
        event.preventDefault();
        setQwertyOctave(useJamStore.getState().qwertyOctave - 1);
        return;
      }
      if (event.key === "]") {
        event.preventDefault();
        setQwertyOctave(useJamStore.getState().qwertyOctave + 1);
        return;
      }

      const keyLower = event.key.toLowerCase();
      if (heldMap.has(keyLower)) return;

      const midi = mapQwertyKeyToMidi(event.key, useJamStore.getState().qwertyOctave);
      if (midi === null) return;

      event.preventDefault();
      heldMap.set(keyLower, midi);
      void controller.noteOn(midi, 0.85);
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      const keyLower = event.key.toLowerCase();
      const midi = heldMap.get(keyLower);
      if (midi === undefined) return;
      heldMap.delete(keyLower);
      controller.noteOff(midi);
    };

    const handleWindowBlur = () => {
      heldMap.clear();
      controller.allNotesOff();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleWindowBlur);
      if (heldMap.size > 0) {
        heldMap.clear();
        controller.allNotesOff();
      }
    };
  }, [qwertyKeysEnabled, setQwertyOctave]);

  const handleToggleMidi = async () => {
    if (!midiSupported) return;
    const midiManager = getLiveNoteInputController().getMidiManager();
    if (midiStatus === "connected") {
      midiManager.disconnect();
    } else {
      await midiManager.connect();
    }
  };

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title = isCustomStudioName(songTitle)
      ? `${songTitle} — Prism`
      : DEFAULT_DOCUMENT_TITLE;
    return () => {
      document.title = DEFAULT_DOCUMENT_TITLE;
    };
  }, [songTitle]);

  useEffect(() => {
    if (!isExportModalOpen && !isProjectModalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (isExportModalOpen && !isExportingWav) {
        event.preventDefault();
        setIsExportModalOpen(false);
      } else if (isProjectModalOpen) {
        event.preventDefault();
        setIsProjectModalOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isExportModalOpen, isExportingWav, isProjectModalOpen]);

  const startEditingStudioName = () => {
    setStudioNameDraft(isCustomStudioName(songTitle) ? songTitle : "");
    setIsEditingStudioName(true);
    window.requestAnimationFrame(() => {
      studioNameInputRef.current?.focus();
      studioNameInputRef.current?.select();
    });
  };

  const commitStudioNameDraft = () => {
    renameSong(studioNameDraft);
    setIsEditingStudioName(false);
  };

  const buildCurrentSnapshot = useCallback((): RoomSnapshot => {
    const storeState = useJamStore.getState();
    return {
      roomId,
      songTitle: storeState.songTitle,
      studioName: storeState.songTitle,
      channels: storeState.channels,
      patterns: storeState.patterns,
      songClips: storeState.songClips,
      transport: {
        ...storeState.transport,
        isPlaying: false,
        currentStep: 0,
        songBar: 0,
      },
      shaderUniforms: storeState.shaderUniforms,
      mixer: storeState.mixer,
      presence: storeState.presence,
      chatMessages: storeState.chatMessages,
    };
  }, [roomId]);

  const fetchProjects = useCallback(async () => {
    setIsLoadingProjects(true);
    setErrorMessage(null);
    try {
      const query = new URLSearchParams({ roomId });
      const res = await fetch(`/api/projects?${query.toString()}`, { cache: "no-store" });
      const data = (await res.json()) as {
        projects?: SavedProjectSummary[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to load saved projects.");
      }
      setProjects(Array.isArray(data.projects) ? data.projects : []);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to load saved projects.");
    } finally {
      setIsLoadingProjects(false);
    }
  }, [roomId]);


  const handlePlayPause = () => {
    if (isPlaying) {
      pauseTransportPlayback();
    } else {
      void toggleTransportPlayback();
    }
  };

  const handleStop = () => {
    stopTransportPlayback();
  };

  const commitBpmDraft = () => {
    const parsed = Number(bpmDraft);
    if (Number.isFinite(parsed) && bpmDraft.trim() !== "") {
      setBpm(parsed);
    }
    setIsEditingBpm(false);
  };

  const handleStepBpm = (delta: number) => {
    setIsEditingBpm(false);
    setBpm(bpm + delta);
  };

  const handleSaveLoadClick = () => {
    setStatusMessage(null);
    setErrorMessage(null);
    if (!projectName.trim() && isCustomStudioName(songTitle)) {
      setProjectName(songTitle);
    }
    setJsonFilenameDraft(sanitizeExportFilename(songTitle, roomId));
    setIsProjectModalOpen(true);
    void fetchProjects();
  };

  const handleExportJson = () => {
    const snapshot = buildCurrentSnapshot();
    const filename = resolveExportFilename({
      customName: jsonFilenameDraft,
      studioName: snapshot.studioName ?? snapshot.songTitle,
      roomId,
      extension: "json",
    });
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
      type: "application/json",
    });
    const downloadUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = downloadUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1_000);
    setStatusMessage(`Exported ${filename}.`);
    setErrorMessage(null);
  };

  const handleImportJsonFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      stopTransportPlayback();
      const text = await file.text();
      const parsed = JSON.parse(text) as RoomSnapshot;
      if (!parsed || typeof parsed !== "object" || !parsed.patterns) {
        throw new Error("Invalid Prism session JSON file.");
      }
      const normalized = normalizeRoomSnapshot({ ...parsed, roomId });
      useJamStore.getState().loadProjectSnapshot(normalized);
      setStatusMessage(`Imported "${file.name}".`);
      setErrorMessage(null);
      setIsProjectModalOpen(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to import .json session.");
    }
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = projectName.trim();
    if (!trimmedName) {
      setErrorMessage("Enter a project name before saving.");
      return;
    }

    setIsSavingProject(true);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      const snapshot = buildCurrentSnapshot();

      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId,
          name: trimmedName,
          snapshot,
        }),
      });

      const data = (await res.json()) as {
        project?: SavedProjectRecord;
        error?: string;
      };

      if (!res.ok || !data.project) {
        throw new Error(data.error ?? "Failed to save project.");
      }

      const createdSummary: SavedProjectSummary = {
        id: data.project.id,
        roomId: data.project.roomId,
        name: data.project.name,
        createdAt: data.project.createdAt,
        updatedAt: data.project.updatedAt,
      };

      setProjects((prev) => [createdSummary, ...prev.filter((p) => p.id !== createdSummary.id)]);
      setProjectName("");
      setStatusMessage(`Saved "${data.project.name}" to database.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to save project.");
    } finally {
      setIsSavingProject(false);
    }
  };

  const handleLoadProject = async (projectId: string) => {
    setBusyProjectId(projectId);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      stopTransportPlayback();
      const res = await fetch(`/api/projects/${projectId}`, { cache: "no-store" });
      const data = (await res.json()) as {
        project?: SavedProjectRecord | null;
        error?: string;
      };

      if (!res.ok || !data.project?.snapshot) {
        throw new Error(data.error ?? "Failed to load project.");
      }

      const snap = normalizeRoomSnapshot(data.project.snapshot);
      useJamStore.getState().loadProjectSnapshot(snap);

      setStatusMessage(`Loaded "${data.project.name}".`);
      setIsProjectModalOpen(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to load project.");
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleDeleteProject = async (projectId: string, name: string) => {
    setBusyProjectId(projectId);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      const res = await fetch(`/api/projects/${projectId}`, { method: "DELETE" });
      const data = (await res.json()) as { deleted?: boolean; error?: string };

      if (!res.ok || !data.deleted) {
        throw new Error(data.error ?? "Failed to delete project.");
      }

      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      setStatusMessage(`Deleted "${name}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to delete project.");
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleExportWavClick = () => {
    setExportScope(playbackMode === "song" ? "song" : "pattern");
    setWavFilenameDraft(sanitizeExportFilename(songTitle, roomId));
    setExportError(null);
    setExportSuccess(null);
    setIsExportModalOpen(true);
    window.requestAnimationFrame(() => {
      wavFilenameInputRef.current?.focus();
      wavFilenameInputRef.current?.select();
    });
  };

  const handleConfirmExportWav = async () => {
    if (isExportingWav) return;
    setIsExportingWav(true);
    setExportError(null);
    setExportSuccess(null);

    try {
      const snapshot = buildCurrentSnapshot();
      const options: WavExportOptions = {
        scope: exportScope,
        sampleRate: exportSampleRate,
        bitDepth: exportBitDepth,
      };

      const wavBlob = await renderProjectToWav(
        snapshot,
        options,
        {
          clips: useJamStore.getState().boothClips,
          buffers: getAllBoothBuffers(),
        },
        (status) => setExportRenderStatus(status),
      );
      const filename = resolveExportFilename({
        customName: wavFilenameDraft,
        studioName: snapshot.studioName ?? snapshot.songTitle,
        roomId,
        extension: "wav",
      });

      const downloadUrl = URL.createObjectURL(wavBlob);
      const anchor = document.createElement("a");
      anchor.href = downloadUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();

      window.setTimeout(() => {
        URL.revokeObjectURL(downloadUrl);
      }, 1_000);

      setExportSuccess(`Exported ${filename} (${(wavBlob.size / (1024 * 1024)).toFixed(2)} MB).`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Failed to export .wav file.");
    } finally {
      setIsExportingWav(false);
      setExportRenderStatus(null);
    }
  };

  const activePattern = activePatternId ? patterns[activePatternId] : undefined;
  const patternLengthSteps = Math.max(1, activePattern?.lengthSteps ?? 16);

  const songLengthBars =
    songClips.length > 0
      ? Math.max(...songClips.map((clip) => clip.startBar + clip.lengthBars))
      : 1;

  const totalSteps =
    playbackMode === "song" ? songLengthBars * 16 : patternLengthSteps;

  const displayStep =
    playbackMode === "song"
      ? (currentStep % 16) + 1
      : (currentStep % patternLengthSteps) + 1;
  const displayStepTotal = playbackMode === "song" ? 16 : patternLengthSteps;

  const elapsedTimeLabel = formatStepTime(currentStep, bpm);
  const totalTimeLabel = formatStepTime(totalSteps, bpm);

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-[var(--border-strong)] bg-[var(--bg-surface-translucent)] backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 text-[var(--text-primary)] sm:gap-3 sm:px-4 sm:py-2.5">
          {/* Brand + Room Badge + Transport Controls */}
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
            <div className="flex min-w-0 items-center gap-2 pr-1 sm:gap-2.5">
              <Link
                href="/"
                aria-label="Prism Studio home"
                className="flex shrink-0 items-center rounded-md px-1 py-0.5 transition hover:opacity-90"
              >
                <PrismLogo size="sm" />
              </Link>
              <span className="max-w-[92px] truncate rounded border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)] sm:max-w-none">
                {roomId}
              </span>

              {/* Inline Editable Studio Name */}
              {isEditingStudioName ? (
                <input
                  ref={studioNameInputRef}
                  type="text"
                  value={studioNameDraft}
                  maxLength={STUDIO_NAME_MAX_LENGTH}
                  aria-label="Edit studio name"
                  placeholder="Untitled Studio"
                  onChange={(e) => setStudioNameDraft(e.target.value)}
                  onBlur={commitStudioNameDraft}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitStudioNameDraft();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setIsEditingStudioName(false);
                    }
                  }}
                  className="w-[132px] rounded-md border border-[var(--accent-primary)] bg-[var(--bg-surface)] px-2 py-0.5 text-xs font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none sm:w-[180px]"
                />
              ) : (
                <button
                  type="button"
                  onClick={startEditingStudioName}
                  title={
                    isCustomStudioName(songTitle)
                      ? `${songTitle} — Click to rename studio`
                      : "Click to name this studio"
                  }
                  className="group inline-flex max-w-[120px] items-center gap-1 rounded-md border border-transparent px-1.5 py-0.5 text-left text-xs font-medium transition hover:border-[var(--border-subtle)] hover:bg-[var(--bg-control)] sm:max-w-[180px]"
                >
                  <span
                    className={`truncate ${
                      isCustomStudioName(songTitle)
                        ? "text-[var(--text-primary)]"
                        : "text-[var(--text-muted)]"
                    }`}
                  >
                    {isCustomStudioName(songTitle) ? songTitle : "Untitled Studio"}
                  </span>
                  <svg
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-3 w-3 shrink-0 text-[var(--text-muted)] opacity-60 transition group-hover:text-[var(--accent-primary)] group-hover:opacity-100"
                    aria-hidden="true"
                  >
                    <path d="M11.333 2.667a1.414 1.414 0 0 1 2 2L5.5 12.5 2.5 13.5l1-3 7.833-7.833Z" />
                  </svg>
                </button>
              )}
            </div>

            {/* Hardware Transport Cluster: Play/Pause, Stop, Loop */}
            <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] p-1">
              <button
                type="button"
                onClick={handlePlayPause}
                aria-label={isPlaying ? "Pause playback" : "Start playback"}
                title={isPlaying ? "Pause (Space)" : "Play (Space)"}
                style={
                  isPlaying
                    ? {
                      backgroundColor: "var(--accent-play)",
                      color: "var(--accent-play-contrast)",
                      boxShadow: "0 0 14px var(--accent-glow)",
                    }
                    : undefined
                }
                className={`relative flex h-8 w-9 items-center justify-center rounded-md transition ${isPlaying
                  ? "font-semibold"
                  : "bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)]"
                  }`}
              >
                {isPlaying ? (
                  <svg
                    viewBox="0 0 24 24"
                    className="h-4 w-4 fill-current"
                    aria-hidden="true"
                  >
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
                {isPlaying ? (
                  <span className="absolute -top-0.5 -right-0.5 h-2 w-2 animate-ping rounded-full bg-[var(--accent-primary)] opacity-75" />
                ) : null}
              </button>

              <button
                type="button"
                onClick={handleStop}
                aria-label="Stop playback and reset playhead"
                title="Stop & Reset to Bar 1"
                className="flex h-8 w-8 items-center justify-center rounded-md bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--accent-stop)]"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden="true">
                  <rect x="6" y="6" width="12" height="12" rx="1.5" />
                </svg>
              </button>

              <button
                type="button"
                onClick={toggleLoop}
                aria-pressed={loopEnabled}
                aria-label={loopEnabled ? "Disable loop" : "Enable loop"}
                title={loopEnabled ? "Loop: On" : "Loop: Off"}
                style={
                  loopEnabled
                    ? {
                      backgroundColor: "var(--accent-primary)",
                      color: "var(--accent-primary-contrast)",
                      boxShadow: "0 0 10px var(--accent-glow)",
                    }
                    : undefined
                }
                className={`flex h-8 w-8 items-center justify-center rounded-md transition ${loopEnabled
                  ? "font-semibold"
                  : "bg-[var(--bg-surface-elevated)] text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
                  }`}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-4 w-4 fill-none stroke-current"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m17 2 4 4-4 4" />
                  <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
                  <path d="m7 22-4-4 4-4" />
                  <path d="M21 13v1a4 4 0 0 1-4 4H3" />
                </svg>
              </button>

              {/* Live Quantized Note Recording Arm */}
              <button
                type="button"
                onClick={toggleNoteRecArmed}
                aria-pressed={isNoteRecArmed}
                aria-label={isNoteRecArmed ? "Disarm Note Recording" : "Arm Note Recording"}
                title={
                  isNoteRecArmed
                    ? "Note Rec Armed — play QWERTY Keys or MIDI while playing to record quantized notes"
                    : "Arm Note Rec (Quantized Piano Roll & Drum Recording)"
                }
                className={`flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition ${
                  isNoteRecArmed
                    ? "border-rose-500 bg-rose-500/20 text-rose-400 shadow-[0_0_10px_rgba(244,63,94,0.35)]"
                    : "border-transparent bg-[var(--bg-surface-elevated)] text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    isNoteRecArmed ? "animate-pulse bg-rose-500" : "bg-rose-500/60"
                  }`}
                />
                <span className="hidden sm:inline">Note Rec</span>
              </button>

              {/* Metronome Click Toggle */}
              <button
                type="button"
                onClick={toggleMetronome}
                aria-pressed={metronomeEnabled}
                aria-label={metronomeEnabled ? "Disable metronome click" : "Enable metronome click"}
                title={metronomeEnabled ? "Metronome Click: On" : "Metronome Click: Off"}
                className={`flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition ${
                  metronomeEnabled
                    ? "border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]"
                    : "border-transparent bg-[var(--bg-surface-elevated)] text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span>Click</span>
              </button>

              {/* Optional Grow/Loop Mode + 1-Bar Count-In Toggles (visible when Note Rec is armed) */}
              {isNoteRecArmed ? (
                <>
                  <div
                    role="group"
                    aria-label="Note recording pattern mode"
                    className="flex h-8 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-0.5 font-mono text-[10px] font-semibold"
                  >
                    <button
                      type="button"
                      onClick={() => setNoteRecMode("grow")}
                      aria-pressed={noteRecMode === "grow"}
                      title="Grow mode: auto-expands pattern (+1 bar up to 8 bars) as you play"
                      className={`rounded px-1.5 py-0.5 transition ${
                        noteRecMode === "grow"
                          ? "bg-[var(--accent-primary)] text-[var(--accent-primary-contrast)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      Grow
                    </button>
                    <button
                      type="button"
                      onClick={() => setNoteRecMode("loop")}
                      aria-pressed={noteRecMode === "loop"}
                      title="Loop mode: overdubs within the current pattern length"
                      className={`rounded px-1.5 py-0.5 transition ${
                        noteRecMode === "loop"
                          ? "bg-[var(--accent-secondary)] text-[var(--accent-secondary-contrast)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      Loop
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={toggleCountIn}
                    aria-pressed={countInEnabled}
                    title={countInEnabled ? "1-Bar Count-In: On" : "1-Bar Count-In: Off"}
                    className={`flex h-8 items-center rounded-md border px-1.5 font-mono text-[10px] font-semibold transition ${
                      countInEnabled
                        ? "border-amber-400/60 bg-amber-400/15 text-amber-300"
                        : "border-transparent bg-[var(--bg-surface-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    1-Bar
                  </button>
                </>
              ) : null}
            </div>

            {/* Count-In Indicator (1 · 2 · 3 · 4) */}
            {countInBeat !== null ? (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-400/15 px-2.5 py-1 font-mono text-xs font-bold text-amber-300"
              >
                {[1, 2, 3, 4].map((beat) => (
                  <span
                    key={beat}
                    className={
                      countInBeat === beat
                        ? "scale-110 text-amber-200 underline underline-offset-2"
                        : "opacity-40"
                    }
                  >
                    {beat}
                  </span>
                ))}
              </div>
            ) : null}

            {/* Validated Numeric BPM Control (40-240) */}
            <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-1">
              <label
                htmlFor="bpm-input"
                className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase"
              >
                BPM
              </label>
              <button
                type="button"
                onClick={() => handleStepBpm(-1)}
                aria-label="Decrease BPM"
                title="Decrease BPM"
                className="flex h-6 w-5 items-center justify-center rounded bg-[var(--bg-surface-elevated)] text-xs font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
              >
                -
              </button>
              <input
                id="bpm-input"
                type="number"
                inputMode="numeric"
                min={40}
                max={240}
                value={isEditingBpm ? bpmDraft : String(bpm)}
                onFocus={() => {
                  setBpmDraft(String(bpm));
                  setIsEditingBpm(true);
                }}
                onChange={(e) => setBpmDraft(e.target.value)}
                onBlur={commitBpmDraft}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    commitBpmDraft();
                    e.currentTarget.blur();
                  } else if (e.key === "Escape") {
                    setIsEditingBpm(false);
                    e.currentTarget.blur();
                  }
                }}
                className="w-12 bg-transparent text-center font-mono text-sm font-semibold text-[var(--text-primary)] focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
              <button
                type="button"
                onClick={() => handleStepBpm(1)}
                aria-label="Increase BPM"
                title="Increase BPM"
                className="flex h-6 w-5 items-center justify-center rounded bg-[var(--bg-surface-elevated)] text-xs font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
              >
                +
              </button>
            </div>
          </div>

          {/* Pattern vs. Song Mode Switcher */}
          <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] p-1">
            {(["pattern", "song"] as const).map((item) => {
              const isActive = playbackMode === item;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setPlaybackMode(item)}
                  style={
                    isActive
                      ? {
                        backgroundColor: "var(--accent-secondary)",
                        color: "var(--accent-secondary-contrast)",
                      }
                      : undefined
                  }
                  className={`rounded-md px-3 py-1 text-xs font-semibold capitalize transition ${isActive
                    ? "shadow-sm"
                    : "text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
                    }`}
                >
                  {item}
                </button>
              );
            })}
          </div>

          {/* Step / Bar Readout + Actions + Theme Switcher */}
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-1 font-mono text-[11px] text-[var(--text-muted)] sm:gap-2 sm:px-3 sm:py-1.5 sm:text-xs">
              {playbackMode === "song" ? (
                <>
                  <span>BAR</span>
                  <span className="font-semibold text-[var(--accent-primary)]">
                    {String(songBar + 1).padStart(2, "0")}
                  </span>
                  <span className="text-[var(--border-strong)]">|</span>
                </>
              ) : null}
              <span>STEP</span>
              <span className="font-semibold text-[var(--text-primary)]">
                {String(displayStep).padStart(2, "0")}
              </span>
              <span>/ {displayStepTotal}</span>
              <span className="text-[var(--border-strong)]">|</span>
              <span className="font-semibold text-[var(--text-primary)]">{elapsedTimeLabel}</span>
              <span>/ {totalTimeLabel}</span>
            </div>

            {/* QWERTY Keys Mode + Octave Selector + Web MIDI */}
            <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] p-0.5">
              <button
                type="button"
                aria-pressed={qwertyKeysEnabled}
                onClick={toggleQwertyKeys}
                title="QWERTY Keyboard-to-Piano (Z–M lower, Q–I upper, [ / ] octave)"
                className={`rounded-md px-2 py-1 text-xs font-semibold transition ${
                  qwertyKeysEnabled
                    ? "bg-[var(--accent-primary)] text-[var(--accent-primary-contrast)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                Keys
              </button>
              {qwertyKeysEnabled ? (
                <div className="flex items-center gap-0.5 px-0.5 font-mono text-[10px]">
                  <button
                    type="button"
                    disabled={qwertyOctave <= LIVE_MIN_OCTAVE}
                    onClick={() => setQwertyOctave(qwertyOctave - 1)}
                    aria-label="Octave down"
                    title="Octave down ([)"
                    className="flex h-5 w-4 items-center justify-center rounded bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
                  >
                    -
                  </button>
                  <span className="w-6 text-center font-semibold text-[var(--text-primary)]">
                    C{qwertyOctave}
                  </span>
                  <button
                    type="button"
                    disabled={qwertyOctave >= LIVE_MAX_OCTAVE}
                    onClick={() => setQwertyOctave(qwertyOctave + 1)}
                    aria-label="Octave up"
                    title="Octave up (])"
                    className="flex h-5 w-4 items-center justify-center rounded bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
                  >
                    +
                  </button>
                </div>
              ) : null}

              <button
                type="button"
                disabled={!midiSupported}
                onClick={() => void handleToggleMidi()}
                title={
                  !midiSupported
                    ? "Hardware MIDI requires Chrome, Edge, or Firefox"
                    : midiStatus === "connected"
                      ? midiInputNames.length > 0
                        ? `MIDI Connected: ${midiInputNames.join(", ")} (click to disconnect)`
                        : "MIDI Active — plug in a USB/Bluetooth MIDI controller"
                      : "Connect Hardware MIDI Controller"
                }
                className={`rounded-md px-2 py-1 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  midiStatus === "connected"
                    ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/50"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                MIDI{midiStatus === "connected" && midiInputNames.length > 0 ? ` (${midiInputNames.length})` : ""}
              </button>
            </div>

            <button
              type="button"
              aria-pressed={isMixerOpen}
              onClick={toggleMixerOpen}
              title="Toggle Mixer panel (Master + Inserts 1–12)"
              style={
                isMixerOpen
                  ? {
                    borderColor: "var(--accent-primary)",
                    backgroundColor: "var(--accent-primary)",
                    color: "var(--accent-primary-contrast)",
                  }
                  : undefined
              }
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                isMixerOpen
                  ? "shadow-sm"
                  : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              }`}
            >
              Mixer
            </button>

            <button
              type="button"
              onClick={handleSaveLoadClick}
              title="Save or load project snapshot"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              Save / Load
            </button>

            <button
              type="button"
              onClick={handleExportWavClick}
              disabled={isExportingWav}
              title="Export pattern or song to .wav"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-primary)] transition hover:border-[var(--accent-primary)] disabled:opacity-50"
            >
              {isExportingWav
                ? exportRenderStatus === "loading-samples"
                  ? "Loading samples..."
                  : "Rendering..."
                : "Export .wav"}
            </button>

            <button
              type="button"
              onClick={() => setIsShareModalOpen(true)}
              title="Create a read-only playable preview link"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-secondary)] transition hover:border-[var(--accent-secondary)]"
            >
              Share
            </button>

            <button
              type="button"
              onClick={() => setIsHelpModalOpen(true)}
              aria-label="Open Prism Studio Help"
              title="Controls, shortcuts & workflow guide"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <span
                aria-hidden="true"
                className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-current font-mono text-[10px] leading-none"
              >
                ?
              </span>
              <span>Help</span>
            </button>

            <ThemePicker />
          </div>
        </div>

        {/* Subtle bottom accent hairline */}
        <div
          className="h-[1px] w-full opacity-50"
          style={{
            background:
              "linear-gradient(90deg, transparent 0%, var(--accent-primary) 35%, var(--accent-secondary) 65%, transparent 100%)",
          }}
        />
      </header>

      {/* Help & Feedback Modals */}
      <StudioHelpModal
        isOpen={isHelpModalOpen}
        onClose={() => setIsHelpModalOpen(false)}
        onOpenFeedback={() => {
          setIsHelpModalOpen(false);
          setIsFeedbackModalOpen(true);
        }}
      />

      <FeedbackModal
        isOpen={isFeedbackModalOpen}
        onClose={() => setIsFeedbackModalOpen(false)}
      />

      <SharePreviewModal
        isOpen={isShareModalOpen}
        roomId={roomId}
        onClose={() => setIsShareModalOpen(false)}
      />

      {/* Save / Load Project Modal */}

      {isProjectModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Save or Load Project"
          onClick={() => setIsProjectModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-5 text-[var(--text-primary)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
              <div>
                <h2 className="text-sm font-bold">Saved Projects in This Studio</h2>
                <p className="font-mono text-[11px] text-[var(--text-muted)]">
                  Studio ID: {roomId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsProjectModalOpen(false)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Close
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveProject(e)} className="mt-4 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Project name (e.g. Late Night Arp v1)"
                maxLength={120}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={isSavingProject}
                className="rounded-lg bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-primary-contrast)] transition hover:opacity-90 disabled:opacity-50"
              >
                {isSavingProject ? "Saving..." : "Save Snapshot"}
              </button>
            </form>

            {/* Local .json File Export / Import */}
            <div className="mt-3 space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] p-3">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="json-export-filename"
                  className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase"
                >
                  Local JSON Export Filename
                </label>
                <button
                  type="button"
                  onClick={() => jsonFileInputRef.current?.click()}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  Import .json
                </button>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="flex min-w-0 flex-1 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] focus-within:border-[var(--accent-primary)]">
                  <input
                    id="json-export-filename"
                    type="text"
                    value={jsonFilenameDraft}
                    maxLength={64}
                    placeholder={sanitizeExportFilename(songTitle, roomId)}
                    onChange={(e) => setJsonFilenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleExportJson();
                      }
                    }}
                    className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                  />
                  <span className="flex shrink-0 items-center border-l border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[11px] text-[var(--text-muted)] select-none">
                    .json
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                >
                  Export .json
                </button>
              </div>
              <input
                ref={jsonFileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(e) => void handleImportJsonFile(e)}
                className="hidden"
              />
            </div>

            {statusMessage ? (
              <p className="mt-2.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-300">
                {statusMessage}
              </p>
            ) : null}

            {errorMessage ? (
              <p className="mt-2.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300">
                {errorMessage}
              </p>
            ) : null}

            <div className="mt-4 max-h-64 space-y-2 overflow-y-auto pr-1">
              {isLoadingProjects ? (
                <p className="py-6 text-center text-xs text-[var(--text-muted)]">
                  Loading saved projects...
                </p>
              ) : projects.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--text-muted)]">
                  No saved projects in this studio yet.
                </p>
              ) : (
                projects.map((proj) => {
                  const isBusy = busyProjectId === proj.id;
                  return (
                    <div
                      key={proj.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                          {proj.name}
                        </p>
                        <p className="font-mono text-[10px] text-[var(--text-muted)]">
                          {new Date(proj.updatedAt).toLocaleString()}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleLoadProject(proj.id)}
                          className="rounded-md bg-[var(--accent-secondary)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-secondary-contrast)] transition hover:opacity-90 disabled:opacity-50"
                        >
                          {isBusy ? "..." : "Load"}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeleteProject(proj.id, proj.name)}
                          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2 py-1 text-xs font-semibold text-[var(--text-muted)] transition hover:text-rose-400 disabled:opacity-50"
                        >
                          Del
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Export .wav Modal */}
      {isExportModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Export Audio as WAV"
          onClick={() => {
            if (!isExportingWav) setIsExportModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-5 text-[var(--text-primary)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
              <div>
                <h2 className="text-sm font-bold">Export Audio (.wav)</h2>
                <p className="font-mono text-[11px] text-[var(--text-muted)]">
                  Offline PCM Render • {bpm} BPM
                </p>
              </div>
              <button
                type="button"
                disabled={isExportingWav}
                onClick={() => setIsExportModalOpen(false)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                Close
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label
                  htmlFor="wav-export-filename"
                  className="mb-1.5 block text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase"
                >
                  File Name
                </label>
                <div className="flex overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] focus-within:border-[var(--accent-primary)]">
                  <input
                    id="wav-export-filename"
                    ref={wavFilenameInputRef}
                    type="text"
                    value={wavFilenameDraft}
                    disabled={isExportingWav}
                    maxLength={64}
                    placeholder={sanitizeExportFilename(songTitle, roomId)}
                    onChange={(e) => setWavFilenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleConfirmExportWav();
                      }
                    }}
                    className="min-w-0 flex-1 bg-transparent px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-50"
                  />
                  <span className="flex shrink-0 items-center border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11px] text-[var(--text-muted)] select-none">
                    .wav
                  </span>
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  Export Scope
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(["pattern", "song"] as const).map((scope) => {
                    const isSelected = exportScope === scope;
                    return (
                      <button
                        key={scope}
                        type="button"
                        disabled={isExportingWav}
                        onClick={() => setExportScope(scope)}
                        style={
                          isSelected
                            ? {
                              backgroundColor: "var(--accent-secondary)",
                              color: "var(--accent-secondary-contrast)",
                            }
                            : undefined
                        }
                        className={`rounded-lg border px-3 py-2 font-semibold capitalize transition ${isSelected
                          ? "border-transparent shadow-sm"
                          : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                      >
                        {scope === "pattern"
                          ? `Active Pattern (${activePattern?.name ?? "Pattern 1"})`
                          : `Full Song (${songClips.length} ${songClips.length === 1 ? "clip" : "clips"})`}
                      </button>
                    );
                  })}
                </div>
                {exportScope === "song" && songClips.length === 0 ? (
                  <p className="mt-1.5 text-[11px] text-amber-300">
                    No clips placed in the Song Grid yet—exporting will render 1 empty bar.
                  </p>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-1 block text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                    Sample Rate
                  </span>
                  <select
                    value={exportSampleRate}
                    disabled={isExportingWav}
                    onChange={(e) =>
                      setExportSampleRate(Number(e.target.value) as WavExportOptions["sampleRate"])
                    }
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                  >
                    <option value={44100}>44,100 Hz (CD)</option>
                    <option value={48000}>48,000 Hz (Studio)</option>
                  </select>
                </label>

                <label className="block">
                  <span className="mb-1 block text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                    Bit Depth
                  </span>
                  <select
                    value={exportBitDepth}
                    disabled={isExportingWav}
                    onChange={(e) => setExportBitDepth(Number(e.target.value) as WavBitDepth)}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                  >
                    <option value={16}>16-bit PCM</option>
                    <option value={24}>24-bit PCM</option>
                  </select>
                </label>
              </div>
            </div>

            {exportSuccess ? (
              <p className="mt-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-300">
                {exportSuccess}
              </p>
            ) : null}

            {exportError ? (
              <p className="mt-3 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300">
                {exportError}
              </p>
            ) : null}

            <div className="mt-5 flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
              <button
                type="button"
                disabled={isExportingWav}
                onClick={() => setIsExportModalOpen(false)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isExportingWav}
                onClick={() => void handleConfirmExportWav()}
                className="rounded-lg bg-[var(--accent-primary)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-primary-contrast)] transition hover:opacity-90 disabled:opacity-50"
              >
                {isExportingWav
                  ? exportRenderStatus === "loading-samples"
                    ? "Loading samples..."
                    : "Rendering .wav..."
                  : "Download .wav"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}