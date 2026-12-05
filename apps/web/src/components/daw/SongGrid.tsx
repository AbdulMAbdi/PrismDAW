"use client";

import type { PlaybackMode } from "@prismdaw/shared";
import { seekTransport } from "@/audio/engineSingleton";
import { useJamStore } from "@/store/useJamStore";

const TRACK_INDICES = [0, 1, 2, 3];
const MIN_SONG_BARS = 16;
const MAX_SONG_BARS = 256;

export function SongGrid() {
  const songClips = useJamStore((s) => s.songClips);
  const patterns = useJamStore((s) => s.patterns);
  const playbackMode = useJamStore((s) => s.transport.playbackMode);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const songBar = useJamStore((s) => s.transport.songBar);
  const isPlaying = useJamStore((s) => s.transport.isPlaying);

  const setPlaybackMode = useJamStore((s) => s.setPlaybackMode);
  const upsertSongClip = useJamStore((s) => s.upsertSongClip);
  const deleteSongClip = useJamStore((s) => s.deleteSongClip);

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
    if (!activePatternId) return;
    const activePattern = patterns[activePatternId];
    const defaultLengthBars = Math.max(1, Math.ceil((activePattern?.lengthSteps ?? 16) / 16));

    upsertSongClip({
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
          {/* TODO(ui): add click-to-rename inline <input> for songTitle wired to renameSong(title).
              Guard global keyboard shortcuts (e.g. Spacebar play/pause) whenever an <input> is focused. */}
          <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
            Song Grid
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Auto-expanding arrangement timeline ({totalBars} bars, cap {MAX_SONG_BARS}) &middot;{" "}
            {songClips.length} clip(s)
          </p>
        </div>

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
                const pattern = clip ? patterns[clip.patternId] : undefined;
                const isActiveBar = playbackMode === "song" && songBar === bar;

                return (
                  <button
                    key={bar}
                    type="button"
                    aria-label={`Track ${trackIndex + 1} Bar ${bar + 1}`}
                    onClick={() =>
                      clip ? handleDeleteClip(clip.id) : handleAddClip(trackIndex, bar)
                    }
                    style={
                      clip
                        ? {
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
                        }
                    }
                    className={`flex h-9 items-center justify-center rounded-md border text-[11px] font-bold transition ${clip
                      ? "shadow-sm hover:brightness-110"
                      : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:border-[var(--border-strong)]"
                      }`}
                  >
                    {clip && bar === clip.startBar ? (pattern?.name ?? clip.patternId) : ""}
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
