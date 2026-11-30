"use client";

import type { ChannelKind } from "@prismdaw/shared";
import { useJamStore } from "@/store/useJamStore";

const MELODIC_KINDS: readonly ChannelKind[] = ["piano", "guitar", "synth"];
const STEP_INDICES = Array.from({ length: 16 }, (_, index) => index);
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

// 2 octaves from B4 (MIDI 71) down to C3 (MIDI 48)
const PITCH_ROWS = Array.from({ length: 24 }, (_, idx) => {
  const midi = 71 - idx;
  const noteName = NOTE_NAMES[midi % 12] ?? "C";
  const octave = Math.floor(midi / 12) - 1;
  const isBlackKey = noteName.includes("#");
  return {
    midi,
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

  const activePattern = activePatternId ? patterns[activePatternId] : undefined;
  const melodicChannels = Object.values(channels).filter((ch) => MELODIC_KINDS.includes(ch.kind));
  const selectedChannel = channels[selectedPianoChannelId] ?? melodicChannels[0];
  const notes =
    activePattern && selectedChannel
      ? (activePattern.notesByChannel[selectedChannel.id] ?? [])
      : [];

  const handleSelectChannel = (channelId: string) => {
    // TODO(ui): call selectPianoChannel(channelId) to switch active Piano Roll instrument
    void channelId;
  };

  const handleClearNotes = () => {
    // TODO(ui): delete all notes for activePattern and selectedChannel via deletePianoNote
  };

  const handleAuditionPitch = (midi: number) => {
    // TODO(ui): audition pitch row via SynthEngine (piano/guitar/synth) on key press
    void midi;
  };

  const handleCellClick = (midi: number, stepIndex: number) => {
    // TODO(ui): place or toggle a PianoNote via upsertPianoNote / deletePianoNote and audition note
    void midi;
    void stepIndex;
  };

  const handleResizeNoteStart = (noteId: string) => {
    // TODO(ui): support horizontal drag resizing of PianoNote durationSteps
    void noteId;
  };

  const handleDeleteNote = (noteId: string) => {
    // TODO(ui): remove clicked/right-clicked PianoNote via deletePianoNote
    void noteId;
  };

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div>
            <h2 className="text-sm font-semibold tracking-wide text-zinc-200 uppercase">
              Piano Roll — {selectedChannel ? selectedChannel.name : "No Instrument"}
            </h2>
            <p className="text-xs text-zinc-400">
              C3–B4 (2 octaves) &middot; {notes.length} note(s)
            </p>
          </div>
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
                  className={`flex items-center gap-1.5 rounded px-2.5 py-1 transition ${
                    isSelected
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
            onClick={handleClearNotes}
            className="rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-medium text-zinc-300 transition hover:border-rose-500/60 hover:text-rose-300"
          >
            Clear Notes
          </button>
        </div>
      </div>

      <div className="max-h-80 overflow-auto rounded-md border border-zinc-800 bg-zinc-950">
        <div className="min-w-[680px]">
          {/* Step Column Header */}
          <div className="sticky top-0 z-10 grid grid-cols-[64px_repeat(16,minmax(0,1fr))] border-b border-zinc-800 bg-zinc-900/95 text-[10px] font-mono text-zinc-400">
            <div className="border-r border-zinc-800 px-2 py-1.5 text-center">Pitch</div>
            {STEP_INDICES.map((stepIdx) => {
              const isBeatStart = stepIdx % 4 === 0;
              const isPlayhead = isPlaying && currentStep === stepIdx;
              return (
                <div
                  key={stepIdx}
                  className={`border-r border-zinc-800/70 py-1.5 text-center ${
                    isPlayhead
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
          {PITCH_ROWS.map((row) => (
            <div
              key={row.midi}
              className="grid grid-cols-[64px_repeat(16,minmax(0,1fr))] border-b border-zinc-900"
            >
              <button
                type="button"
                onClick={() => handleAuditionPitch(row.midi)}
                className={`flex h-6 items-center justify-between border-r border-zinc-800 px-2 font-mono text-[10px] transition hover:bg-cyan-500/20 ${
                  row.isBlackKey
                    ? "bg-zinc-950 text-zinc-500"
                    : "bg-zinc-900/80 text-zinc-300"
                }`}
              >
                <span>{row.label}</span>
                <span className="text-[9px] text-zinc-600">{row.midi}</span>
              </button>

              {STEP_INDICES.map((stepIdx) => {
                const isBeatStart = stepIdx % 4 === 0;
                const isPlayhead = isPlaying && currentStep === stepIdx;
                const activeNote = notes.find(
                  (n) =>
                    n.midi === row.midi &&
                    stepIdx >= n.startStep &&
                    stepIdx < n.startStep + n.durationSteps,
                );

                return (
                  <button
                    key={stepIdx}
                    type="button"
                    aria-label={`${row.label} step ${stepIdx + 1}`}
                    onClick={() =>
                      activeNote
                        ? handleDeleteNote(activeNote.id)
                        : handleCellClick(row.midi, stepIdx)
                    }
                    onMouseDown={() => activeNote && handleResizeNoteStart(activeNote.id)}
                    style={{
                      backgroundColor: activeNote ? selectedChannel?.color : undefined,
                    }}
                    className={`h-6 border-r border-zinc-900/90 transition ${
                      activeNote
                        ? "border-white/30 opacity-90"
                        : isPlayhead
                          ? "bg-cyan-500/10"
                          : row.isBlackKey
                            ? "bg-zinc-950 hover:bg-zinc-800/70"
                            : isBeatStart
                              ? "bg-zinc-900/50 hover:bg-zinc-800/70"
                              : "bg-zinc-900/25 hover:bg-zinc-800/70"
                    }`}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
