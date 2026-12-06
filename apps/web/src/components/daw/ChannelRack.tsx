"use client";

import { useState } from "react";
import {
  INSTRUMENT_CATALOG,
  isMelodicChannel,
  PIANO_ROLL_MAX_MIDI,
  PIANO_ROLL_MIN_MIDI,
  resolveChannelPatternVolume,
} from "@prismdaw/shared";
import type { Channel } from "@prismdaw/shared";
import { getChannelSortRank } from "@/lib/channelOrder";
import { getAudioEngine } from "@/audio/engineSingleton";
import { midiToFrequency } from "@/audio/synthEngine";
import { useJamStore } from "@/store/useJamStore";

const MINI_PREVIEW_MIN_MIDI = PIANO_ROLL_MIN_MIDI;
const MINI_PREVIEW_MAX_MIDI = PIANO_ROLL_MAX_MIDI;
const MAX_CHANNELS = 16;

export function ChannelRack() {
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);

  const channels = useJamStore((s) => s.channels);
  const patterns = useJamStore((s) => s.patterns);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const currentStep = useJamStore((s) => s.transport.currentStep);
  const isPlaying = useJamStore((s) => s.transport.isPlaying);
  const toggleStep = useJamStore((s) => s.toggleStep);
  const selectedPianoChannelId = useJamStore((s) => s.selectedPianoChannelId);
  const selectPianoChannel = useJamStore((s) => s.selectPianoChannel);
  const setChannelReverbSend = useJamStore((s) => s.setChannelReverbSend);

  const addChannel = useJamStore((s) => s.addChannel);
  const removeChannel = useJamStore((s) => s.removeChannel);
  const reorderChannels = useJamStore((s) => s.reorderChannels);
  const setChannelVolume = useJamStore((s) => s.setChannelVolume);
  // TODO(store): wire fillEveryNSteps(patternId, channelId, stepInterval, offset?) in useJamStore + realtime sync
  const fillEveryNSteps = useJamStore(
    (s) =>
      (
        s as unknown as {
          fillEveryNSteps?: (
            patternId: string,
            channelId: string,
            stepInterval: number,
            offset?: number,
          ) => void;
        }
      ).fillEveryNSteps,
  );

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
    const vol = resolveChannelPatternVolume(activePattern, channel);
    const rev = activePattern.reverbByChannel?.[channel.id] ?? 0;

    if (channel.kind === "kick") synth.triggerKick(now, 0.9 * vol, rev);
    else if (channel.kind === "snare") synth.triggerSnare(now, 0.9 * vol, rev);
    else if (channel.kind === "hihat") synth.triggerHiHat(now, 0.9 * vol, rev);
    else if (channel.kind === "percussion") {
      synth.triggerPercussion(channel.instrumentId ?? channel.id, now, 0.9 * vol, rev);
    } else if (channel.kind === "synth") synth.triggerSynthNote(now, 220, 0.4, 0.85 * vol, rev);
    else if (channel.kind === "piano") synth.triggerPiano(now, c4Hz, 0.4, 0.85 * vol, rev);
    else if (channel.kind === "guitar") synth.triggerGuitar(now, c4Hz, 0.5, 0.85 * vol, rev);
    else if (channel.kind === "bass") {
      const c2Hz = midiToFrequency(36);
      synth.triggerBass(channel.instrumentId ?? "sub-bass", now, c2Hz, 0.5, 0.9 * vol, rev);
    } else if (channel.kind === "melodic") {
      synth.triggerMelodic(channel.instrumentId ?? channel.id, now, c4Hz, 0.45, 0.85 * vol, rev);
    } else synth.triggerSynthNote(now, c4Hz, 0.4, 0.7 * vol, rev);
  };

  const handleFillEveryN = (channelId: string, stepInterval: number, offset = 0) => {
    if (fillEveryNSteps) {
      fillEveryNSteps(activePattern.id, channelId, stepInterval, offset);
      return;
    }

  };

  const totalSteps = Math.max(16, activePattern.lengthSteps);
  const activeStepIndex = currentStep % totalSteps;
  const beatDividerCount = Math.floor((totalSteps - 1) / 4);
  // Matches exact width of percussion row: 28px step + 4px gap + 15px per beat divider (ml-1.5 + border-l + pl-2)
  const sequencerTrackWidthPx =
    totalSteps * 28 + (totalSteps - 1) * 4 + beatDividerCount * 15;
  const beatCount = Math.floor(totalSteps / 4);

  const orderedChannels = Object.values(channels).sort((a, b) => {
    const rankDiff = getChannelSortRank(a) - getChannelSortRank(b);
    if (rankDiff !== 0) return rankDiff;
    return a.name.localeCompare(b.name);
  });

  const handleMoveChannel = (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= orderedChannels.length) return;
    const ids = orderedChannels.map((ch) => ch.id);
    const currentId = ids[index];
    const swapId = ids[targetIndex];
    if (!currentId || !swapId) return;
    ids[index] = swapId;
    ids[targetIndex] = currentId;
    reorderChannels(ids);
  };

  const canAddMoreChannels = orderedChannels.length < MAX_CHANNELS;
  const canRemoveChannel = orderedChannels.length > 1;

  return (
    <section className="daw-panel min-w-0 rounded-xl p-3 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
          Channel Rack — {activePattern.name} ({totalSteps} steps)
        </h2>

        <div className="relative flex items-center gap-2">
          <span className="hidden text-xs text-[var(--text-muted)] sm:inline">
            Click instrument name to audition &middot; Click melodic preview to edit in Piano Roll
          </span>
          <button
            type="button"
            disabled={!canAddMoreChannels}
            onClick={() => setIsAddMenuOpen((prev) => !prev)}
            title={
              canAddMoreChannels
                ? "Add instrument from catalog"
                : `Maximum of ${MAX_CHANNELS} channels reached`
            }
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-control-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            + Add Instrument
          </button>

          {isAddMenuOpen && canAddMoreChannels ? (
            <div
              role="menu"
              aria-label="Instrument catalog"
              className="absolute top-full right-0 z-30 mt-1.5 w-56 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-xl"
            >
              {INSTRUMENT_CATALOG.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    addChannel(preset.id);
                    setIsAddMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-control-hover)]"
                >
                  <span className="flex items-center gap-2 truncate">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: preset.defaultColor }}
                    />
                    <span className="truncate">{preset.label}</span>
                  </span>
                  <span className="ml-2 font-mono text-[10px] text-[var(--text-muted)] uppercase">
                    {preset.kind}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="daw-scroll min-h-0 max-h-72 w-full overflow-x-auto overflow-y-auto pr-1 pb-1 sm:max-h-80">
        <div className="w-max min-w-full space-y-2">
          {orderedChannels.map((channel, index) => {
            const steps = activePattern.stepsByChannel[channel.id] ?? [];
            const notes = activePattern.notesByChannel[channel.id] ?? [];
            const isMelodic = isMelodicChannel(channel);
            const isSelectedMelodic = selectedPianoChannelId === channel.id;
            const volumeVal = resolveChannelPatternVolume(activePattern, channel);
            const reverbVal = activePattern.reverbByChannel?.[channel.id] ?? 0;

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
                {/* Sticky Instrument Controls: Name, Volume, Reverb, Order/Remove & Mode/Fill */}
                <div className="sticky left-0 z-10 grid w-[228px] shrink-0 grid-cols-[88px_42px_42px_44px] items-center gap-1 bg-[var(--bg-surface)] pr-1.5 sm:w-[348px] sm:grid-cols-[136px_56px_56px_84px] sm:gap-1.5 sm:pr-2">
                  <button
                    type="button"
                    title={`${channel.name} (click to audition)`}
                    onClick={() => void handlePreviewChannel(channel)}
                    className="flex min-w-0 items-center justify-between gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-1.5 text-left text-[11px] font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-control-hover)] sm:px-2.5 sm:py-2 sm:text-xs"
                  >
                    <span className="truncate">{channel.name}</span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full ring-1 ring-black/20 sm:h-2.5 sm:w-2.5"
                      style={{ backgroundColor: channel.color }}
                    />
                  </button>

                  {/* Per-Channel Volume */}
                  <label
                    title={`Channel volume: ${Math.round(volumeVal * 100)}%`}
                    className="flex flex-col gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 py-0.5 sm:px-1.5 sm:py-1"
                  >
                    <span className="flex items-center justify-between font-mono text-[8px] text-[var(--text-muted)] sm:text-[9px]">
                      <span>VOL</span>
                      <span>{Math.round(volumeVal * 100)}</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      aria-label={`${channel.name} volume`}
                      value={volumeVal}
                      onChange={(e) =>
                        setChannelVolume(channel.id, Number(e.target.value), activePattern.id)
                      }
                      className="daw-range h-1 w-full"
                    />
                  </label>

                  {/* Per-Channel Reverb Send (scoped per pattern) */}
                  <label
                    title={`Reverb send: ${Math.round(reverbVal * 100)}%`}
                    className="flex flex-col gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 py-0.5 sm:px-1.5 sm:py-1"
                  >
                    <span className="flex items-center justify-between font-mono text-[8px] text-[var(--text-muted)] sm:text-[9px]">
                      <span>REV</span>
                      <span>{Math.round(reverbVal * 100)}</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      aria-label={`${channel.name} reverb send`}
                      value={reverbVal}
                      onChange={(e) => setChannelReverbSend(channel.id, Number(e.target.value))}
                      className="daw-range h-1 w-full"
                    />
                  </label>

                  {/* Right Slot: Piano toggle or Percussion fill helpers + Reorder/Remove */}
                  <div className="flex items-center justify-end gap-0.5">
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
                        className={`rounded-md border px-1.5 py-1 text-[9px] font-bold tracking-wide uppercase transition sm:px-2 sm:py-1.5 sm:text-[10px] ${isSelectedMelodic
                          ? "shadow-sm"
                          : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                          }`}
                      >
                        Piano
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleFillEveryN(channel.id, 2)}
                          title={`Fill every 2 steps on ${channel.name}`}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 py-0.5 font-mono text-[8px] text-[var(--text-muted)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        >
                          /2
                        </button>
                        <button
                          type="button"
                          onClick={() => handleFillEveryN(channel.id, 4)}
                          title={`Fill every 4 steps on ${channel.name}`}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 py-0.5 font-mono text-[8px] text-[var(--text-muted)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        >
                          /4
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => handleMoveChannel(index, -1)}
                      aria-label={`Move ${channel.name} up`}
                      title="Move up"
                      className="hidden rounded px-0.5 font-mono text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] disabled:opacity-30 sm:inline"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={index === orderedChannels.length - 1}
                      onClick={() => handleMoveChannel(index, 1)}
                      aria-label={`Move ${channel.name} down`}
                      title="Move down"
                      className="hidden rounded px-0.5 font-mono text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] disabled:opacity-30 sm:inline"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      disabled={!canRemoveChannel}
                      onClick={() => removeChannel(channel.id)}
                      aria-label={`Remove ${channel.name}`}
                      title={canRemoveChannel ? "Remove channel" : "At least 1 channel required"}
                      className="rounded px-1 font-mono text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-rose-400 disabled:opacity-30"
                    >
                      &times;
                    </button>
                  </div>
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
                        const clampedTopPct = Math.max(
                          8,
                          Math.min(82, (1 - pitchRatio) * 76 + 8),
                        );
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
                              boxShadow: step.active
                                ? `0 0 10px ${channel.color}55`
                                : undefined,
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