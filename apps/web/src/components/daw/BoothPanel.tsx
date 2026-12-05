"use client";

import { useEffect, useRef, useState } from "react";
import type { BoothClip, BoothFilterType } from "@prismdaw/shared";
import { computeBoothAudibleDurationSec } from "@/audio/boothCapture";
import { startBoothRecording, stopBoothRecording } from "@/audio/boothSession";
import {
  getAudioCurrentTime,
  startBoothPreview,
  stopBoothPreview,
} from "@/audio/engineSingleton";
import { useJamStore } from "@/store/useJamStore";

const FILTER_OPTIONS: ReadonlyArray<{ value: BoothFilterType; label: string }> = [
  { value: "none", label: "Off" },
  { value: "lowpass", label: "Lowpass" },
  { value: "bandpass", label: "Bandpass" },
  { value: "highpass", label: "Highpass" },
];

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0.00s";
  return `${sec.toFixed(2)}s`;
}

function formatTimerReadout(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const mins = Math.floor(safe / 60);
  const remSec = safe % 60;
  const wholeSec = Math.floor(remSec);
  const tenths = Math.floor((remSec - wholeSec) * 10);
  return `${String(mins).padStart(2, "0")}:${String(wholeSec).padStart(2, "0")}.${tenths}`;
}

export function BoothPanel() {
  const boothClips = useJamStore((s) => s.boothClips);
  const songClips = useJamStore((s) => s.songClips);
  const boothRecording = useJamStore((s) => s.boothRecording);
  const boothProcessing = useJamStore((s) => s.boothProcessing);
  const boothTargetDurationSec = useJamStore((s) => s.boothTargetDurationSec);
  const boothStatus = useJamStore((s) => s.boothStatus);
  const boothError = useJamStore((s) => s.boothError);
  const activeSongBrushBoothClipId = useJamStore((s) => s.activeSongBrushBoothClipId);

  const setBoothStatus = useJamStore((s) => s.setBoothStatus);
  const setActiveSongBrushBoothClipId = useJamStore((s) => s.setActiveSongBrushBoothClipId);
  const updateBoothClip = useJamStore((s) => s.updateBoothClip);
  const removeBoothClip = useJamStore((s) => s.removeBoothClip);

  const [manualExpanded, setManualExpanded] = useState<boolean | null>(null);
  const isExpanded = manualExpanded ?? boothClips.length > 0;

  // Isolated Booth take preview player state (decoupled from main LookaheadScheduler transport)
  const [previewClipId, setPreviewClipId] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewElapsedSec, setPreviewElapsedSec] = useState(0);

  const previewStartAudioTimeRef = useRef(0);
  const previewStartOffsetRef = useRef(0);
  const previewDurationRef = useRef(0);

  // Stop isolated preview cleanly on unmount
  useEffect(() => {
    return () => {
      stopBoothPreview();
    };
  }, []);

  // Live elapsed timer driven by AudioContext.currentTime while previewing
  useEffect(() => {
    if (!previewPlaying || !previewClipId) {
      return;
    }

    let rafId = 0;
    const tick = () => {
      const now = getAudioCurrentTime();
      const elapsed =
        previewStartOffsetRef.current + Math.max(0, now - previewStartAudioTimeRef.current);
      const total = previewDurationRef.current;

      if (elapsed >= total) {
        stopBoothPreview();
        setPreviewPlaying(false);
        setPreviewElapsedSec(0);
        return;
      }

      setPreviewElapsedSec(elapsed);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [previewPlaying, previewClipId]);

  const stopAndResetPreview = () => {
    stopBoothPreview();
    setPreviewPlaying(false);
    setPreviewElapsedSec(0);
    previewStartOffsetRef.current = 0;
  };

  const handleTogglePlayPause = async (clip: BoothClip) => {
    const isSameClip = previewClipId === clip.id;
    const totalAudibleSec = computeBoothAudibleDurationSec(clip);

    // Pause active preview cleanly without touching main transport
    if (isSameClip && previewPlaying) {
      const now = getAudioCurrentTime();
      const frozenElapsed = Math.min(
        totalAudibleSec,
        previewStartOffsetRef.current + Math.max(0, now - previewStartAudioTimeRef.current),
      );
      stopBoothPreview();
      setPreviewPlaying(false);
      setPreviewElapsedSec(frozenElapsed);
      previewStartOffsetRef.current = frozenElapsed;
      return;
    }

    // Resume from paused position if same clip and not at end; otherwise start from 0
    const resumeFromSec =
      isSameClip && previewElapsedSec > 0.01 && previewElapsedSec < totalAudibleSec - 0.02
        ? previewElapsedSec
        : 0;

    try {
      const started = await startBoothPreview(clip, resumeFromSec);
      if (!started) {
        stopAndResetPreview();
        setBoothStatus(
          null,
          "Audio buffer unavailable for this take. Re-record to preview.",
        );
        return;
      }

      setPreviewClipId(clip.id);
      previewStartAudioTimeRef.current = started.startedAtAudioTime;
      previewStartOffsetRef.current = resumeFromSec;
      previewDurationRef.current = started.audibleDurationSec;
      setPreviewElapsedSec(resumeFromSec);
      setPreviewPlaying(true);
    } catch (err) {
      stopAndResetPreview();
      setBoothStatus(
        null,
        err instanceof Error ? err.message : "Unable to preview take.",
      );
    }
  };

  const handleUpdateClip = (clipId: string, patch: Partial<Omit<BoothClip, "id">>) => {
    if (previewClipId === clipId && previewPlaying) {
      stopAndResetPreview();
    }
    updateBoothClip(clipId, patch);
  };

  const handleDelete = (clipId: string) => {
    if (previewClipId === clipId) {
      stopAndResetPreview();
      setPreviewClipId(null);
    }
    removeBoothClip(clipId);
    setBoothStatus("Removed take.", null);
  };

  const handleToggleSongGridBrush = (clipId: string) => {
    setActiveSongBrushBoothClipId(activeSongBrushBoothClipId === clipId ? null : clipId);
  };

  return (
    <section
      aria-label="Minimal Booth"
      className="daw-panel min-w-0 rounded-xl p-3 sm:p-4"
    >
      {/* Compact Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setManualExpanded(!isExpanded)}
            aria-expanded={isExpanded}
            className="flex items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-[var(--bg-control)]"
          >
            <span
              aria-hidden="true"
              className="text-[11px] font-mono text-[var(--text-muted)]"
            >
              {isExpanded ? "▼" : "▶"}
            </span>
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--text-primary)]">
              Minimal Booth Takes
            </h2>
          </button>

          <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            v1.5 Editor
          </span>

          {boothRecording ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-stop)]/50 bg-[var(--accent-stop)]/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-stop)]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-stop)]" />
              REC{boothTargetDurationSec ? ` · ${boothTargetDurationSec.toFixed(1)}s` : ""}
            </span>
          ) : (
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              {boothClips.length === 0
                ? "No takes — record from Voice sidebar"
                : `${boothClips.length} ${boothClips.length === 1 ? "take" : "takes"}`}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {boothRecording && (
            <button
              type="button"
              disabled={boothProcessing}
              onClick={() => void stopBoothRecording({ autoCutoff: false })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-stop)] bg-[var(--accent-stop)] px-3 py-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-white" />
              Stop
            </button>
          )}

          <button
            type="button"
            onClick={() => setManualExpanded(!isExpanded)}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
          >
            {isExpanded ? "Collapse" : "Controls"}
          </button>
        </div>
      </div>

      {/* Status / Error Feedback */}
      {boothError && (
        <div
          role="alert"
          className="mt-2.5 rounded-lg border border-[var(--accent-stop)]/40 bg-[var(--accent-stop)]/10 px-3 py-2 text-xs text-[var(--accent-stop)]"
        >
          {boothError}
        </div>
      )}

      {boothStatus && !boothError && isExpanded && (
        <p className="mt-2 font-mono text-[11px] text-[var(--text-secondary)]">
          {boothStatus}
        </p>
      )}

      {/* Expanded Content */}
      {isExpanded && (
        <div className="mt-3 space-y-3 border-t border-[var(--border-subtle)] pt-3">
          {boothClips.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/60 px-3 py-4 text-center">
              <p className="text-xs text-[var(--text-secondary)]">
                Open the <span className="font-semibold text-[var(--text-primary)]">Voice</span>{" "}
                sidebar tab and click{" "}
                <span className="font-semibold text-[var(--text-primary)]">
                  Enter Booth / Record Mic
                </span>{" "}
                to capture a synced take.
              </p>
              <p className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                Preview takes here, then arm &ldquo;Place on Song Grid&rdquo; to arrange and bounce to .wav.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {boothClips.map((clip) => {
                const isPreviewTarget = previewClipId === clip.id;
                const isClipPlaying = isPreviewTarget && previewPlaying;
                const audibleDurationSec = computeBoothAudibleDurationSec(clip);
                const displayedElapsedSec = isPreviewTarget
                  ? Math.min(previewElapsedSec, audibleDurationSec)
                  : 0;
                const isBrushActive = activeSongBrushBoothClipId === clip.id;
                const placedCount = songClips.filter(
                  (sc) => sc.kind === "booth" && sc.boothClipId === clip.id,
                ).length;

                return (
                  <div
                    key={clip.id}
                    className={`rounded-lg border bg-[var(--bg-surface-elevated)] p-3 transition-colors ${
                      isBrushActive
                        ? "border-[var(--accent-primary)] shadow-sm"
                        : "border-[var(--border-subtle)]"
                    }`}
                  >
                    {/* Clip Header, Dedicated Play/Pause Preview Player & Brush Toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          {clip.name}
                        </span>

                        {/* Live isolated preview elapsed / total readout */}
                        <span
                          aria-label={`Preview timer for ${clip.name}`}
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                            isClipPlaying
                              ? "border-[var(--accent-play)]/50 bg-[var(--accent-play)]/15 text-[var(--accent-play)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {formatTimerReadout(displayedElapsedSec)} /{" "}
                          {formatTimerReadout(audibleDurationSec)}
                        </span>

                        <span className="rounded bg-[var(--bg-control)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                          {placedCount > 0 ? `Song Grid ×${placedCount}` : "Unplaced"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleTogglePlayPause(clip)}
                          className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors ${
                            isClipPlaying
                              ? "border-[var(--accent-play)] bg-[var(--accent-play)]/20 text-[var(--accent-play)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--accent-play)] hover:bg-[var(--bg-control-hover)]"
                          }`}
                        >
                          {isClipPlaying ? "❚❚ Pause" : "▶ Play"}
                        </button>
                        <button
                          type="button"
                          disabled={!isPreviewTarget || (!isClipPlaying && displayedElapsedSec === 0)}
                          onClick={stopAndResetPreview}
                          title="Stop preview and reset to 00:00.0"
                          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-1 font-mono text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-control-hover)] disabled:opacity-40"
                        >
                          ■
                        </button>
                        <button
                          type="button"
                          aria-pressed={isBrushActive}
                          onClick={() => handleToggleSongGridBrush(clip.id)}
                          className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors ${
                            isBrushActive
                              ? "border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)]"
                          }`}
                        >
                          {isBrushActive ? "✓ Song Grid Brush" : "Place on Song Grid"}
                        </button>
                        <button
                          type="button"
                          disabled={boothRecording || boothProcessing}
                          onClick={() => {
                            stopAndResetPreview();
                            void startBoothRecording({ replaceClipId: clip.id });
                          }}
                          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-control-hover)] disabled:opacity-50"
                        >
                          Re-record
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(clip.id)}
                          className="rounded-md border border-[var(--accent-stop)]/30 bg-[var(--bg-control)] px-2 py-1 font-mono text-[11px] text-[var(--accent-stop)] transition-colors hover:bg-[var(--accent-stop)]/15"
                        >
                          Delete
                        </button>
                      </div>
                    </div>

                    {/* Lightweight Manipulation Grid */}
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {/* Placement: Offset */}
                      <div className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-2.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Timing
                        </div>
                        <label className="block space-y-1 text-[11px] text-[var(--text-secondary)]">
                          <div className="flex items-center justify-between">
                            <span>Start Offset</span>
                            <span className="font-mono text-[10px] text-[var(--text-muted)]">
                              {formatSeconds(clip.startOffsetSec)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={4}
                            step={0.01}
                            value={clip.startOffsetSec}
                            onChange={(e) =>
                              handleUpdateClip(clip.id, {
                                startOffsetSec: Number(e.target.value),
                              })
                            }
                            className="daw-range w-full"
                          />
                        </label>
                        <p className="font-mono text-[10px] text-[var(--text-muted)]">
                          Raw capture: {formatSeconds(clip.durationSec)}
                        </p>
                      </div>

                      {/* Trim Start & Trim End */}
                      <div className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-2.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Trim
                        </div>
                        <label className="block space-y-1 text-[11px] text-[var(--text-secondary)]">
                          <div className="flex items-center justify-between">
                            <span>Start</span>
                            <span className="font-mono text-[10px] text-[var(--text-muted)]">
                              {formatSeconds(clip.trimStartSec)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={Math.max(0.05, clip.durationSec)}
                            step={0.01}
                            value={clip.trimStartSec}
                            onChange={(e) =>
                              handleUpdateClip(clip.id, {
                                trimStartSec: Number(e.target.value),
                              })
                            }
                            className="daw-range w-full"
                          />
                        </label>
                        <label className="block space-y-1 text-[11px] text-[var(--text-secondary)]">
                          <div className="flex items-center justify-between">
                            <span>End</span>
                            <span className="font-mono text-[10px] text-[var(--text-muted)]">
                              {formatSeconds(clip.trimEndSec)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={Math.max(0.05, clip.durationSec)}
                            step={0.01}
                            value={clip.trimEndSec}
                            onChange={(e) =>
                              handleUpdateClip(clip.id, {
                                trimEndSec: Number(e.target.value),
                              })
                            }
                            className="daw-range w-full"
                          />
                        </label>
                      </div>

                      {/* Gain, Reverb & Reverse */}
                      <div className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-2.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Mix &amp; Direction
                        </div>
                        <label className="block space-y-1 text-[11px] text-[var(--text-secondary)]">
                          <div className="flex items-center justify-between">
                            <span>Gain</span>
                            <span className="font-mono text-[10px] text-[var(--text-muted)]">
                              {Math.round(clip.gain * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={1.5}
                            step={0.01}
                            value={clip.gain}
                            onChange={(e) =>
                              handleUpdateClip(clip.id, { gain: Number(e.target.value) })
                            }
                            className="daw-range w-full"
                          />
                        </label>
                        <label className="block space-y-1 text-[11px] text-[var(--text-secondary)]">
                          <div className="flex items-center justify-between">
                            <span>Reverb</span>
                            <span className="font-mono text-[10px] text-[var(--text-muted)]">
                              {Math.round(clip.reverbSend * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.01}
                            value={clip.reverbSend}
                            onChange={(e) =>
                              handleUpdateClip(clip.id, {
                                reverbSend: Number(e.target.value),
                              })
                            }
                            className="daw-range w-full"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateClip(clip.id, { reversed: !clip.reversed })
                          }
                          aria-pressed={clip.reversed}
                          className={`w-full rounded border px-2 py-1 font-mono text-[11px] transition-colors ${
                            clip.reversed
                              ? "border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:bg-[var(--bg-control-hover)]"
                          }`}
                        >
                          {clip.reversed ? "⇄ Reversed: ON" : "⇄ Reverse: OFF"}
                        </button>
                      </div>

                      {/* Speed/Pitch & Filter */}
                      <div className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-2.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Speed &amp; Filter
                        </div>
                        <label className="block space-y-1 text-[11px] text-[var(--text-secondary)]">
                          <div className="flex items-center justify-between">
                            <span>Speed / Pitch</span>
                            <button
                              type="button"
                              title="Reset speed to 1.00×"
                              onClick={() =>
                                handleUpdateClip(clip.id, { playbackRate: 1 })
                              }
                              className="font-mono text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            >
                              {clip.playbackRate.toFixed(2)}×
                            </button>
                          </div>
                          <input
                            type="range"
                            min={0.5}
                            max={1.5}
                            step={0.01}
                            value={clip.playbackRate}
                            onChange={(e) =>
                              handleUpdateClip(clip.id, {
                                playbackRate: Number(e.target.value),
                              })
                            }
                            className="daw-range w-full"
                          />
                        </label>

                        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                          <span>Filter</span>
                          <select
                            aria-label="Booth clip filter type"
                            value={clip.filterType}
                            onChange={(e) =>
                              handleUpdateClip(clip.id, {
                                filterType: e.target.value as BoothFilterType,
                              })
                            }
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]"
                          >
                            {FILTER_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <label className="block space-y-1 text-[11px] text-[var(--text-secondary)]">
                          <div className="flex items-center justify-between">
                            <span>Cutoff</span>
                            <span className="font-mono text-[10px] text-[var(--text-muted)]">
                              {Math.round(clip.filterFrequency)} Hz
                            </span>
                          </div>
                          <input
                            type="range"
                            min={80}
                            max={12000}
                            step={10}
                            disabled={clip.filterType === "none"}
                            value={clip.filterFrequency}
                            onChange={(e) =>
                              handleUpdateClip(clip.id, {
                                filterFrequency: Number(e.target.value),
                              })
                            }
                            className="daw-range w-full disabled:opacity-40"
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
