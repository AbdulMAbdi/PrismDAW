"use client";

import { useState } from "react";
import { DEFAULT_SONG_TITLE, getSongDisplayTitle } from "@prismdaw/shared";
import type { PlaybackMode } from "@prismdaw/shared";
import { computeBoothAudibleDurationSec } from "@/audio/boothCapture";
import { seekTransport } from "@/audio/engineSingleton";
import { secondsPerSixteenth } from "@/audio/scheduler";
import { useJamStore } from "@/store/useJamStore";

const TRACK_INDICES = [0, 1, 2, 3];
const MIN_SONG_BARS = 16;
const MAX_SONG_BARS = 256;

export function SongGrid() {
  const songTitle = useJamStore((s) => s.songTitle);
  const renameSong = useJamStore((s) => s.renameSong);
  const songClips = useJamStore((s) => s.songClips);
  const boothClips = useJamStore((s) => s.boothClips);
  const activeSongBrushBoothClipId = useJamStore((s) => s.activeSongBrushBoothClipId);
  const patterns = useJamStore((s) => s.patterns);
  const playbackMode = useJamStore((s) => s.transport.playbackMode);
  const bpm = useJamStore((s) => s.transport.bpm);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const songBar = useJamStore((s) => s.transport.songBar);
  const isPlaying = useJamStore((s) => s.transport.isPlaying);

  const setPlaybackMode = useJamStore((s) => s.setPlaybackMode);
  const setActiveSongBrushBoothClipId = useJamStore((s) => s.setActiveSongBrushBoothClipId);
  const upsertSongClip = useJamStore((s) => s.upsertSongClip);
  const deleteSongClip = useJamStore((s) => s.deleteSongClip);

  const activeBrushBoothClip = activeSongBrushBoothClipId
    ? boothClips.find((c) => c.id === activeSongBrushBoothClipId) ?? null
    : null;

  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");

  const displaySongTitle = getSongDisplayTitle(songTitle ?? DEFAULT_SONG_TITLE);

  const beginTitleRename = () => {
    setIsEditingTitle(true);
    setDraftTitle(displaySongTitle);
  };

  const commitTitleRename = () => {
    const nextTitle = getSongDisplayTitle(draftTitle);
    if (nextTitle !== displaySongTitle) {
      renameSong(nextTitle);
    }
    setIsEditingTitle(false);
    setDraftTitle("");
  };

  const cancelTitleRename = () => {
    setIsEditingTitle(false);
    setDraftTitle("");
  };

  const maxClipEndBar = songClips.reduce(
    (max, clip) => Math.max(max, clip.startBar + clip.lengthBars),
    0,
  );
  const totalBars = Math.min(
    MAX_SONG_BARS,
    Math.max(MIN_SONG_BARS, Math.ceil((maxClipEndBar + 4) / 4) * 4),
  );
  const barIndices = Array.from({ length: totalBars }, (_, index) => index);
  const gridTemplateColumns = `84px repeat(${totalBars}, minmax(64px, 1fr))`;

  const handleTogglePlaybackMode = (mode: PlaybackMode) => {
    setPlaybackMode(mode);
  };
  const handleScrubBar = (bar: number) => {
    if (playbackMode !== "song") {
      setPlaybackMode("song");
    }
    seekTransport(bar * 16);
  };

  const handleAddClip = (trackIndex: number, startBar: number) => {
    if (activeBrushBoothClip) {
      const barDurationSec = 16 * secondsPerSixteenth(bpm);
      const audibleSec = computeBoothAudibleDurationSec(activeBrushBoothClip);
      const defaultLengthBars = Math.max(1, Math.ceil(audibleSec / barDurationSec));

      upsertSongClip({
        kind: "booth",
        boothClipId: activeBrushBoothClip.id,
        trackIndex,
        startBar,
        lengthBars: defaultLengthBars,
      });
      return;
    }

    if (!activePatternId) return;
    const activePattern = patterns[activePatternId];
    const defaultLengthBars = Math.max(1, Math.ceil((activePattern?.lengthSteps ?? 16) / 16));

    upsertSongClip({
      kind: "pattern",
      patternId: activePatternId,
      trackIndex,
      startBar,
      lengthBars: defaultLengthBars,
    });
  };

  const handleDeleteClip = (clipId: string) => {
    deleteSongClip(clipId);
  };

  return (
    <section className="daw-panel min-w-0 rounded-xl p-3 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
              Song Grid
            </h2>
            <span className="text-[var(--text-muted)]">&middot;</span>
            {isEditingTitle ? (
              <input
                type="text"
                autoFocus
                maxLength={48}
                aria-label="Song title"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                onBlur={commitTitleRename}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitTitleRename();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    cancelTitleRename();
                  }
                }}
                className="w-44 rounded border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)] focus:outline-none"
              />
            ) : (
              <button
                type="button"
                onClick={beginTitleRename}
                title="Click to rename song"
                className="group flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-control-hover)]"
              >
                <span>{displaySongTitle}</span>
                <span className="text-[10px] text-[var(--text-muted)] opacity-60 transition group-hover:opacity-100">
                  ✎
                </span>
              </button>
            )}
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            Auto-expanding arrangement timeline ({totalBars} bars, cap {MAX_SONG_BARS}) &middot;{" "}
            {songClips.length} clip(s)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeBrushBoothClip && (
            <div className="flex items-center gap-1.5 rounded-md border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 px-2.5 py-1 text-xs">
              <span className="font-mono text-[11px] font-semibold text-[var(--accent-primary)]">
                Brush: 🎤 {activeBrushBoothClip.name}
              </span>
              <button
                type="button"
                onClick={() => setActiveSongBrushBoothClipId(null)}
                title="Switch back to pattern brush"
                className="rounded px-1 font-mono text-[10px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-control)] hover:text-[var(--text-primary)]"
              >
                ✕
              </button>
            </div>
          )}

          <div className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] p-0.5 text-xs">
          {(["pattern", "song"] as const).map((mode) => {
            const isActive = playbackMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => handleTogglePlaybackMode(mode)}
                style={
                  isActive
                    ? {
                      backgroundColor: "var(--accent-secondary)",
                      color: "var(--accent-secondary-contrast)",
                    }
                    : undefined
                }
                className={`rounded px-2.5 py-1 font-semibold capitalize transition ${isActive
                  ? "shadow-sm"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
              >
                {mode}
              </button>
            );
          })}
          </div>
        </div>
      </div>

      <div className="daw-scroll w-full overflow-x-auto pb-1">
        <div
          style={{ minWidth: `max(100%, ${84 + totalBars * 68}px)` }}
          className="w-full space-y-1.5"
        >
          {/* Scrubbable Bar Timeline Ruler */}
          <div
            style={{ gridTemplateColumns }}
            className="grid gap-1 text-[11px] text-[var(--text-muted)]"
          >
            <span className="sticky left-0 z-10 bg-[var(--bg-surface)] px-2 py-0.5 font-semibold">
              Track
            </span>
            {barIndices.map((bar) => {
              const isActiveBar = isPlaying && playbackMode === "song" && songBar === bar;
              return (
                <button
                  key={bar}
                  type="button"
                  onClick={() => handleScrubBar(bar)}
                  title={`Jump to Bar ${bar + 1}`}
                  style={
                    isActiveBar
                      ? {
                        backgroundColor: "var(--grid-playhead)",
                        color: "var(--accent-primary)",
                        borderColor: "var(--accent-primary)",
                      }
                      : undefined
                  }
                  className={`rounded border px-2 py-0.5 text-center font-mono transition ${isActiveBar
                    ? "font-bold"
                    : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                >
                  Bar {bar + 1}
                </button>
              );
            })}
          </div>

          {TRACK_INDICES.map((trackIndex) => (
            <div
              key={trackIndex}
              style={{ gridTemplateColumns }}
              className="grid items-center gap-1"
            >
              <div className="sticky left-0 z-10 bg-[var(--bg-surface)] pr-1">
                <span className="block rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-2 text-xs font-medium text-[var(--text-secondary)]">
                  Track {trackIndex + 1}
                </span>
              </div>
              {barIndices.map((bar) => {
                const clip = songClips.find(
                  (c) =>
                    c.trackIndex === trackIndex &&
                    bar >= c.startBar &&
                    bar < c.startBar + c.lengthBars,
                );
                const isBoothSongClip = clip?.kind === "booth";
                const pattern =
                  clip && !isBoothSongClip && clip.patternId
                    ? patterns[clip.patternId]
                    : undefined;
                const boothTake =
                  clip && isBoothSongClip && clip.boothClipId
                    ? boothClips.find((b) => b.id === clip.boothClipId)
                    : undefined;
                const isActiveBar = playbackMode === "song" && songBar === bar;

                const clipStyle = clip
                  ? isBoothSongClip
                    ? {
                        backgroundColor: "#f43f5e",
                        borderColor: "#fb7185",
                        color: "#ffffff",
                      }
                    : {
                        backgroundColor: pattern?.color ?? "#8b5cf6",
                        borderColor: pattern?.color ?? "#8b5cf6",
                        color: "#09090b",
                      }
                  : {
                      backgroundColor: isActiveBar
                        ? "var(--grid-playhead)"
                        : bar % 2 === 0
                          ? "var(--grid-cell)"
                          : "var(--grid-cell-alt)",
                    };

                const clipLabel =
                  clip && bar === clip.startBar
                    ? isBoothSongClip
                      ? `🎤 ${boothTake?.name ?? "Booth"}`
                      : (pattern?.name ?? clip.patternId ?? "Pattern")
                    : "";

                return (
                  <button
                    key={bar}
                    type="button"
                    aria-label={`Track ${trackIndex + 1} Bar ${bar + 1}`}
                    onClick={() =>
                      clip ? handleDeleteClip(clip.id) : handleAddClip(trackIndex, bar)
                    }
                    style={clipStyle}
                    className={`flex h-9 items-center justify-center truncate rounded-md border px-1 text-[11px] font-bold transition ${clip
                      ? "shadow-sm hover:brightness-110"
                      : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:border-[var(--border-strong)]"
                      }`}
                  >
                    {clipLabel}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}