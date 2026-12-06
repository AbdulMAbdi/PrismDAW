"use client";

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import {
  computeMovedNotePosition,
  isMelodicChannel,
  PIANO_ROLL_BASS_CENTER_MIDI,
  PIANO_ROLL_DEFAULT_CENTER_MIDI,
  PIANO_ROLL_MAX_MIDI,
  PIANO_ROLL_MIN_MIDI,
  PIANO_ROLL_SNAP_OPTIONS,
  resolveChannelPatternVolume,
  roundStep,
} from "@prismdaw/shared";
import { getChannelSortRank } from "@/lib/channelOrder";
import { useJamStore } from "@/store/useJamStore";
import { getAudioEngine } from "@/audio/engineSingleton";
import { midiToFrequency } from "@/audio/synthEngine";

type SnapStep = (typeof PIANO_ROLL_SNAP_OPTIONS)[number];

const SNAP_LABELS: Record<SnapStep, string> = {
  1: "1 Step",
  0.5: "1/2 Step",
  0.25: "1/4 Step",
  0.125: "1/8 Step",
};

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
const SCALE_MODES = [
  "Piano Keys (B/W)",
  "Major",
  "Natural Minor",
  "Major Pentatonic",
  "Minor Pentatonic",
  "Dorian",
] as const;
type ScaleMode = (typeof SCALE_MODES)[number];

const SCALE_INTERVALS: Record<Exclude<ScaleMode, "Piano Keys (B/W)">, readonly number[]> = {
  Major: [0, 2, 4, 5, 7, 9, 11],
  "Natural Minor": [0, 2, 3, 5, 7, 8, 10],
  "Major Pentatonic": [0, 2, 4, 7, 9],
  "Minor Pentatonic": [0, 3, 5, 7, 10],
  Dorian: [0, 2, 3, 5, 7, 9, 10],
};

function buildPitchRows(highestMidi: number, lowestMidi: number) {
  return Array.from({ length: highestMidi - lowestMidi + 1 }, (_, idx) => {
    const midi = highestMidi - idx;
    const pitchClass = midi % 12;
    const noteName = NOTE_NAMES[pitchClass] ?? "C";
    const octave = Math.floor(midi / 12) - 1;
    const isBlackKey = noteName.includes("#");
    return {
      midi,
      pitchClass,
      label: `${noteName}${octave}`,
      isBlackKey,
    };
  });
}

// Full 5-octave studio range from C7 (MIDI 96) down to C2 (MIDI 36) — 61 semitones
const PIANO_ROLL_ROWS = buildPitchRows(PIANO_ROLL_MAX_MIDI, PIANO_ROLL_MIN_MIDI);
const PITCH_ROW_HEIGHT_PX = 25; // h-6 (24px) + 1px bottom border
const HEADER_HEIGHT_PX = 28;

