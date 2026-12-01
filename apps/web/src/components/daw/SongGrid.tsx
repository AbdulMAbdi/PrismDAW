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
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Song Grid</h2>
          <p className="text-xs text-zinc-400">
            Multi-track arrangement timeline (Bars 1–8) &middot; {songClips.length} clip(s)
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
          {(["pattern", "song"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => handleTogglePlaybackMode(mode)}
              className={`rounded px-2.5 py-1 font-medium capitalize transition ${playbackMode === mode
                ? "bg-violet-600 text-white"
                : "text-zinc-400 hover:text-zinc-200"
                }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[600px] space-y-1.5">
          <div className="grid grid-cols-[80px_repeat(8,minmax(0,1fr))] gap-1 text-[11px] text-zinc-500">
            <span className="px-2">Track</span>
            {BAR_INDICES.map((bar) => {
              const isActiveBar = isPlaying && playbackMode === "song" && songBar === bar;
              return (
                <span
                  key={bar}
                  className={`rounded px-2 py-0.5 text-center font-mono ${isActiveBar
                    ? "bg-cyan-500/20 font-semibold text-cyan-300"
                    : "bg-zinc-950 text-zinc-500"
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
              <span className="rounded border border-zinc-800 bg-zinc-950 px-2 py-2 text-xs text-zinc-400">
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
                          backgroundColor: `${pattern?.color ?? "#8b5cf6"}33`,
                          borderColor: pattern?.color ?? "#8b5cf6",
                        }
                        : undefined
                    }
                    className={`flex h-9 items-center justify-center rounded border text-[11px] transition ${clip
                      ? "border-violet-500/70 bg-violet-600/30 text-violet-200 hover:bg-violet-600/40"
                      : "border-zinc-800/80 bg-zinc-950/60 text-zinc-700 hover:border-zinc-700 hover:bg-zinc-900"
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
