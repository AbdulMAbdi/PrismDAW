"use client";

import { useEffect, useState } from "react";
import {
  pauseTransportPlayback,
  setTransportBpm,
  stopTransportPlayback,
  toggleTransportPlayback,
} from "@/audio/engineSingleton";
import {
  applyTheme,
  DEFAULT_THEME,
  getStoredTheme,
  THEME_OPTIONS,
  type ThemeId,
} from "@/lib/theme";
import { useJamStore } from "@/store/useJamStore";
import { secondsPerSixteenth } from "@/audio/scheduler";

export function formatStepTime(steps: number, bpm: number): string {
  const safeSteps = Number.isFinite(steps) ? Math.max(0, steps) : 0;
  const totalSeconds = Math.floor(safeSteps * secondsPerSixteenth(bpm));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function TransportBar({ roomId }: { roomId: string }) {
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

  const [isEditingBpm, setIsEditingBpm] = useState(false);
  const [bpmDraft, setBpmDraft] = useState(String(bpm));
  const [theme, setTheme] = useState<ThemeId>(DEFAULT_THEME);

  useEffect(() => {
    const stored = getStoredTheme();
    applyTheme(stored);
    const frameId = window.requestAnimationFrame(() => {
      setTheme(stored);
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, []);

  useEffect(() => {
    setTransportBpm(bpm);
  }, [bpm]);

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

  const handleThemeChange = (nextTheme: ThemeId) => {
    setTheme(nextTheme);
    applyTheme(nextTheme);
  };

  const handleSaveLoadClick = () => {
    // TODO(ui): open Save/Load Project modal wired to /api/projects
  };

  const handleExportWavClick = () => {
    // TODO(ui): trigger offline WAV render via renderProjectToWav and download .wav file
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
    <header className="sticky top-0 z-40 border-b border-[var(--border-strong)] bg-[var(--bg-surface-translucent)] backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[var(--text-primary)]">
        {/* Brand + Room Badge + Transport Controls */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 pr-1">
            <span
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-xs font-black shadow-sm"
              style={{
                background:
                  "linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))",
                color: "var(--accent-primary-contrast)",
              }}
            >
              P
            </span>
            <span className="text-sm font-bold tracking-tight text-[var(--text-primary)]">
              PrismDAW
            </span>
            <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
              {roomId}
            </span>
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
          </div>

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

        {/* Step / Bar Readout + Theme Switcher */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 py-1.5 font-mono text-xs text-[var(--text-muted)]">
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

          <button
            type="button"
            onClick={handleSaveLoadClick}
            title="Save or load project snapshot (Phase 5)"
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            Save / Load
          </button>

          <button
            type="button"
            onClick={handleExportWavClick}
            title="Export pattern or song to .wav (Phase 5)"
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-primary)] transition hover:border-[var(--accent-primary)]"
          >
            Export .wav
          </button>

          <label className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-xs text-[var(--text-muted)]">
            <span className="text-[10px] font-semibold tracking-wider uppercase">Theme</span>
            <select
              aria-label="Color theme"
              value={theme}
              onChange={(e) => handleThemeChange(e.target.value as ThemeId)}
              className="rounded bg-[var(--bg-surface-elevated)] px-2 py-0.5 text-xs font-medium text-[var(--text-primary)] focus:outline-none"
            >
              {THEME_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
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
  );
}
