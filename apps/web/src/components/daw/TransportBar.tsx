"use client";

import { useJamStore } from "@/store/useJamStore";
import { toggleTransportPlayback } from "@/audio/engineSingleton";
import { RoomSidebar } from "./RoomSidebar";

export function TransportBar({ roomId }: { roomId: string }) {
  const isPlaying = useJamStore((s) => s.transport.isPlaying);
  const bpm = useJamStore((s) => s.transport.bpm);
  const mode = useJamStore((s) => s.transport.mode);
  const currentStep = useJamStore((s) => s.transport.currentStep);
  const setBpm = useJamStore((s) => s.setBpm);
  const setMode = useJamStore((s) => s.setMode);

  const handlePlayToggle = async () => {
    await toggleTransportPlayback();
  };

  const handleBpmChange = (rawValue: string) => {
    const parsed = Number(rawValue);
    if (!Number.isNaN(parsed)) {
      setBpm(parsed);
    }
  };

  return (
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 bg-zinc-950 px-4 py-3 text-zinc-100">
      <div className="flex items-center gap-3">
        <span className="text-lg font-bold tracking-tight text-violet-400">
          PrismDAW {roomId}
        </span>

        <button
          type="button"
          onClick={handlePlayToggle}
          className={`rounded-md px-4 py-1.5 text-sm font-semibold transition ${isPlaying
            ? "bg-rose-500 text-white hover:bg-rose-600"
            : "bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
            }`}
        >
          {isPlaying ? "Stop" : "Play"}
        </button>

        <div className="flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1">
          <label htmlFor="bpm-input" className="text-xs font-medium text-zinc-400">
            BPM
          </label>
          <input
            id="bpm-input"
            type="number"
            min={40}
            max={240}
            value={bpm}
            onChange={(e) => handleBpmChange(e.target.value)}
            className="w-14 bg-transparent text-sm font-mono font-semibold text-zinc-100 focus:outline-none"
          />
        </div>
      </div>

      {/* Pattern vs. Song Mode Switcher (Song playback wires up on Day 2) */}
      <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 p-1">
        {(["pattern", "song"] as const).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setMode(item)}
            className={`rounded px-3 py-1 text-xs font-medium capitalize transition ${mode === item
              ? "bg-violet-600 text-white"
              : "text-zinc-400 hover:text-zinc-200"
              }`}
          >
            {item}
          </button>
        ))}
      </div>

      {/* Step Counter Readout */}
      <div className="font-mono text-xs text-zinc-400">
        STEP{" "}
        <span className="text-sm font-semibold text-zinc-100">
          {String(currentStep + 1).padStart(2, "0")}
        </span>{" "}
        / 16
      </div>
    </header>
  );
}