"use client";

import { useRef, useState } from "react";
import type { ChannelKind } from "@prismdaw/shared";
import { useJamStore } from "@/store/useJamStore";
import { getAudioEngine } from "@/audio/engineSingleton";
import { midiToFrequency } from "@/audio/synthEngine";

const MELODIC_KINDS: readonly ChannelKind[] = ["piano", "guitar", "synth"];
const STEP_INDICES = Array.from({ length: 16 }, (_, index) => index);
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

// 2 octaves from B4 (MIDI 71) down to C3 (MIDI 48)
const PITCH_ROWS = Array.from({ length: 24 }, (_, idx) => {
  const midi = 71 - idx;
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
  const melodicChannels = Object.values(channels).filter((ch) =>
    MELODIC_KINDS.includes(ch.kind),
  );
  const selectedChannel = channels[selectedPianoChannelId] ?? melodicChannels[0];
  const notes =
    activePattern && selectedChannel
      ? (activePattern.notesByChannel[selectedChannel.id] ?? [])
      : [];

  // TODO(ui): collect notes from other melodic channels in activePattern.notesByChannel and render faded non-blocking (pointer-events-none) notes in each instrument's color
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

    if (selectedChannel.kind === "piano") {
      synth.triggerPiano(now, freqHz, 0.35, 0.8);
    } else if (selectedChannel.kind === "guitar") {
      synth.triggerGuitar(now, freqHz, 0.45, 0.85);
    } else {
      synth.triggerSynthNote(now, freqHz, 0.8);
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

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-4 select-none">
      {/* Header & Melodic Channel Switcher */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold tracking-wide text-zinc-200 uppercase">
            Piano Roll — {selectedChannel ? selectedChannel.name : "No Instrument"}
          </h2>
          <p className="text-xs text-zinc-400">
            C3–B4 (2 octaves) &middot; {notes.length} note(s) &middot; Drag note to
            resize, click to remove
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
            {melodicChannels.map((channel) => {
              const isSelected = selectedChannel?.id === channel.id;
              return (
                <button
                  key={channel.id}
                  type="button"
                  onClick={() => handleSelectChannel(channel.id)}
                  className={`flex items-center gap-1.5 rounded px-2.5 py-1 transition ${isSelected
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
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
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${showGhostNotes
              ? "border-cyan-500/60 bg-cyan-500/15 text-cyan-200"
              : "border-zinc-700 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
              }`}
          >
            Ghost Notes: {showGhostNotes ? "On" : "Off"}
          </button>

          <select
            aria-label="Scale root note"
            value={scaleRoot}
            onChange={(e) => setScaleRoot(e.target.value as (typeof NOTE_NAMES)[number])}
            className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-200 focus:border-cyan-500 focus:outline-none"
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
            className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-200 focus:border-cyan-500 focus:outline-none"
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
            className="rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-medium text-zinc-300 transition hover:border-rose-500/60 hover:text-rose-300"
          >
            Clear Notes
          </button>
        </div>
      </div>

      {/* Scrollable 2-Octave Piano Grid */}
      <div className="max-h-80 overflow-auto rounded-md border border-zinc-800 bg-zinc-950">
        <div className="min-w-[680px]">
          {/* Step Column Header */}
          <div
            ref={gridRef}
            className="sticky top-0 z-10 grid grid-cols-[64px_repeat(16,minmax(0,1fr))] border-b border-zinc-800 bg-zinc-900/95 text-[10px] font-mono text-zinc-400"
          >
            <div className="border-r border-zinc-800 px-2 py-1.5 text-center">Pitch</div>
            {STEP_INDICES.map((stepIdx) => {
              const isBeatStart = stepIdx % 4 === 0;
              const isPlayhead = isPlaying && currentStep === stepIdx;
              return (
                <div
                  key={stepIdx}
                  className={`border-r border-zinc-800/70 py-1.5 text-center ${isPlayhead
                    ? "bg-cyan-500/20 font-semibold text-cyan-300"
                    : isBeatStart
                      ? "bg-zinc-800/40 text-zinc-200"
                      : ""
                    }`}
                >
                  {stepIdx + 1}
                </div>
              );
            })}
          </div>

          {/* 2-Octave Pitch Rows (B4 down to C3) */}
          {PITCH_ROWS.map((row) => {
            const inScale = isInScale(row.pitchClass, row.isBlackKey);
            const isRoot = isRootPitch(row.pitchClass);

            return (
              <div
                key={row.midi}
                className="grid grid-cols-[64px_repeat(16,minmax(0,1fr))] border-b border-zinc-900"
              >
                {/* Left Piano Key Audition Button */}
                <button
                  type="button"
                  onClick={() => void handleAuditionPitch(row.midi)}
                  className={`flex h-6 items-center justify-between border-r border-zinc-800 px-2 font-mono text-[10px] transition hover:bg-cyan-500/20 ${isRoot
                    ? "bg-amber-500/15 font-semibold text-amber-200"
                    : inScale
                      ? "bg-zinc-900/80 text-zinc-300"
                      : "bg-zinc-950 text-zinc-500"
                    }`}
                >
                  <span>{row.label}</span>
                  <span className="text-[9px] text-zinc-600">{row.midi}</span>
                </button>

                {/* 16 Step Cells */}
                {STEP_INDICES.map((stepIdx) => {
                  const isBeatStart = stepIdx % 4 === 0;
                  const isPlayhead = isPlaying && currentStep === stepIdx;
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
                      : undefined;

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
                        opacity: activeNote ? 0.95 : ghostNote ? 0.25 : undefined,
                      }}
                      className={`h-6 text-[9px] font-bold transition ${activeNote
                        ? [
                          "cursor-ew-resize text-zinc-950",
                          isNoteStart ? "rounded-l-sm pl-1 text-left" : "",
                          isNoteEnd
                            ? "rounded-r-sm border-r border-white/40"
                            : "border-r border-black/15",
                        ].join(" ")
                        : ghostNote
                          ? "pointer-events-none border-r border-black/20 text-white/70"
                          : [
                            "border-r border-zinc-900/90",
                            isPlayhead
                              ? "bg-cyan-500/10"
                              : isRoot
                                ? "bg-amber-500/10 hover:bg-zinc-800/70"
                                : inScale
                                  ? isBeatStart
                                    ? "bg-zinc-900/50 hover:bg-zinc-800/70"
                                    : "bg-zinc-900/25 hover:bg-zinc-800/70"
                                  : "bg-zinc-950 hover:bg-zinc-800/70",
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