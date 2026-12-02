"use client";

import type { Channel } from "@prismdaw/shared";
import { getAudioEngine } from "@/audio/engineSingleton";
import { midiToFrequency } from "@/audio/synthEngine";
import { useJamStore } from "@/store/useJamStore";

export function ChannelRack() {
  const channels = useJamStore((s) => s.channels);
  const patterns = useJamStore((s) => s.patterns);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const currentStep = useJamStore((s) => s.transport.currentStep);
  const isPlaying = useJamStore((s) => s.transport.isPlaying);
  const toggleStep = useJamStore((s) => s.toggleStep);
  const selectedPianoChannelId = useJamStore((s) => s.selectedPianoChannelId);
  const selectPianoChannel = useJamStore((s) => s.selectPianoChannel);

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

    if (channel.kind === "kick") synth.triggerKick(now, 0.9);
    if (channel.kind === "snare") synth.triggerSnare(now, 0.9);
    if (channel.kind === "hihat") synth.triggerHiHat(now, 0.9);
    if (channel.kind === "synth") synth.triggerSynthNote(now, 220, 0.85);
    if (channel.kind === "piano") synth.triggerPiano(now, c4Hz, 0.4, 0.85);
    if (channel.kind === "guitar") synth.triggerGuitar(now, c4Hz, 0.5, 0.85);
  };

  const activeStepIndex = currentStep % 16;

  return (
    <section className="daw-panel rounded-xl p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
          Channel Rack — {activePattern.name}
        </h2>
        <span className="text-xs text-[var(--text-muted)]">
          Click instrument name to audition
        </span>
      </div>

      <div className="daw-scroll space-y-2 overflow-x-auto pb-1">
        {Object.values(channels).map((channel) => {
          const steps = activePattern.stepsByChannel[channel.id] ?? [];
          const isMelodic =
            channel.kind === "piano" || channel.kind === "guitar" || channel.kind === "synth";
          const isSelectedMelodic = selectedPianoChannelId === channel.id;

          return (
            <div key={channel.id} className="flex min-w-max items-center gap-3">
              {/* Instrument Label / Preview Trigger */}
              <div className="flex w-52 shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handlePreviewChannel(channel)}
                  className="flex min-w-0 flex-1 items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-2 text-left text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-control-hover)]"
                >
                  <span className="truncate">{channel.name}</span>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/20"
                    style={{ backgroundColor: channel.color }}
                  />
                </button>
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
                    className={`shrink-0 rounded-md border px-2 py-2 text-[10px] font-bold tracking-wide uppercase transition ${
                      isSelectedMelodic
                        ? "shadow-sm"
                        : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    Piano Roll
                  </button>
                ) : null}
              </div>

              {/* 16-Step Sequencer Buttons grouped into 4 beats */}
              <div className="flex items-center gap-1">
                {steps.map((step) => {
                  const isCurrentPlayhead = isPlaying && activeStepIndex === step.index;
                  const isBeatStart = step.index % 4 === 0;
                  const isOddBeatGroup = Math.floor(step.index / 4) % 2 === 1;

                  return (
                    <div
                      key={step.index}
                      className={`flex items-center ${
                        isBeatStart && step.index !== 0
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
            </div>
          );
        })}
      </div>
    </section>
  );
}
