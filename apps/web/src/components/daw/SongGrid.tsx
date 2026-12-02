"use client";

import type { PlaybackMode } from "@prismdaw/shared";
import { useJamStore } from "@/store/useJamStore";

const TRACK_INDICES = [0, 1, 2, 3];
const BAR_INDICES = [0, 1, 2, 3, 4, 5, 6, 7];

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

  const handleTogglePlaybackMode = (mode: PlaybackMode) => {
    setPlaybackMode(mode);
  };

  const handleAddClip = (trackIndex: number, startBar: number) => {
    if (!activePatternId) return;

    upsertSongClip({
      patternId: activePatternId,
      trackIndex,
      startBar,
      lengthBars: 1,
    });
  };

  const handleDeleteClip = (clipId: string) => {
    deleteSongClip(clipId);
  };

  return (
    <section className="daw-panel rounded-xl p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
            Song Grid
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Multi-track arrangement timeline (Bars 1–8) &middot; {songClips.length} clip(s)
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
                className={`rounded px-2.5 py-1 font-semibold capitalize transition ${
                  isActive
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

      <div className="daw-scroll overflow-x-auto pb-1">
        <div className="min-w-[600px] space-y-1.5">
          <div className="grid grid-cols-[80px_repeat(8,minmax(0,1fr))] gap-1 text-[11px] text-[var(--text-muted)]">
            <span className="px-2 font-semibold">Track</span>
            {BAR_INDICES.map((bar) => {
              const isActiveBar = isPlaying && playbackMode === "song" && songBar === bar;
              return (
                <span
                  key={bar}
                  style={
                    isActiveBar
                      ? {
                          backgroundColor: "var(--grid-playhead)",
                          color: "var(--accent-primary)",
                          borderColor: "var(--accent-primary)",
                        }
                      : undefined
                  }
                  className={`rounded border px-2 py-0.5 text-center font-mono ${
                    isActiveBar
                      ? "font-bold"
                      : "border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)]"
                  }`}
                >
                  Bar {bar + 1}
                </span>
              );
            })}
          </div>

          {TRACK_INDICES.map((trackIndex) => (
            <div
              key={trackIndex}
              className="grid grid-cols-[80px_repeat(8,minmax(0,1fr))] items-center gap-1"
            >
              <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-2 text-xs font-medium text-[var(--text-secondary)]">
                Track {trackIndex + 1}
              </span>
              {BAR_INDICES.map((bar) => {
                const clip = songClips.find(
                  (c) =>
                    c.trackIndex === trackIndex &&
                    bar >= c.startBar &&
                    bar < c.startBar + c.lengthBars,
                );
                const pattern = clip ? patterns[clip.patternId] : undefined;
                const isActiveBar = isPlaying && playbackMode === "song" && songBar === bar;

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
                    className={`flex h-9 items-center justify-center rounded-md border text-[11px] font-bold transition ${
                      clip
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
