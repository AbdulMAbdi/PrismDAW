"use client";

import { useRef, useState } from "react";
import { isMelodicChannel, resolveChannelPatternVolume } from "@prismdaw/shared";
import { getChannelSortRank } from "@/lib/channelOrder";
import { useJamStore } from "@/store/useJamStore";
import { getAudioEngine } from "@/audio/engineSingleton";
import { midiToFrequency } from "@/audio/synthEngine";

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

// 2 octaves from B4 (MIDI 71) down to C3 (MIDI 48)
const STANDARD_PITCH_ROWS = buildPitchRows(71, 48);
// Bass-friendly range from C4 (MIDI 60) down to C2 (MIDI 36)
const BASS_PITCH_ROWS = buildPitchRows(60, 36);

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

  const gridRef = useRef<HTMLDivElement | null>(null);
  const justDraggedRef = useRef(false);
  const [showGhostNotes, setShowGhostNotes] = useState(true);
  const [scaleRoot, setScaleRoot] = useState<(typeof NOTE_NAMES)[number]>("C");
  const [scaleMode, setScaleMode] = useState<ScaleMode>("Piano Keys (B/W)");

  const activePattern = activePatternId ? patterns[activePatternId] : undefined;
  const melodicChannels = Object.values(channels)
    .filter((ch) => isMelodicChannel(ch))
    .sort((a, b) => getChannelSortRank(a) - getChannelSortRank(b));
  const selectedChannel = channels[selectedPianoChannelId] ?? melodicChannels[0];
  const isBassChannel = selectedChannel?.kind === "bass";
  const pitchRows = isBassChannel ? BASS_PITCH_ROWS : STANDARD_PITCH_ROWS;
  const notes =
    activePattern && selectedChannel
      ? (activePattern.notesByChannel[selectedChannel.id] ?? [])
      : [];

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

  const handleCellClick = async (midi: number, stepIndex: number) => {
    if (!activePattern || !selectedChannel) return;

    upsertPianoNote(activePattern.id, selectedChannel.id, {
      midi,
      startStep: stepIndex,
      durationSteps: Math.min(lastNoteDurationSteps, 16 - stepIndex),
      velocity: 0.85,
    });
    await handleAuditionPitch(midi);
  };

  const handleResizeNoteStart = (noteId: string, startClientX: number) => {
    if (!activePattern || !selectedChannel) return;

    const targetNote = notes.find((n) => n.id === noteId);
    if (!targetNote) return;

    const patternId = activePattern.id;
    const channelId = selectedChannel.id;
    const initialDuration = targetNote.durationSteps;
    const maxDuration = 16 - targetNote.startStep;

    const gridWidth = gridRef.current?.getBoundingClientRect().width ?? 680;
    const stepWidthPx = Math.max(16, (gridWidth - 64) / 16);

    justDraggedRef.current = false;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaPx = moveEvent.clientX - startClientX;
      const deltaSteps = Math.round(deltaPx / stepWidthPx);
      const nextDuration = Math.max(
        1,
        Math.min(maxDuration, initialDuration + deltaSteps),
      );

      if (nextDuration !== initialDuration) {
        justDraggedRef.current = true;
      }

      upsertPianoNote(patternId, channelId, {
        ...targetNote,
        durationSteps: nextDuration,
      });
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const handleDeleteNote = (noteId: string) => {
    if (!activePattern || !selectedChannel) return;
    deletePianoNote(activePattern.id, selectedChannel.id, noteId);
  };

  const totalSteps = Math.max(16, activePattern?.lengthSteps ?? 16);
  const stepIndices = Array.from({ length: totalSteps }, (_, index) => index);
  const activeStepIndex = currentStep % totalSteps;
  const gridTemplateColumns = `64px repeat(${totalSteps}, minmax(36px, 1fr))`;

  return (
    <section className="daw-panel min-w-0 rounded-xl p-3 select-none sm:p-4">
      {/* Header & Melodic Channel Switcher */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div>
          <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
            Piano Roll — {selectedChannel ? selectedChannel.name : "No Instrument"}
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            {isBassChannel ? "C2–C4 (bass range)" : "C3–B4 (2 octaves)"} &middot; {totalSteps}{" "}
            steps &middot; {notes.length} note(s) &middot; Drag note to resize, click to remove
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
        </div>
      </div>

      {/* Scrollable 2-Octave Piano Grid */}
      <div className="daw-scroll max-h-80 w-full overflow-x-auto overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--grid-cell)]">
        <div style={{ minWidth: `max(100%, ${64 + totalSteps * 36}px)` }} className="w-full">
          {/* Step Column Header */}
          <div
            ref={gridRef}
            style={{ gridTemplateColumns }}
            className="sticky top-0 z-20 grid border-b border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] font-mono text-[10px] text-[var(--text-muted)]"
          >
            <div className="sticky left-0 z-30 border-r border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2 py-1.5 text-center font-semibold">
              Pitch
            </div>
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

          {/* Pitch Rows (C2–C4 for bass, C3–B4 for other melodic instruments) */}
          {pitchRows.map((row) => {
            const inScale = isInScale(row.pitchClass, row.isBlackKey);
            const isRoot = isRootPitch(row.pitchClass);

            return (
              <div
                key={row.midi}
                style={{ gridTemplateColumns }}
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

                {/* Dynamic Step Cells */}
                {stepIndices.map((stepIdx) => {
                  const isBeatStart = stepIdx % 4 === 0;
                  const isPlayhead = isPlaying && activeStepIndex === stepIdx;
                  const activeNote = notes.find(
                    (n) =>
                      n.midi === row.midi &&
                      stepIdx >= n.startStep &&
                      stepIdx < n.startStep + n.durationSteps,
                  );
                  const isNoteStart = activeNote?.startStep === stepIdx;
                  const isNoteEnd =
                    activeNote !== undefined &&
                    stepIdx === activeNote.startStep + activeNote.durationSteps - 1;

                  const ghostNote = !activeNote
                    ? ghostNotes.find(
                        (gn) =>
                          gn.midi === row.midi &&
                          stepIdx >= gn.startStep &&
                          stepIdx < gn.startStep + gn.durationSteps,
                      )
                    : undefined;

                  const cellBackgroundColor = activeNote
                    ? selectedChannel?.color
                    : ghostNote
                      ? ghostNote.ghostColor
                      : isPlayhead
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
                      onClick={() => {
                        if (justDraggedRef.current) {
                          justDraggedRef.current = false;
                          return;
                        }
                        if (activeNote) {
                          handleDeleteNote(activeNote.id);
                        } else {
                          void handleCellClick(row.midi, stepIdx);
                        }
                      }}
                      onMouseDown={(e) =>
                        activeNote && handleResizeNoteStart(activeNote.id, e.clientX)
                      }
                      style={{
                        backgroundColor: cellBackgroundColor,
                        opacity: activeNote ? 0.96 : ghostNote ? 0.32 : undefined,
                      }}
                      className={`h-6 text-[9px] font-bold transition ${
                        activeNote
                          ? [
                              "cursor-ew-resize text-slate-950 shadow-sm",
                              isNoteStart ? "rounded-l-sm pl-1 text-left" : "",
                              isNoteEnd
                                ? "rounded-r-sm border-r border-black/30"
                                : "border-r border-black/15",
                            ].join(" ")
                          : ghostNote
                            ? "pointer-events-none border-r border-black/25 text-slate-950"
                            : [
                                isBeatStart
                                  ? "border-r border-[var(--border-subtle)] border-l border-l-[var(--border-strong)]"
                                  : "border-r border-[var(--border-subtle)]",
                                "hover:brightness-110",
                              ].join(" ")
                      }`}
                    >
                      {isNoteStart ? row.label : null}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}