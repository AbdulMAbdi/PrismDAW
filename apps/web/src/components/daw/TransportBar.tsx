"use client";

import type { PlaybackMode } from "@prismdaw/shared";
import { exportSongToWav } from "@/audio/exporter";
import { useJamStore } from "@/store/useJamStore";

export interface TransportBarProps {
  roomId: string;
}

export function TransportBar({ roomId }: TransportBarProps) {
  const transport = useJamStore((s) => s.transport);
  const channels = useJamStore((s) => s.channels);
  const patterns = useJamStore((s) => s.patterns);
  const songClips = useJamStore((s) => s.songClips);
  const togglePlay = useJamStore((s) => s.togglePlay);
  const setBpm = useJamStore((s) => s.setBpm);
  const setMode = useJamStore((s) => s.setMode);

  const handleModeChange = (mode: PlaybackMode) => {
    setMode(mode);
  };

  const handleExport = async () => {
    // TODO(audio): trigger file download once exportSongToWav renders PCM data
    await exportSongToWav({
      bpm: transport.bpm,
      mode: transport.mode,
      channels,
      patterns,
      songClips,
      activePatternId: transport.activePatternId,
    });
  };

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900/90 px-4 py-2.5">
      <div className="flex items-center gap-3">
        <span className="text-sm font-semibold tracking-wide text-cyan-400">PRISMDAW</span>
        <span className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-mono text-xs text-zinc-400">
          room: {roomId}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          className="rounded-md bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-cyan-400"
        >
          {transport.isPlaying ? "Stop" : "Play"}
        </button>

        <label className="flex items-center gap-1.5 text-xs text-zinc-400">
          <span>BPM</span>
          <input
            type="number"
            min={40}
            max={240}
            value={transport.bpm}
            onChange={(e) => setBpm(Number(e.target.value) || 124)}
            className="w-16 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-right font-mono text-xs text-zinc-100 focus:border-cyan-500 focus:outline-none"
          />
        </label>

        <div className="flex rounded-md border border-zinc-700 bg-zinc-950 p-0.5 text-xs">
          {(["pattern", "song"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => handleModeChange(mode)}
              className={`rounded px-2.5 py-1 capitalize transition ${
                transport.mode === mode
                  ? "bg-violet-600 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {mode}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void handleExport()}
          className="rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-700"
        >
          Export .wav
        </button>
      </div>
    </header>
  );
}