export function PianoRoll() {
  const channels = useJamStore((s) => s.channels);
  const patterns = useJamStore((s) => s.patterns);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const currentStep = useJamStore((s) => s.transport.currentStep);
  const isPlaying = useJamStore((s) => s.transport.isPlaying);
  const selectedPianoChannelId = useJamStore((s) => s.selectedPianoChannelId);

  const selectPianoChannel = useJamStore((s) => s.selectPianoChannel);
  const upsertPianoNote = useJamStore((s) => s.upsertPianoNote);
  const deletePianoNote = useJamStore((s) => s.deletePianoNote);
  const lastNoteDurationSteps = useJamStore((s) => s.lastNoteDurationSteps);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const stepHeaderTrackRef = useRef<HTMLDivElement | null>(null);
  const justDraggedRef = useRef(false);
  const lastAutoScrollKeyRef = useRef<string | null>(null);
  const snapOverrideDurationRef = useRef<number | null>(null);

  const [showGhostNotes, setShowGhostNotes] = useState(true);
  const [scaleRoot, setScaleRoot] = useState<(typeof NOTE_NAMES)[number]>("C");
  const [scaleMode, setScaleMode] = useState<ScaleMode>("Piano Keys (B/W)");
  const [snapStep, setSnapStep] = useState<SnapStep>(1);
  const [isExpanded, setIsExpanded] = useState(false);

  const activePattern = activePatternId ? patterns[activePatternId] : undefined;
  const melodicChannels = Object.values(channels)
    .filter((ch) => isMelodicChannel(ch))
    .sort((a, b) => getChannelSortRank(a) - getChannelSortRank(b));
  const selectedChannel = channels[selectedPianoChannelId] ?? melodicChannels[0];
  const notes =
    activePattern && selectedChannel
      ? (activePattern.notesByChannel[selectedChannel.id] ?? [])
      : [];

  const selectedChannelId = selectedChannel?.id ?? "";
  const selectedChannelKind = selectedChannel?.kind;

  // Smart default vertical scroll: center on existing notes, or C3–C4 (C2–C3 for bass) on open/switch
  useEffect(() => {
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl || !selectedChannelId) return;

    const scrollKey = `${activePatternId ?? ""}:${selectedChannelId}`;
    if (lastAutoScrollKeyRef.current === scrollKey) return;
    lastAutoScrollKeyRef.current = scrollKey;

    const currentPattern = activePatternId
      ? useJamStore.getState().patterns[activePatternId]
      : undefined;
    const channelNotes = currentPattern?.notesByChannel[selectedChannelId] ?? [];
    let targetMidi =
      selectedChannelKind === "bass"
        ? PIANO_ROLL_BASS_CENTER_MIDI
        : PIANO_ROLL_DEFAULT_CENTER_MIDI;

    if (channelNotes.length > 0) {
      let minMidi = PIANO_ROLL_MAX_MIDI;
      let maxMidi = PIANO_ROLL_MIN_MIDI;
      for (const note of channelNotes) {
        if (note.midi < minMidi) minMidi = note.midi;
        if (note.midi > maxMidi) maxMidi = note.midi;
      }
      targetMidi = (minMidi + maxMidi) / 2;
    }

    const rowIndex = PIANO_ROLL_MAX_MIDI - targetMidi;
    const viewportHeight = Math.max(0, scrollEl.clientHeight - HEADER_HEIGHT_PX);
    const nextScrollTop = Math.max(
      0,
      Math.round(rowIndex * PITCH_ROW_HEIGHT_PX - viewportHeight / 2 + PITCH_ROW_HEIGHT_PX / 2),
    );

    const frameId = window.requestAnimationFrame(() => {
      scrollEl.scrollTop = nextScrollTop;
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [activePatternId, selectedChannelId, selectedChannelKind]);

  // Escape key exits full-screen Piano Roll overlay without interfering with focused inputs/selects
  useEffect(() => {
    if (!isExpanded) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return;
      }
      e.preventDefault();
      setIsExpanded(false);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isExpanded]);

  const rootPitchClass = NOTE_NAMES.indexOf(scaleRoot);

  const isInScale = (pitchClass: number, isBlackKey: boolean): boolean => {
    if (scaleMode === "Piano Keys (B/W)") {
      return !isBlackKey;
    }
    const intervals = SCALE_INTERVALS[scaleMode];
    const semitoneOffset = (pitchClass - rootPitchClass + 12) % 12;
    return intervals.includes(semitoneOffset);
  };

  const isRootPitch = (pitchClass: number): boolean => {
    if (scaleMode === "Piano Keys (B/W)") return false;
    return pitchClass === rootPitchClass;
  };

  const ghostNotes =
    activePattern && selectedChannel && showGhostNotes
      ? melodicChannels
        .filter((ch) => ch.id !== selectedChannel.id)
        .flatMap((ch) =>
          (activePattern.notesByChannel[ch.id] ?? []).map((note) => ({
            ...note,
            ghostColor: ch.color,
          })),
        )
      : [];

  const handleSelectChannel = (channelId: string) => {
    selectPianoChannel(channelId);
  };

  const handleClearNotes = () => {
    if (!activePattern || !selectedChannel) return;
    for (const note of notes) {
      deletePianoNote(activePattern.id, selectedChannel.id, note.id);
    }
  };

  const handleAuditionPitch = async (midi: number) => {
    if (!selectedChannel) return;

    const { audioCtx, synth } = getAudioEngine();
    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const freqHz = midiToFrequency(midi);
    const vol = resolveChannelPatternVolume(activePattern, selectedChannel);
    const rev = activePattern?.reverbByChannel?.[selectedChannel.id] ?? 0;

    if (selectedChannel.kind === "piano") {
      synth.triggerPiano(now, freqHz, 0.35, 0.8 * vol, rev);
    } else if (selectedChannel.kind === "guitar") {
      synth.triggerGuitar(now, freqHz, 0.45, 0.85 * vol, rev);
    } else if (selectedChannel.kind === "bass") {
      synth.triggerBass(
        selectedChannel.instrumentId ?? "sub-bass",
        now,
        freqHz,
        0.45,
        0.9 * vol,
        rev,
      );
    } else if (selectedChannel.kind === "melodic") {
      synth.triggerMelodic(
        selectedChannel.instrumentId ?? selectedChannel.id,
        now,
        freqHz,
        0.4,
        0.85 * vol,
        rev,
      );
    } else {
      synth.triggerSynthNote(now, freqHz, 0.35, 0.8 * vol, rev);
    }
  };

  const totalSteps = Math.max(16, activePattern?.lengthSteps ?? 16);

  const handleSnapChange = (nextSnap: SnapStep) => {
    setSnapStep(nextSnap);
    snapOverrideDurationRef.current = nextSnap;
  };

  const handleCellClick = async (
    midi: number,
    stepIndex: number,
    event: ReactMouseEvent<HTMLButtonElement>,
  ) => {
    if (!activePattern || !selectedChannel) return;

    const rect = event.currentTarget.getBoundingClientRect();
    const ratioWithinCell =
      rect.width > 0
        ? Math.max(0, Math.min(0.9999, (event.clientX - rect.left) / rect.width))
        : 0;
    const snappedStart = roundStep(
      Math.max(
        0,
        Math.min(
          roundStep(totalSteps - snapStep),
          Math.floor((stepIndex + ratioWithinCell) / snapStep) * snapStep,
        ),
      ),
    );

    const preferredDuration = snapOverrideDurationRef.current ?? lastNoteDurationSteps;
    const maxDuration = roundStep(Math.max(snapStep, totalSteps - snappedStart));
    const durationSteps = roundStep(
      Math.max(snapStep, Math.min(preferredDuration, maxDuration)),
    );

    upsertPianoNote(activePattern.id, selectedChannel.id, {
      midi,
      startStep: snappedStart,
      durationSteps,
      velocity: 0.85,
    });
    await handleAuditionPitch(midi);
  };

  const handleMoveNoteStart = (
    noteId: string,
    startClientX: number,
    startClientY: number,
  ) => {
    if (!activePattern || !selectedChannel) return;

    const targetNote = notes.find((n) => n.id === noteId);
    if (!targetNote) return;

    const patternId = activePattern.id;
    const channelId = selectedChannel.id;
    const initialStartStep = targetNote.startStep;
    const initialMidi = targetNote.midi;

    const trackWidth = stepHeaderTrackRef.current?.getBoundingClientRect().width ?? 616;
    const stepWidthPx = Math.max(16, trackWidth / totalSteps);

    let lastEmittedStartStep = initialStartStep;
    let lastEmittedMidi = initialMidi;
    let lastAuditionTimeMs = 0;
    let movedBeyondThreshold = false;
    justDraggedRef.current = false;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaPxX = moveEvent.clientX - startClientX;
      const deltaPxY = moveEvent.clientY - startClientY;

      if (!movedBeyondThreshold && Math.hypot(deltaPxX, deltaPxY) >= 4) {
        movedBeyondThreshold = true;
        justDraggedRef.current = true;
      }

      const { midi: nextMidi, startStep: nextStartStep } = computeMovedNotePosition({
        initialMidi,
        initialStartStep,
        durationSteps: targetNote.durationSteps,
        totalSteps,
        snapStep,
        deltaPxX,
        deltaPxY,
        stepWidthPx,
        rowHeightPx: PITCH_ROW_HEIGHT_PX,
      });

      if (nextStartStep === lastEmittedStartStep && nextMidi === lastEmittedMidi) {
        return;
      }

      const pitchChanged = nextMidi !== lastEmittedMidi;
      lastEmittedStartStep = nextStartStep;
      lastEmittedMidi = nextMidi;
      justDraggedRef.current = true;

      upsertPianoNote(patternId, channelId, {
        ...targetNote,
        midi: nextMidi,
        startStep: nextStartStep,
      });

      if (pitchChanged) {
        const nowMs = Date.now();
        if (nowMs - lastAuditionTimeMs >= 75) {
          lastAuditionTimeMs = nowMs;
          void handleAuditionPitch(nextMidi);
        }
      }
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (justDraggedRef.current || movedBeyondThreshold) {
        justDraggedRef.current = true;
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 0);
      }
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const handleResizeNoteStart = (noteId: string, startClientX: number) => {
    if (!activePattern || !selectedChannel) return;

    const targetNote = notes.find((n) => n.id === noteId);
    if (!targetNote) return;

    const patternId = activePattern.id;
    const channelId = selectedChannel.id;
    const initialDuration = targetNote.durationSteps;
    const maxDuration = roundStep(Math.max(snapStep, totalSteps - targetNote.startStep));

    const trackWidth = stepHeaderTrackRef.current?.getBoundingClientRect().width ?? 616;
    const stepWidthPx = Math.max(16, trackWidth / totalSteps);

    let lastEmittedDuration = initialDuration;
    justDraggedRef.current = false;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaPx = moveEvent.clientX - startClientX;
      const deltaSteps = roundStep(Math.round(deltaPx / stepWidthPx / snapStep) * snapStep);
      const nextDuration = roundStep(
        Math.max(snapStep, Math.min(maxDuration, initialDuration + deltaSteps)),
      );

      if (nextDuration === lastEmittedDuration) return;

      lastEmittedDuration = nextDuration;
      justDraggedRef.current = true;
      snapOverrideDurationRef.current = null;

      upsertPianoNote(patternId, channelId, {
        ...targetNote,
        durationSteps: nextDuration,
      });
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (justDraggedRef.current) {
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 0);
      }
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const handleDeleteNote = (noteId: string) => {
    if (!activePattern || !selectedChannel) return;
    deletePianoNote(activePattern.id, selectedChannel.id, noteId);
  };

  const stepIndices = Array.from({ length: totalSteps }, (_, index) => index);
  const activeStepIndex = currentStep % totalSteps;
  const rowLayoutColumns = "64px 1fr";
  const stepColumnsTemplate = `repeat(${totalSteps}, minmax(36px, 1fr))`;
  const subStepDivisions = Math.round(1 / snapStep);
  const subStepGuideGradient =
    subStepDivisions > 1
      ? `repeating-linear-gradient(to right, transparent 0, transparent calc(${100 / subStepDivisions}% - 1px), rgba(148, 163, 184, 0.16) calc(${100 / subStepDivisions}% - 1px), rgba(148, 163, 184, 0.16) ${100 / subStepDivisions}%)`
      : undefined;

  return (
    <>
      {isExpanded ? (
        <div
          aria-hidden="true"
          onClick={() => setIsExpanded(false)}
          className="fixed inset-0 z-40 bg-black/65 backdrop-blur-xs"
        />
      ) : null}

      <section
        role={isExpanded ? "dialog" : undefined}
        aria-modal={isExpanded ? true : undefined}
        aria-label={isExpanded ? "Expanded Piano Roll" : undefined}
        className={
          isExpanded
            ? "daw-panel fixed inset-3 z-50 flex min-w-0 flex-col rounded-xl p-3 shadow-2xl select-none sm:inset-5 sm:p-4"
            : "daw-panel min-w-0 rounded-xl p-3 select-none sm:p-4"
        }
      >
        {/* Header & Melodic Channel Switcher */}
        <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div>
            <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
              Piano Roll — {selectedChannel ? selectedChannel.name : "No Instrument"}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              C2–C7 (5 octaves) &middot; {totalSteps} steps &middot; {notes.length} note(s)
              &middot; Drag note to move, right edge to resize, click to remove
            </p>
          </div>

        <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
          <div className="flex flex-wrap rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] p-0.5 text-xs">
            {melodicChannels.map((channel) => {
              const isSelected = selectedChannel?.id === channel.id;
              return (
                <button
                  key={channel.id}
                  type="button"
                  onClick={() => handleSelectChannel(channel.id)}
                  className={`flex items-center gap-1.5 rounded px-2 py-1 font-medium transition sm:px-2.5 ${
                    isSelected
                      ? "bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] shadow-sm"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: channel.color }}
                  />
                  <span>{channel.name}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowGhostNotes((prev) => !prev)}
            style={
              showGhostNotes
                ? {
                    borderColor: "var(--accent-primary)",
                    color: "var(--accent-primary)",
                  }
                : undefined
            }
            className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
              showGhostNotes
                ? "bg-[var(--bg-surface-elevated)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            }`}
          >
            Ghost Notes: {showGhostNotes ? "On" : "Off"}
          </button>

          <select
            aria-label="Snap granularity"
            value={String(snapStep)}
            onChange={(e) => handleSnapChange(Number(e.target.value) as SnapStep)}
            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2 py-1 font-mono text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
          >
            {PIANO_ROLL_SNAP_OPTIONS.map((option) => (
              <option key={option} value={String(option)}>
                Snap: {SNAP_LABELS[option]}
              </option>
            ))}
          </select>

          <select
            aria-label="Scale root note"
            value={scaleRoot}
            onChange={(e) => setScaleRoot(e.target.value as (typeof NOTE_NAMES)[number])}
            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
          >
            {NOTE_NAMES.map((noteName) => (
              <option key={noteName} value={noteName}>
                Root: {noteName}
              </option>
            ))}
          </select>

          <select
            aria-label="Scale shading mode"
            value={scaleMode}
            onChange={(e) => setScaleMode(e.target.value as ScaleMode)}
            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
          >
            {SCALE_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {mode}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleClearNotes}
            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent-stop)] hover:text-[var(--accent-stop)]"
          >
            Clear Notes
          </button>

          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            aria-pressed={isExpanded}
            title={isExpanded ? "Exit Full Screen (Esc)" : "Expand Piano Roll to Full Screen"}
            style={
              isExpanded
                ? {
                    borderColor: "var(--accent-primary)",
                    color: "var(--accent-primary)",
                  }
                : undefined
            }
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
              isExpanded
                ? "bg-[var(--bg-surface-elevated)]"
                : "border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
            }`}
          >
            {isExpanded ? (
              <>
                <svg
                  viewBox="0 0 24 24"
                  className="h-3.5 w-3.5 fill-none stroke-current"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                  <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                  <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                  <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
                </svg>
                <span>Exit Full Screen</span>
              </>
            ) : (
              <>
                <svg
                  viewBox="0 0 24 24"
                  className="h-3.5 w-3.5 fill-none stroke-current"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M15 3h6v6" />
                  <path d="M9 21H3v-6" />
                  <path d="M21 3l-7 7" />
                  <path d="M3 21l7-7" />
                </svg>
                <span>Expand</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Scrollable 5-Octave Piano Grid (C2–C7, 61 rows) */}
      <div
        ref={scrollContainerRef}
        className={`daw-scroll w-full overflow-x-auto overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--grid-cell)] ${
          isExpanded ? "min-h-0 flex-1" : "max-h-80"
        }`}
      >
        <div style={{ minWidth: `max(100%, ${64 + totalSteps * 36}px)` }} className="w-full">
          {/* Step Column Header */}
          <div
            style={{ gridTemplateColumns: rowLayoutColumns }}
            className="sticky top-0 z-20 grid border-b border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] font-mono text-[10px] text-[var(--text-muted)]"
          >
            <div className="sticky left-0 z-30 border-r border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2 py-1.5 text-center font-semibold">
              Pitch
            </div>
            <div
              ref={stepHeaderTrackRef}
              style={{ gridTemplateColumns: stepColumnsTemplate }}
              className="grid"
            >
              {stepIndices.map((stepIdx) => {
                const isBeatStart = stepIdx % 4 === 0;
                const isPlayhead = isPlaying && activeStepIndex === stepIdx;
                return (
                  <div
                    key={stepIdx}
                    style={
                      isPlayhead
                        ? {
                            backgroundColor: "var(--grid-playhead)",
                            color: "var(--accent-primary)",
                          }
                        : undefined
                    }
                    className={`border-r border-[var(--border-subtle)] py-1.5 text-center ${
                      isPlayhead
                        ? "font-bold"
                        : isBeatStart
                          ? "bg-[var(--bg-control)] font-semibold text-[var(--text-primary)]"
                          : ""
                    }`}
                  >
                    {stepIdx + 1}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Pitch Rows (C7 down to C2 — 61 semitones) */}
          {PIANO_ROLL_ROWS.map((row) => {
            const inScale = isInScale(row.pitchClass, row.isBlackKey);
            const isRoot = isRootPitch(row.pitchClass);
            const rowNotes = notes.filter((n) => n.midi === row.midi);
            const rowGhostNotes = ghostNotes.filter((gn) => gn.midi === row.midi);

            return (
              <div
                key={row.midi}
                style={{ gridTemplateColumns: rowLayoutColumns }}
                className="grid border-b border-[var(--border-subtle)]"
              >
                {/* Sticky Left Piano Key Audition Button */}
                <button
                  type="button"
                  onClick={() => void handleAuditionPitch(row.midi)}
                  style={{
                    backgroundColor: isRoot
                      ? "var(--bg-surface)"
                      : inScale
                        ? "var(--grid-key-in-scale)"
                        : "var(--grid-key-out-scale)",
                    backgroundImage: isRoot
                      ? "linear-gradient(var(--grid-key-root), var(--grid-key-root))"
                      : undefined,
                    color: isRoot
                      ? "var(--grid-key-root-text)"
                      : inScale
                        ? "var(--text-primary)"
                        : "var(--text-muted)",
                  }}
                  className="sticky left-0 z-10 flex h-6 items-center justify-between border-r border-[var(--border-strong)] px-2 font-mono text-[10px] transition hover:brightness-110"
                >
                  <span className={isRoot ? "font-bold" : "font-medium"}>{row.label}</span>
                  <span className="text-[9px] opacity-60">{row.midi}</span>
                </button>

                {/* Fractional Note Track: Background Step Cells + Ghost & Active Note Overlays */}
                <div className="relative h-6">
                  {/* Background Integer Step Cells */}
                  <div
                    style={{ gridTemplateColumns: stepColumnsTemplate }}
                    className="grid h-full"
                  >
                    {stepIndices.map((stepIdx) => {
                      const isBeatStart = stepIdx % 4 === 0;
                      const isPlayhead = isPlaying && activeStepIndex === stepIdx;
                      const cellBackgroundColor = isPlayhead
                        ? "var(--grid-playhead)"
                        : isRoot
                          ? "var(--grid-key-root)"
                          : inScale
                            ? isBeatStart
                              ? "var(--grid-cell-alt)"
                              : "var(--grid-key-in-scale)"
                            : "var(--grid-key-out-scale)";

                      return (
                        <button
                          key={stepIdx}
                          type="button"
                          aria-label={`${row.label} step ${stepIdx + 1}`}
                          onClick={(e) => {
                            if (justDraggedRef.current) {
                              justDraggedRef.current = false;
                              return;
                            }
                            void handleCellClick(row.midi, stepIdx, e);
                          }}
                          style={{
                            backgroundColor: cellBackgroundColor,
                            backgroundImage: subStepGuideGradient,
                          }}
                          className={`h-6 transition hover:brightness-110 ${
                            isBeatStart
                              ? "border-r border-[var(--border-subtle)] border-l border-l-[var(--border-strong)]"
                              : "border-r border-[var(--border-subtle)]"
                          }`}
                        />
                      );
                    })}
                  </div>

                  {/* Ghost Notes Overlay (visual-only, clicks pass straight through) */}
                  {rowGhostNotes.map((gn) => {
                    const leftPct = (gn.startStep / totalSteps) * 100;
                    const widthPct = (gn.durationSteps / totalSteps) * 100;
                    return (
                      <span
                        key={`ghost-${gn.id}`}
                        aria-hidden="true"
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          backgroundColor: gn.ghostColor,
                          opacity: 0.24,
                        }}
                        className="pointer-events-none absolute top-0 bottom-0"
                      />
                    );
                  })}

                  {/* Active Channel Notes Overlay (keyed by note.id for fractional placement & multi-note cells) */}
                  {rowNotes.map((note) => {
                    const leftPct = (note.startStep / totalSteps) * 100;
                    const widthPct = (note.durationSteps / totalSteps) * 100;
                    return (
                      <div
                        key={note.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`${row.label} at step ${roundStep(note.startStep + 1)} (${note.durationSteps} step)`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (justDraggedRef.current) {
                            justDraggedRef.current = false;
                            return;
                          }
                          handleDeleteNote(note.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Delete" || e.key === "Backspace") {
                            e.preventDefault();
                            handleDeleteNote(note.id);
                          }
                        }}
                        onMouseDown={(e) => {
                          if (e.button !== 0) return;
                          e.preventDefault();
                          e.stopPropagation();
                          handleMoveNoteStart(note.id, e.clientX, e.clientY);
                        }}
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          minWidth: "4px",
                          backgroundColor: selectedChannel?.color,
                          opacity: 0.96,
                        }}
                        className={`group/note absolute top-[1px] bottom-[1px] z-[5] flex cursor-grab items-center overflow-hidden rounded-sm border-r border-black/30 text-left text-[9px] font-bold text-slate-950 shadow-sm transition-[filter] hover:brightness-110 active:cursor-grabbing ${
                          note.durationSteps >= 0.5 ? "pr-2 pl-1" : "pl-0"
                        }`}
                      >
                        {note.durationSteps >= 0.5 ? (
                          <span className="pointer-events-none truncate">{row.label}</span>
                        ) : null}
                        <span
                          role="presentation"
                          title="Drag right edge to resize duration"
                          onClick={(e) => e.stopPropagation()}
                          onMouseDown={(e) => {
                            if (e.button !== 0) return;
                            e.preventDefault();
                            e.stopPropagation();
                            handleResizeNoteStart(note.id, e.clientX);
                          }}
                          className="absolute top-0 right-0 bottom-0 w-2 max-w-[45%] cursor-ew-resize transition-colors hover:bg-black/20"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
    </>
  );
}