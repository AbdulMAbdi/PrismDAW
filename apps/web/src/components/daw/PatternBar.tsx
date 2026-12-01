"use client";

import { useJamStore } from "@/store/useJamStore";

export function PatternBar() {
  const patterns = useJamStore((s) => s.patterns);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const createPattern = useJamStore((s) => s.createPattern);
  const selectPattern = useJamStore((s) => s.selectPattern);
  const patternList = Object.values(patterns);

  const handleSelectPattern = (patternId: string) => {
    // TODO(ui): wire createPattern and selectPattern
    void patternId;
  };

  const handleCreatePattern = () => {
    // TODO(ui): wire createPattern and selectPattern
  };

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-900/70 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">
          Patterns
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          {patternList.map((pattern) => {
            const isActive = pattern.id === activePatternId;
            return (
              <button
                key={pattern.id}
                type="button"
                onClick={() => selectPattern(pattern.id)}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition ${isActive
                  ? "border-violet-500/70 bg-violet-600/25 text-zinc-100"
                  : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                  }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: pattern.color }}
                />
                <span>{pattern.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        onClick={() => createPattern()}
        className="rounded-md border border-zinc-700 bg-zinc-950 px-3 py-1 text-xs font-semibold text-cyan-300 transition hover:border-cyan-500/70 hover:bg-zinc-900"
      >
        + New Pattern
      </button>
    </section>
  );
}
