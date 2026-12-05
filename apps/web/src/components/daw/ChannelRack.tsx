"use client";
import { getChannelSortRank } from "@/lib/channelOrder";
import type { Channel } from "@prismdaw/shared";
import { getAudioEngine } from "@/audio/engineSingleton";
import { midiToFrequency } from "@/audio/synthEngine";
import { useJamStore } from "@/store/useJamStore";

const MINI_PREVIEW_MIN_MIDI = 48; // C3
const MINI_PREVIEW_MAX_MIDI = 71; // B4

export function ChannelRack() {
  const channels = useJamStore((s) => s.channels);
  const patterns = useJamStore((s) => s.patterns);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const currentStep = useJamStore((s) => s.transport.currentStep);
  const isPlaying = useJamStore((s) => s.transport.isPlaying);
  const toggleStep = useJamStore((s) => s.toggleStep);
  const selectedPianoChannelId = useJamStore((s) => s.selectedPianoChannelId);
  const selectPianoChannel = useJamStore((s) => s.selectPianoChannel);
  const setChannelReverbSend = useJamStore((s) => s.setChannelReverbSend);

  const activePattern = activePatternId ? patterns[activePatternId] : undefined;
  if (!activePattern) {
    return (
      <div className="daw-panel rounded-xl p-4 text-sm text-[var(--text-muted)]">
        No active pattern selected.
      </div>
    );
  }

  const handlePreviewChannel = async (channel: Channel) => {
    const { audioCtx, synth } = getAudioEngine();
    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const c4Hz = midiToFrequency(60);

    if (channel.kind === "kick") synth.triggerKick(now, 0.9, channel.reverbSend ?? 0);
    if (channel.kind === "snare") synth.triggerSnare(now, 0.9, channel.reverbSend ?? 0);
    if (channel.kind === "hihat") synth.triggerHiHat(now, 0.9, channel.reverbSend ?? 0);
    if (channel.kind === "synth") synth.triggerSynthNote(now, 220, 0.85, channel.reverbSend ?? 0);
    if (channel.kind === "piano") synth.triggerPiano(now, c4Hz, 0.4, 0.85, channel.reverbSend ?? 0);
    if (channel.kind === "guitar") synth.triggerGuitar(now, c4Hz, 0.5, 0.85, channel.reverbSend ?? 0);
  };

  const totalSteps = Math.max(16, activePattern.lengthSteps);
  const activeStepIndex = currentStep % totalSteps;
  const beatDividerCount = Math.floor((totalSteps - 1) / 4);
  // Matches exact width of percussion row: 28px step + 4px gap + 15px per beat divider (ml-1.5 + border-l + pl-2)
  const sequencerTrackWidthPx = totalSteps * 28 + (totalSteps - 1) * 4 + beatDividerCount * 15;
  const beatCount = Math.floor(totalSteps / 4);

  const orderedChannels = Object.values(channels).sort((a, b) => {
    const rankDiff = getChannelSortRank(a) - getChannelSortRank(b);
    if (rankDiff !== 0) return rankDiff;
    return a.name.localeCompare(b.name);
  });

  return (
    <section className="daw-panel min-w-0 rounded-xl p-3 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
          Channel Rack — {activePattern.name} ({totalSteps} steps)
        </h2>
        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-[var(--text-muted)] sm:inline">
            Click instrument name to audition &middot; Click melodic preview to edit in Piano Roll
          </span>
          {/* TODO(ui): wire Instrument Catalog picker popover to addChannel(instrumentId) */}
          <button
            type="button"
            disabled
            title="Add instrument from catalog (coming soon)"
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)] opacity-60 disabled:cursor-not-allowed"
          >
            + Add Instrument
          </button>
        </div>
      </div>

      <div className="daw-scroll w-full overflow-x-auto pb-1">
        <div className="w-max min-w-full space-y-2">
          {Object.values(orderedChannels).map((channel) => {
            const steps = activePattern.stepsByChannel[channel.id] ?? [];
            const notes = activePattern.notesByChannel[channel.id] ?? [];
            const isMelodic =
              channel.kind === "piano" || channel.kind === "guitar" || channel.kind === "synth";
            const isSelectedMelodic = selectedPianoChannelId === channel.id;
            const minNoteMidi =
              notes.length > 0
                ? Math.min(...notes.map((n) => n.midi))
                : MINI_PREVIEW_MIN_MIDI;
            const maxNoteMidi =
              notes.length > 0
                ? Math.max(...notes.map((n) => n.midi))
                : MINI_PREVIEW_MAX_MIDI;
            // Pad by 2 semitones so single-note melodies sit centered and chords don't clip the border
            const previewMinMidi = minNoteMidi - 2;
            const previewMaxMidi = maxNoteMidi + 2;
            const previewMidiSpan = Math.max(4, previewMaxMidi - previewMinMidi);

            return (
              <div key={channel.id} className="flex min-w-max items-center gap-2 sm:gap-3">
                {/* Sticky Instrument Label, Reverb Send & Fixed-Width Action Slot */}
                {/* TODO(ui): add per-row remove / move-up / move-down controls (removeChannel, reorderChannels),
                    a compact channel volume slider slot (setChannelVolume), and percussion step-fill
                    helpers (e.g. fillEveryNSteps for 2/4/8-step drum fills). */}
                <div className="sticky left-0 z-10 grid w-[196px] shrink-0 grid-cols-[96px_48px_42px] items-center gap-1 bg-[var(--bg-surface)] pr-1.5 sm:w-[296px] sm:grid-cols-[148px_68px_56px] sm:gap-1.5 sm:pr-2">
                  <button
                    type="button"
                    title={channel.name}
                    onClick={() => void handlePreviewChannel(channel)}
                    className="flex min-w-0 items-center justify-between gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-1.5 text-left text-[11px] font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-control-hover)] sm:px-2.5 sm:py-2 sm:text-xs"
                  >
                    <span className="truncate">{channel.name}</span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full ring-1 ring-black/20 sm:h-2.5 sm:w-2.5"
                      style={{ backgroundColor: channel.color }}
                    />
                  </button>

                  {/* Compact Per-Channel Reverb Send (scoped per pattern) */}
                  <label
                    title={`Reverb send: ${Math.round((activePattern.reverbByChannel?.[channel.id] ?? 0) * 100)}%`}
                    className="flex flex-col gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 py-0.5 sm:px-1.5 sm:py-1"
                  >
                    <span className="flex items-center justify-between font-mono text-[8px] text-[var(--text-muted)] sm:text-[9px]">
                      <span>REV</span>
                      <span>{Math.round((activePattern.reverbByChannel?.[channel.id] ?? 0) * 100)}</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      aria-label={`${channel.name} reverb send`}
                      value={activePattern.reverbByChannel?.[channel.id] ?? 0}
                      onChange={(e) => setChannelReverbSend(channel.id, Number(e.target.value))}
                      className="daw-range h-1 w-full"
                    />
                  </label>

                  {isMelodic ? (
                    <button
                      type="button"
                      onClick={() => selectPianoChannel(channel.id)}
                      style={
                        isSelectedMelodic
                          ? {
                            borderColor: "var(--accent-secondary)",
                            backgroundColor: "var(--accent-secondary)",
                            color: "var(--accent-secondary-contrast)",
                          }
                          : undefined
                      }
                      className={`rounded-md border px-1 py-1.5 text-center text-[9px] font-bold tracking-wide uppercase transition sm:px-2 sm:py-2 sm:text-[10px] ${isSelectedMelodic
                        ? "shadow-sm"
                        : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        }`}
                    >
                      Piano
                    </button>
                  ) : (
                    <span
                      aria-hidden="true"
                      className="rounded-md border border-dashed border-[var(--border-subtle)] px-1 py-1.5 text-center font-mono text-[8px] text-[var(--text-muted)] opacity-55 sm:px-0 sm:py-2 sm:text-[9px]"
                    >
                      STEP
                    </span>
                  )}
                </div>

                {/* Melodic Channels: FL Studio-style Mini Piano Roll Preview Strip */}
                {isMelodic ? (
                  <button
                    type="button"
                    onClick={() => selectPianoChannel(channel.id)}
                    aria-label={`Open ${channel.name} in Piano Roll (${notes.length} notes)`}
                    style={{ width: `${sequencerTrackWidthPx}px` }}
                    className={`relative h-9 shrink-0 overflow-hidden rounded-md border bg-[var(--grid-cell)] text-left transition hover:border-[var(--border-strong)] ${isSelectedMelodic
                      ? "border-[var(--accent-secondary)] ring-1 ring-[var(--accent-secondary)]/40"
                      : "border-[var(--border-subtle)]"
                      }`}
                  >
                    {/* Subtle beat guide lines aligned to 4-step beats */}
                    {Array.from({ length: Math.max(0, beatCount - 1) }, (_, idx) => (
                      <span
                        key={idx}
                        aria-hidden="true"
                        style={{ left: `${((idx + 1) / beatCount) * 100}%` }}
                        className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--border-subtle)]"
                      />
                    ))}
                    {notes.length === 0 ? (
                      <span className="flex h-full items-center px-3 font-mono text-[10px] text-[var(--text-muted)]">
                        Click to compose {channel.name} notes in Piano Roll
                      </span>
                    ) : (
                      notes.map((note) => {
                        const pitchRatio = (note.midi - previewMinMidi) / previewMidiSpan;
                        const clampedTopPct = Math.max(8, Math.min(82, (1 - pitchRatio) * 76 + 8));
                        const leftPct = (note.startStep / totalSteps) * 100;
                        const widthPct = Math.max(
                          (note.durationSteps / totalSteps) * 100,
                          100 / totalSteps,
                        );

                        return (
                          <span
                            key={note.id}
                            style={{
                              left: `${leftPct}%`,
                              width: `${widthPct}%`,
                              top: `${clampedTopPct}%`,
                              backgroundColor: channel.color,
                            }}
                            className="pointer-events-none absolute h-1.5 rounded-sm opacity-90 shadow-sm"
                          />
                        );
                      })
                    )}

                    {/* Live playhead cursor */}
                    {isPlaying ? (
                      <span
                        aria-hidden="true"
                        style={{
                          left: `${(activeStepIndex / totalSteps) * 100}%`,
                          backgroundColor: "var(--accent-primary)",
                          boxShadow: "0 0 8px var(--accent-glow)",
                        }}
                        className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 transition-[left] duration-75"
                      />
                    ) : null}
                  </button>
                ) : (
                  /* Percussion Channels: Clickable Step Sequencer Buttons */
                  <div className="flex min-w-max items-center gap-1">
                    {steps.map((step) => {
                      const isCurrentPlayhead = isPlaying && activeStepIndex === step.index;
                      const isBeatStart = step.index % 4 === 0;
                      const isOddBeatGroup = Math.floor(step.index / 4) % 2 === 1;

                      return (
                        <div
                          key={step.index}
                          className={`flex items-center ${isBeatStart && step.index !== 0
                            ? "ml-1.5 border-l border-[var(--border-strong)] pl-2"
                            : ""
                            }`}
                        >
                          <button
                            type="button"
                            aria-label={`${channel.name} step ${step.index + 1}`}
                            aria-pressed={step.active}
                            onClick={() => toggleStep(activePattern.id, channel.id, step.index)}
                            style={{
                              backgroundColor: step.active
                                ? channel.color
                                : isOddBeatGroup
                                  ? "var(--grid-cell-alt)"
                                  : "var(--grid-cell)",
                              boxShadow: step.active ? `0 0 10px ${channel.color}55` : undefined,
                            }}
                            className={[
                              "h-8 w-7 rounded-md border transition",
                              step.active
                                ? "border-black/25 dark:border-white/35"
                                : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]",
                              isCurrentPlayhead
                                ? "ring-2 ring-[var(--accent-primary)] ring-offset-1 ring-offset-[var(--bg-surface)]"
                                : "",
                            ].join(" ")}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
