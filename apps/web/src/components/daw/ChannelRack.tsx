"use client";

import type { Channel } from "@prismdaw/shared";
import { useJamStore } from "@/store/useJamStore";
import { getAudioEngine } from "@/audio/engineSingleton";
import { midiToFrequency } from "@/audio/synthEngine";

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
      <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 text-sm text-zinc-400">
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
    // TODO(audio): audition piano and guitar C4 notes on label click
  };

  const handleOpenPianoRoll = (channelId: string) => {
    // TODO(ui): call selectPianoChannel(channel.id)
    void channelId;
  };

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold tracking-wide text-zinc-200 uppercase">
          Channel Rack — {activePattern.name}
        </h2>
        <span className="text-xs text-zinc-400">
          Click instrument name to audition
        </span>
      </div>

      <div className="space-y-2 overflow-x-auto">
        {Object.values(channels).map((channel) => {
          const steps = activePattern.stepsByChannel[channel.id] ?? [];
          const isMelodic =
            channel.kind === "piano" || channel.kind === "guitar" || channel.kind === "synth";

          return (
            <div key={channel.id} className="flex items-center gap-3">
              {/* Instrument Label / Preview Trigger */}
              <div className="flex w-48 shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handlePreviewChannel(channel)}
                  className="flex min-w-0 flex-1 items-center justify-between rounded border border-zinc-800 bg-zinc-950 px-3 py-2 text-left text-xs font-medium text-zinc-100 transition hover:border-zinc-600"
                >
                  <span className="truncate">{channel.name}</span>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: channel.color }}
                  />
                </button>
                {isMelodic ? (
                  <button
                    type="button"
                    onClick={() => selectPianoChannel(channel.id)}
                    className={`rounded border px-2 py-1.5 text-[10px] font-semibold uppercase transition ${selectedPianoChannelId === channel.id
                      ? "border-violet-500 bg-violet-500/20 text-violet-200"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200"
                      }`}
                  >
                    Piano Roll
                  </button>
                ) : null}
              </div>

              {/* 16-Step Sequencer Buttons */}
              <div className="flex items-center gap-1">
                {steps.map((step) => {
                  const isCurrentPlayhead = isPlaying && currentStep === step.index;
                  const isBeatStart = step.index % 4 === 0;

                  return (
                    <button
                      key={step.index}
                      type="button"
                      aria-label={`${channel.name} step ${step.index + 1}`}
                      aria-pressed={step.active}
                      onClick={() =>
                        toggleStep(activePattern.id, channel.id, step.index)
                      }
                      style={{
                        backgroundColor: step.active ? channel.color : undefined,
                      }}
                      className={[
                        "h-8 w-7 rounded-sm border transition",
                        isBeatStart && step.index !== 0 ? "ml-1.5" : "",
                        step.active
                          ? "border-white/40 shadow-sm"
                          : isBeatStart
                            ? "border-zinc-700 bg-zinc-800/90 hover:border-zinc-500"
                            : "border-zinc-800 bg-zinc-950/80 hover:border-zinc-600",
                        isCurrentPlayhead
                          ? "ring-2 ring-white ring-offset-1 ring-offset-zinc-950"
                          : "",
                      ].join(" ")}
                    />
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