"use client";

import { useJamStore } from "@/store/useJamStore";

const TRACK_INDICES = [0, 1, 2, 3];
const BAR_INDICES = [0, 1, 2, 3, 4, 5, 6, 7];

export function SongGrid() {
  const songClips = useJamStore((s) => s.songClips);
  const patterns = useJamStore((s) => s.patterns);
  const clips = Object.values(songClips);

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Song Grid</h2>
          <p className="text-xs text-zinc-400">Multi-track arrangement timeline (Bars 1–8)</p>
        </div>
        <span className="text-xs text-zinc-500">{clips.length} clip(s)</span>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[600px] space-y-1.5">
          <div className="grid grid-cols-[80px_repeat(8,minmax(0,1fr))] gap-1 text-[11px] text-zinc-500">
            <span className="px-2">Track</span>
            {BAR_INDICES.map((bar) => (
              <span key={bar} className="rounded bg-zinc-950 px-2 py-0.5 text-center font-mono">
                Bar {bar + 1}
              </span>
            ))}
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
                const clip = clips.find(
                  (c) =>
                    c.trackIndex === trackIndex &&
                    bar >= c.startBar &&
                    bar < c.startBar + c.lengthBars,
                );
                const pattern = clip ? patterns[clip.patternId] : undefined;
                return (
                  <div
                    key={bar}
                    className={`flex h-9 items-center justify-center rounded border text-[11px] ${
                      clip
                        ? "border-violet-500/70 bg-violet-600/30 text-violet-200"
                        : "border-zinc-800/80 bg-zinc-950/60 text-zinc-700"
                    }`}
                  >
                    {clip && bar === clip.startBar ? (pattern?.name ?? clip.patternId) : ""}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
